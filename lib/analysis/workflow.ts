import {
  getJob,
  listDocumentsByJob,
  updateDocument,
  upsertCandidateAnalysis,
  findAnalysis,
  createAnalysisRun,
  updateAnalysisRun,
  getLatestAnalysisRun,
  listAnalysesByJob,
  updateAnalysisRankings,
} from '../db';
import { CandidateAnalysisRecord, DocumentRecord, JobRecord, StructuredJobProfile } from '../db/types';
import { getFileBuffer } from '../storage/blob';
import { prepareDocumentForGemini } from '../documents/normalize';
import { analyzeCandidateDocument, resolveGeminiModel } from '../ai/gemini';
import { isOpenRouterConfigured } from '../ai/openrouter';
import {
  getOrCreateJobContextCache,
  DEFAULT_CACHE_MIN_DOCS,
} from '../ai/contextCache';
import { computeCandidateScore } from './scoring';
import { sortAndRankCandidates, enhanceTop20WithComparativeAI } from './ranking';
import { normalizeCandidateFilename } from '../export/filename';
import { analysisContextKey } from './context';

export const PROMPT_VERSION = 'cv-analysis-v1';
export const SCORING_VERSION = 'ranking-v1';

// Global execution tracker shared across Next.js route module bundles to prevent duplicate concurrent runs
declare global {
  // eslint-disable-next-line no-var
  var __activeAnalysisRuns: Set<string> | undefined;
}
const activeRuns: Set<string> = globalThis.__activeAnalysisRuns || new Set<string>();
globalThis.__activeAnalysisRuns = activeRuns;

export function isJobProcessing(jobId: string): boolean {
  return activeRuns.has(jobId);
}

function doesAnalysisCoverJobCriteria(
  analysis: CandidateAnalysisRecord,
  jobProfile: StructuredJobProfile,
  contextKey: string,
): boolean {
  if (!analysis.candidate_profile) return false;
  if (analysis.criterion_evaluation?.analysisContextKey !== contextKey) return false;
  const requiredIds = [
    ...(jobProfile.mustHave || []).map((c) => c.id),
    ...(jobProfile.niceToHave || []).map((c) => c.id),
  ];
  if (requiredIds.length === 0) return true;
  const evaluatedIds = new Set(
    (analysis.criterion_evaluation?.criteria || []).map((c) => c.criterionId)
  );
  return requiredIds.every((id) => evaluatedIds.has(id));
}

/**
 * Execute resilient analysis with bounded concurrency, resumability, and error isolation
 */
export async function executeJobAnalysis(jobId: string, documentIds?: readonly string[]): Promise<void> {
  if (activeRuns.has(jobId)) {
    console.log(`[Workflow] Job ${jobId} is already actively processing. Skipping duplicate launch.`);
    return;
  }

  activeRuns.add(jobId);
  let currentRun: Awaited<ReturnType<typeof getLatestAnalysisRun>> = null;

  try {
    const job = await getJob(jobId);
    if (!job || !job.structured_profile) {
      throw new Error(`Job ${jobId} not found or lacks structured criteria.`);
    }

    const scopedIds = documentIds ? new Set(documentIds) : null;
    const withinScope = (document: DocumentRecord) => document.status !== 'duplicate' &&
      (!scopedIds || scopedIds.has(document.id));
    const allDocuments = await listDocumentsByJob(jobId);
    const nonDuplicateDocs = allDocuments.filter(withinScope);
    const ignoreManagersForAnalystRoles = job.scoring_config?.ignoreManagersForAnalystRoles !== false;
    const contextKey = analysisContextKey(job.structured_profile, ignoreManagersForAnalystRoles);
    const completedDocs = nonDuplicateDocs.filter((doc) => doc.status === 'completed' || doc.status === 'needs_review');
    const previousAnalyses = completedDocs.length ? await listAnalysesByJob(jobId) : [];
    const validCompletedIds = new Set(previousAnalyses.filter((analysis) =>
      analysis.prompt_version === PROMPT_VERSION &&
      doesAnalysisCoverJobCriteria(analysis, job.structured_profile!, contextKey)
    ).map((analysis) => analysis.document_id));

    // Identify which documents still need processing (including any interrupted 'processing' docs from crashed runs)
    const pendingDocs = nonDuplicateDocs.filter(
      (d) =>
        d.status === 'uploaded' ||
        d.status === 'queued' ||
        d.status === 'failed' ||
        d.status === 'retrying' ||
        d.status === 'processing' ||
        ((d.status === 'completed' || d.status === 'needs_review') && !validCompletedIds.has(d.id))
    );

    currentRun = await getLatestAnalysisRun(jobId);
    const runScope = currentRun?.document_ids ?? null;
    const sameScope = scopedIds
      ? runScope?.length === scopedIds.size && runScope.every((id) => scopedIds.has(id))
      : runScope === null;
    if (
      !currentRun ||
      currentRun.status !== 'processing' ||
      currentRun.total_documents !== nonDuplicateDocs.length ||
      !sameScope
    ) {
      currentRun = scopedIds
        ? await createAnalysisRun(jobId, nonDuplicateDocs.length, [...scopedIds])
        : await createAnalysisRun(jobId, nonDuplicateDocs.length);
    }

    const concurrencyLimit = Math.max(1, parseInt(process.env.GEMINI_CONCURRENCY || '3', 10) || 3);
    const geminiModel = resolveGeminiModel();

    // Initialize shared Gemini Context Cache for batch runs to save up to 75% input token costs
    let sharedCacheResult: Awaited<ReturnType<typeof getOrCreateJobContextCache>> = null;
    if (!isOpenRouterConfigured() && pendingDocs.length >= DEFAULT_CACHE_MIN_DOCS) {
      sharedCacheResult = await getOrCreateJobContextCache({
        jobId,
        jobProfile: job.structured_profile!,
        modelName: geminiModel,
        ignoreManagersForAnalystRoles,
      });
    }

    console.log(
      `[Workflow] Starting job ${jobId} analysis. Total: ${nonDuplicateDocs.length}, Pending: ${pendingDocs.length}, Concurrency: ${concurrencyLimit}`
    );

    const pendingDocIds = new Set(pendingDocs.map((d) => d.id));
    const existingNamesSet = new Set<string>();
    allDocuments.forEach((d) => {
      if (d.status !== 'duplicate' && d.normalized_filename && !pendingDocIds.has(d.id)) {
        const baseWithoutExt = d.normalized_filename.replace(/\.[^.]+$/, '').toLowerCase();
        if (baseWithoutExt) existingNamesSet.add(baseWithoutExt);
      }
    });

    let processedCount = nonDuplicateDocs.filter(
      (d) => (d.status === 'completed' || d.status === 'needs_review') && !pendingDocIds.has(d.id)
    ).length;
    // All previously failed docs are included in pendingDocs and re-evaluated in this run
    let failedCount = 0;

    await updateAnalysisRun(currentRun.id, {
      status: 'processing',
      processed_documents: processedCount,
      failed_documents: 0,
    });

    // Helper to process a single document safely
    const processSingleDocument = async (doc: DocumentRecord, docIndex: number): Promise<void> => {
      await updateDocument(doc.id, { status: 'processing', error: null });

      try {
        // 1. Check idempotency: only reuse existing analysis if it still covers all current job criteria
        const existingAnalysis = await findAnalysis(doc.id, jobId, PROMPT_VERSION);
        if (
          existingAnalysis &&
          doesAnalysisCoverJobCriteria(existingAnalysis, job.structured_profile!, contextKey)
        ) {
          console.log(`[Workflow] Idempotent hit: valid analysis already exists for document ${doc.id}`);
          await updateDocument(doc.id, {
            status: existingAnalysis.criterion_evaluation.documentMeta?.needsManualReview ? 'needs_review' : 'completed',
            error: null,
          });
          processedCount++;
          await updateAnalysisRun(currentRun!.id, {
            processed_documents: processedCount,
          });
          return;
        }

        // 2. Fetch file buffer from storage
        const buffer = await getFileBuffer(doc.blob_path);

        // 3. Normalize document format for Gemini
        const preparedDoc = await prepareDocumentForGemini(buffer, doc.mime_type, doc.original_filename);

        // 4. Run single-call multimodal analysis (OpenRouter with automatic direct Gemini fallback)
        const aiResponse = await analyzeCandidateDocument({
          document: preparedDoc,
          jobProfile: job.structured_profile!,
          cachedContent: sharedCacheResult?.cachedContent || null,
          cacheKey: sharedCacheResult?.key,
          ignoreManagersForAnalystRoles,
        });

        // 5. Compute deterministic score
        const computedScore = computeCandidateScore({
          candidateProfile: aiResponse.candidate,
          evaluation: aiResponse.evaluation,
          jobProfile: job.structured_profile!,
          scoringConfig: job.scoring_config,
        });

        // 6. Normalize candidate name for export
        const nameResult = normalizeCandidateFilename(
          aiResponse.candidate.fullName,
          doc.original_filename,
          docIndex + 1,
          existingNamesSet,
          aiResponse.candidate.firstName,
          aiResponse.candidate.lastName
        );
        const needsManualReview = preparedDoc.needsReview || aiResponse.document.needsManualReview || nameResult.needsNameReview;

        // 7. Save candidate analysis
        await upsertCandidateAnalysis({
          document_id: doc.id,
          job_id: jobId,
          candidate_profile: aiResponse.candidate,
          criterion_evaluation: {
            ...aiResponse.evaluation,
            analysisContextKey: contextKey,
            documentMeta: {
              extractionConfidence: aiResponse.document.extractionConfidence,
              needsManualReview,
            },
          },
          score: computedScore.totalScore,
          must_have_coverage: computedScore.mustHaveCoverage,
          relevant_experience: computedScore.relevantExperienceYears,
          stability_score: computedScore.stabilityScore,
          stability_level: computedScore.stabilityLevel,
          stability_analysis: computedScore.stabilityAnalysis,
          model_used: aiResponse.modelUsed,
          prompt_version: PROMPT_VERSION,
          scoring_version: SCORING_VERSION,
        });

        // 8. Update document status
        const finalStatus = needsManualReview ? 'needs_review' : 'completed';

        await updateDocument(doc.id, {
          status: finalStatus,
          normalized_filename: nameResult.filename,
          error: preparedDoc.notes || aiResponse.document.notes || null,
        });

        processedCount++;
        await updateAnalysisRun(currentRun!.id, {
          processed_documents: processedCount,
        });
      } catch (err: unknown) {
        console.error(`[Workflow] Failed analyzing document ${doc.id} (${doc.original_filename}):`, err);
        failedCount++;
        await updateDocument(doc.id, {
          status: 'failed',
          error: (err as Error).message || 'Error desconocido durante análisis',
          retry_count: doc.retry_count + 1,
        });
        await updateAnalysisRun(currentRun!.id, {
          failed_documents: failedCount,
        });
      }
    };

    // Bounded concurrency pool implementation
    const queue = [...pendingDocs];
    let currentIndex = 0;

    const worker = async () => {
      while (queue.length > 0) {
        const doc = queue.shift();
        if (!doc) break;
        const index = currentIndex++;
        await processSingleDocument(doc, index);
      }
    };

    const workers = Array.from(
      { length: Math.min(concurrencyLimit, Math.max(1, pendingDocs.length)) },
      () => worker()
    );

    // A persistence failure can reject one worker while others are still calling
    // the AI. Keep the execution lock until every started worker has settled.
    const workerResults = await Promise.allSettled(workers);
    const rejectedWorker = workerResults.find((result) => result.status === 'rejected');
    if (rejectedWorker?.status === 'rejected') throw rejectedWorker.reason;

    // 9. After processing, calculate and finalize rankings
    console.log(`[Workflow] Document processing phase finished for job ${jobId}. Calculating rankings...`);
    const allAnalyses = await listAnalysesByJob(jobId);

    if (allAnalyses.length > 0) {
      const topLimit = job.scoring_config?.topCandidatesCount || 10;
      const rankedList = sortAndRankCandidates(
        allAnalyses,
        job.structured_profile!,
        topLimit,
        job.scoring_config
      );
      const enhancedRankedList = await enhanceTop20WithComparativeAI(rankedList, job.structured_profile!);

      await updateAnalysisRankings(
        enhancedRankedList.map((item) => ({
          id: item.candidate.id,
          rank: item.rank,
          reason_for_rank: item.reasonForRank,
        }))
      );
    }

    // Reconcile final counts from persisted documents to avoid counter drift or silently skipped docs
    const finalDocs = await listDocumentsByJob(jobId);
    const finalNonDupDocs = finalDocs.filter(withinScope);
    const reconciledCompleted = finalNonDupDocs.filter(
      (d) => d.status === 'completed' || d.status === 'needs_review'
    ).length;
    const reconciledFailed = finalNonDupDocs.filter((d) => d.status === 'failed').length;
    const reconciledUnfinished = finalNonDupDocs.filter(
      (d) =>
        d.status === 'uploaded' ||
        d.status === 'queued' ||
        d.status === 'processing' ||
        d.status === 'retrying'
    ).length;

    const finalProcessed =
      finalNonDupDocs.length > 0 ? Math.max(processedCount, reconciledCompleted) : processedCount;
    const finalFailed =
      finalNonDupDocs.length > 0 ? Math.max(failedCount, reconciledFailed) : failedCount;
    const finalRunStatus =
      finalFailed > 0 || reconciledUnfinished > 0 ? 'partial_failure' : 'completed';

    await updateAnalysisRun(currentRun.id, {
      status: finalRunStatus,
      completed_at: new Date().toISOString(),
      processed_documents: finalProcessed,
      failed_documents: finalFailed,
    });

    console.log(`[Workflow] Job ${jobId} analysis completed with status: ${finalRunStatus}`);
  } catch (err: unknown) {
    console.error(`[Workflow] Fatal error during job ${jobId} workflow execution:`, err);
    if (currentRun) {
      await updateAnalysisRun(currentRun.id, {
        status: 'failed',
        completed_at: new Date().toISOString(),
        error: (err as Error)?.message || 'Error fatal en ejecución de análisis',
      }).catch(() => {});
    }
  } finally {
    activeRuns.delete(jobId);
  }
}
