import { NextRequest, NextResponse } from 'next/server';
import { checkRequestAuth } from '@/lib/auth/session';
import { getJob, getLatestAnalysisRun, listDocumentsByJob } from '@/lib/db';
import { executeJobAnalysis, isJobProcessing } from '@/lib/analysis/workflow';

interface RouteContext {
  params: Promise<{ jobId: string }>;
}

export async function POST(req: NextRequest, context: RouteContext) {
  const authed = await checkRequestAuth(req);
  if (!authed) {
    return NextResponse.json({ error: 'No autorizado' }, { status: 401 });
  }

  const { jobId } = await context.params;
  const job = await getJob(jobId);
  if (!job) return NextResponse.json({ error: 'Proceso no encontrado' }, { status: 404 });
  if (!job.structured_profile) {
    return NextResponse.json({ error: 'Configura los requisitos de la vacante antes de reintentar.' }, { status: 400 });
  }
  const [docs, run] = await Promise.all([listDocumentsByJob(jobId), getLatestAnalysisRun(jobId)]);
  if (isJobProcessing(jobId)) {
    return NextResponse.json({ error: 'Ya hay un análisis en curso para esta vacante.' }, { status: 409 });
  }
  const scopedIds = run?.document_ids ? new Set(run.document_ids) : null;
  const retryableDocs = docs.filter(
    (d) => (!scopedIds || scopedIds.has(d.id)) &&
      (d.status === 'failed' || d.status === 'processing' || d.status === 'retrying')
  );

  if (retryableDocs.length === 0) {
    return NextResponse.json({ message: 'No hay documentos fallidos para reintentar.' });
  }

  // The workflow already recovers failed/interrupted documents and acquires its
  // lock synchronously. Do not requeue documents underneath an active worker.
  void executeJobAnalysis(jobId, run?.document_ids ?? undefined).catch(console.error);

  return NextResponse.json({
    success: true,
    requeuedCount: retryableDocs.length,
    message: `Se han puesto ${retryableDocs.length} documento(s) fallido(s) en cola para reanálisis.`,
  });
}
