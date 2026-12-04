import { NextRequest, NextResponse } from 'next/server';
import { checkRequestAuth } from '@/lib/auth/session';
import { getJob, listDocumentsByJob, createAnalysisRun, getLatestAnalysisRun } from '@/lib/db';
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
  if (!job) {
    return NextResponse.json({ error: 'Proceso no encontrado' }, { status: 404 });
  }

  if (!job.structured_profile) {
    return NextResponse.json(
      { error: 'Debe estructurar y aprobar los requisitos del cargo antes de iniciar el análisis.' },
      { status: 400 }
    );
  }

  const allDocs = await listDocumentsByJob(jobId);
  const eligibleDocs = allDocs.filter((d) => d.status !== 'duplicate');

  if (eligibleDocs.length === 0) {
    return NextResponse.json(
      { error: 'No hay documentos válidos cargados para analizar.' },
      { status: 400 }
    );
  }

  // Check if already running
  if (isJobProcessing(jobId)) {
    const run = await getLatestAnalysisRun(jobId);
    return NextResponse.json({
      analysisRunId: run?.id || 'active',
      status: 'processing',
      message: 'El análisis ya se encuentra en ejecución.',
    });
  }

  // Create or get analysis run
  const run = await createAnalysisRun(jobId, eligibleDocs.length);

  // Trigger durable background processing without blocking response
  // We use setImmediate / unhandled promise to allow HTTP response to return immediately to browser
  setImmediate(() => {
    executeJobAnalysis(jobId).catch((err) => {
      console.error(`[Background Analysis] Uncaught error processing job ${jobId}:`, err);
    });
  });

  return NextResponse.json({
    analysisRunId: run.id,
    status: 'processing',
    totalDocuments: eligibleDocs.length,
    message: 'Análisis iniciado con éxito en segundo plano.',
  });
}
