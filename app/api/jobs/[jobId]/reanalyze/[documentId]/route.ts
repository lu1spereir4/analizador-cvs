import { NextRequest, NextResponse } from 'next/server';
import { checkRequestAuth } from '@/lib/auth/session';
import {
  getDocument,
  updateDocument,
  getJob,
  listDocumentsByJob,
  upsertCandidateAnalysis,
  listAnalysesByJob,
  updateAnalysisRankings,
  getLatestAnalysisRun,
  updateAnalysisRun,
} from '@/lib/db';
import { getFileBuffer } from '@/lib/storage/blob';
import { prepareDocumentForGemini } from '@/lib/documents/normalize';
import { analyzeCandidateDocument } from '@/lib/ai/gemini';
import { computeCandidateScore } from '@/lib/analysis/scoring';
import { sortAndRankCandidates } from '@/lib/analysis/ranking';
import { normalizeCandidateFilename } from '@/lib/export/filename';
import { PROMPT_VERSION, SCORING_VERSION } from '@/lib/analysis/workflow';
import { analysisContextKey } from '@/lib/analysis/context';

interface RouteContext {
  params: Promise<{ jobId: string; documentId: string }>;
}

export async function POST(req: NextRequest, context: RouteContext) {
  const authed = await checkRequestAuth(req);
  if (!authed) {
    return NextResponse.json({ error: 'No autorizado' }, { status: 401 });
  }

  const { jobId, documentId } = await context.params;
  const job = await getJob(jobId);
  const doc = await getDocument(documentId);

  if (!job || !doc || doc.job_id !== jobId) {
    return NextResponse.json({ error: 'Proceso o documento no encontrado' }, { status: 404 });
  }

  if (!job.structured_profile) {
    return NextResponse.json(
      { error: 'El proceso requiere requisitos estructurados.' },
      { status: 400 }
    );
  }

  try {
    await updateDocument(doc.id, { status: 'processing', error: null });

    const buffer = await getFileBuffer(doc.blob_path);
    const preparedDoc = await prepareDocumentForGemini(buffer, doc.mime_type, doc.original_filename);

    const aiResponse = await analyzeCandidateDocument({
      document: preparedDoc,
      jobProfile: job.structured_profile,
      ignoreManagersForAnalystRoles: job.scoring_config?.ignoreManagersForAnalystRoles !== false,
    });

    const computedScore = computeCandidateScore({
      candidateProfile: aiResponse.candidate,
      evaluation: aiResponse.evaluation,
      jobProfile: job.structured_profile,
      scoringConfig: job.scoring_config,
    });

    const siblingDocs = await listDocumentsByJob(jobId);
    const existingNamesSet = new Set<string>();
    siblingDocs.forEach((d) => {
      if (d.id !== doc.id && d.normalized_filename) {
        const base = d.normalized_filename.replace(/\.[^.]+$/, '').toLowerCase();
        if (base) existingNamesSet.add(base);
      }
    });

    const nameResult = normalizeCandidateFilename(
      aiResponse.candidate.fullName,
      doc.original_filename,
      1,
      existingNamesSet,
      aiResponse.candidate.firstName,
      aiResponse.candidate.lastName
    );
    const needsManualReview = preparedDoc.needsReview || aiResponse.document.needsManualReview || nameResult.needsNameReview;

    await upsertCandidateAnalysis({
      document_id: doc.id,
      job_id: jobId,
      candidate_profile: aiResponse.candidate,
      criterion_evaluation: {
        ...aiResponse.evaluation,
        analysisContextKey: analysisContextKey(job.structured_profile, job.scoring_config?.ignoreManagersForAnalystRoles !== false),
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

    const finalStatus = needsManualReview ? 'needs_review' : 'completed';

    await updateDocument(doc.id, {
      status: finalStatus,
      normalized_filename: nameResult.filename,
      error: preparedDoc.notes || aiResponse.document.notes || null,
    });

    // Re-rank
    const allAnalyses = await listAnalysesByJob(jobId);
    const topLimit = job.scoring_config?.topCandidatesCount || 10;
    const rankedList = sortAndRankCandidates(
      allAnalyses,
      job.structured_profile,
      topLimit,
      job.scoring_config
    );
    await updateAnalysisRankings(
      rankedList.map((item) => ({
        id: item.candidate.id,
        rank: item.rank,
        reason_for_rank: item.reasonForRank,
      }))
    );

    // Reconcile latest analysis run counters & status
    const latestRun = await getLatestAnalysisRun(jobId);
    const scopedIds = latestRun?.document_ids ? new Set(latestRun.document_ids) : null;
    if (latestRun && latestRun.status !== 'processing' && (!scopedIds || scopedIds.has(doc.id))) {
      const updatedDocs = await listDocumentsByJob(jobId);
      const nonDups = updatedDocs.filter((d) => d.status !== 'duplicate' && (!scopedIds || scopedIds.has(d.id)));
      const completedCount = nonDups.filter(
        (d) => d.status === 'completed' || d.status === 'needs_review'
      ).length;
      const failedCount = nonDups.filter((d) => d.status === 'failed').length;
      const pendingCount = nonDups.filter(
        (d) => d.status === 'uploaded' || d.status === 'queued' || d.status === 'processing' || d.status === 'retrying'
      ).length;
      await updateAnalysisRun(latestRun.id, {
        status: failedCount > 0 || pendingCount > 0 ? 'partial_failure' : 'completed',
        processed_documents: completedCount,
        failed_documents: failedCount,
        completed_at: new Date().toISOString(),
      });
    }

    return NextResponse.json({
      success: true,
      message: 'Candidato reanalizado y ranking actualizado con éxito.',
    });
  } catch (err: unknown) {
    console.error('Error re-analyzing candidate:', err);
    await updateDocument(doc.id, {
      status: 'failed',
      error: (err as Error).message,
    });
    return NextResponse.json({ error: (err as Error).message }, { status: 500 });
  }
}
