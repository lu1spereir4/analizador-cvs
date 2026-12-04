import { NextRequest, NextResponse } from 'next/server';
import { checkRequestAuth } from '@/lib/auth/session';
import { listDocumentsByJob, getLatestAnalysisRun } from '@/lib/db';
import { isJobProcessing } from '@/lib/analysis/workflow';

interface RouteContext {
  params: Promise<{ jobId: string }>;
}

export async function GET(req: NextRequest, context: RouteContext) {
  const authed = await checkRequestAuth(req);
  if (!authed) {
    return NextResponse.json({ error: 'No autorizado' }, { status: 401 });
  }

  const { jobId } = await context.params;
  const [allDocuments, run] = await Promise.all([listDocumentsByJob(jobId), getLatestAnalysisRun(jobId)]);
  const scopedIds = run?.document_ids ? new Set(run.document_ids) : null;
  const docs = scopedIds ? allDocuments.filter((document) => scopedIds.has(document.id)) : allDocuments;
  const activelyRunning = isJobProcessing(jobId);

  const nonDuplicateDocs = docs.filter((d) => d.status !== 'duplicate');
  const completed = nonDuplicateDocs.filter((d) => d.status === 'completed' || d.status === 'needs_review').length;
  const processing = nonDuplicateDocs.filter((d) => d.status === 'processing').length;
  const pending = nonDuplicateDocs.filter((d) => d.status === 'uploaded' || d.status === 'queued').length;
  const retrying = nonDuplicateDocs.filter((d) => d.status === 'retrying').length;
  const failedDocsList = nonDuplicateDocs.filter((d) => d.status === 'failed');
  const failed = failedDocsList.length;
  const duplicates = docs.filter((d) => d.status === 'duplicate').length;

  let elapsedSeconds = 0;
  if (run?.started_at) {
    const startTime = new Date(run.started_at).getTime();
    const endTime = run.completed_at ? new Date(run.completed_at).getTime() : Date.now();
    elapsedSeconds = Math.max(0, Math.floor((endTime - startTime) / 1000));
  }

  let status = run?.status || 'draft';
  if (activelyRunning && status !== 'processing') {
    status = 'processing';
  } else if (!activelyRunning && status === 'processing' && pending === 0 && processing === 0 && retrying === 0) {
    status = failed > 0 ? 'partial_failure' : 'completed';
  } else if (!activelyRunning && failed === 0 && pending === 0 && processing === 0 && retrying === 0 && completed > 0 && status === 'partial_failure') {
    status = 'completed';
  }

  return NextResponse.json({
    runId: run?.id || null,
    status,
    activelyRunning,
    totalDocuments: nonDuplicateDocs.length,
    processedDocuments: completed + failed,
    completedDocuments: completed,
    processingDocuments: processing,
    pendingDocuments: pending,
    retryingDocuments: retrying,
    failedDocuments: failed,
    duplicateDocuments: duplicates,
    failedDocumentItems: failedDocsList.map((d) => ({
      id: d.id,
      original_filename: d.original_filename,
      error: d.error,
      retry_count: d.retry_count,
      updated_at: d.updated_at,
    })),
    elapsedSeconds,
    completedAt: run?.completed_at || null,
  });
}
