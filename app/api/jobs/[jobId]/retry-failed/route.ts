import { NextRequest, NextResponse } from 'next/server';
import { checkRequestAuth } from '@/lib/auth/session';
import { listDocumentsByJob, updateDocument } from '@/lib/db';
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
  const docs = await listDocumentsByJob(jobId);
  const activelyProcessing = isJobProcessing(jobId);
  const retryableDocs = docs.filter(
    (d) => d.status === 'failed' || (!activelyProcessing && d.status === 'processing')
  );

  if (retryableDocs.length === 0) {
    return NextResponse.json({ message: 'No hay documentos fallidos para reintentar.' });
  }

  for (const doc of retryableDocs) {
    await updateDocument(doc.id, { status: 'queued', error: null });
  }

  if (!activelyProcessing) {
    setImmediate(() => {
      executeJobAnalysis(jobId).catch(console.error);
    });
  }

  return NextResponse.json({
    success: true,
    requeuedCount: retryableDocs.length,
    message: `Se han puesto ${retryableDocs.length} documento(s) fallido(s) en cola para reanálisis.`,
  });
}
