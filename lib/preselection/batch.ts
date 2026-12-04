import { isJobProcessing } from '@/lib/analysis/workflow';
import { getLatestAnalysisRun, listAnalysesByJob, listDocumentsByJob, saveJobPreselection } from '@/lib/db';
import type { DocumentStatus, JobRecord } from '@/lib/db/types';
import { planBatchMatches } from './matching';
import { loadPreselection } from './server';
import type { PreselectionBatchResponse } from './types';

const completedStatuses = new Set<DocumentStatus>(['completed', 'needs_review', 'failed', 'duplicate']);

export async function loadBatchResponse(job: JobRecord, expectedBatchId?: string): Promise<PreselectionBatchResponse | null> {
  for (let attempt = 0; attempt < 3; attempt++) {
    const state = await loadPreselection(job);
    const { data, version } = state;
    const batch = data.batch;
    if (!batch || (expectedBatchId && batch.id !== expectedBatchId)) return { version, batch: null };

    const [jobDocuments, run] = await Promise.all([listDocumentsByJob(job.id), getLatestAnalysisRun(job.id)]);
    const batchIds = new Set(batch.documentIds);
    const unfinished = jobDocuments.filter((doc) => batchIds.has(doc.id) && !completedStatuses.has(doc.status)).length;
    const analyses = !isJobProcessing(job.id) && unfinished === 0 ? await listAnalysesByJob(job.id) : [];
    const running = isJobProcessing(job.id);
    const runMatches = run?.document_ids?.length === batchIds.size && run.document_ids.every((id) => batchIds.has(id));
    const planned = planBatchMatches(job.id, data, jobDocuments, analyses, !running && unfinished === 0);

    let revision = version;
    if (planned.links.size > 0) {
      const applicants = data.applicants.map((applicant) => {
        const documentId = planned.links.get(applicant.id);
        return documentId ? { ...applicant, documentId } : applicant;
      });
      const saved = await saveJobPreselection(job.id, version, { ...data, applicants });
      if (!saved) continue;
      revision = saved.version;
    }

    const failed = planned.documents.some(({ status }) => status === 'failed');
    const failedRun = runMatches && (run.status === 'failed' || run.status === 'partial_failure');
    const interrupted = unfinished > 0 || (runMatches && run.status === 'processing');
    return {
      version: revision,
      batch: {
        id: batch.id,
        status: running ? 'processing' : interrupted ? 'interrupted' : failed || failedRun ? 'partial_failure' : 'completed',
        totalDocuments: batch.documentIds.length,
        processedDocuments: batch.documentIds.length - unfinished,
        linkedDocuments: planned.documents.filter(({ status }) => status === 'linked').length,
        reviewDocuments: planned.documents.filter(({ status }) => status === 'needs_review').length,
        documents: planned.documents,
      },
    };
  }
  return null;
}
