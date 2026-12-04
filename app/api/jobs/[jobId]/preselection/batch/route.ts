import { randomUUID } from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { executeJobAnalysis, isJobProcessing } from '@/lib/analysis/workflow';
import { listDocumentsByJob, saveJobPreselection } from '@/lib/db';
import { loadBatchResponse } from '@/lib/preselection/batch';
import { resolveBatchDocumentIds } from '@/lib/preselection/matching';
import {
  conflictMessage, idSchema, json, loadAuthorizedJob, loadPreselection, problem, revisionSchema, type JobContext,
} from '@/lib/preselection/server';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const batchInput = z.object({
  version: revisionSchema,
  documentIds: z.array(idSchema).min(1).max(200).optional(),
});
const runningMessage = 'Ya hay un análisis en curso para esta vacante.';

export async function GET(req: NextRequest, context: JobContext) {
  const job = await loadAuthorizedJob(req, context);
  if (job instanceof NextResponse) return job;
  const batch = await loadBatchResponse(job);
  return batch ? json(batch) : problem(conflictMessage, 409);
}

export async function POST(req: NextRequest, context: JobContext) {
  const job = await loadAuthorizedJob(req, context);
  if (job instanceof NextResponse) return job;
  if (!job.structured_profile) return problem('Configura los requisitos de la vacante antes de analizar los CV.', 400);
  if (isJobProcessing(job.id)) return problem(runningMessage, 409);

  const requested = batchInput.safeParse(await req.json().catch(() => null));
  if (!requested.success) return problem('Selecciona entre 1 y 200 CV registrados en esta vacante.', 400);
  const state = await loadPreselection(job);
  if (state.version !== requested.data.version) return problem(conflictMessage, 409);
  if (!state.data.selectedIds.length) return problem('Confirma un Top dentro del tope de renta antes de cargar el lote.', 400);

  const requestedIds = requested.data.documentIds ?? state.data.batch?.documentIds;
  if (!requestedIds) return problem('Carga los CV antes de iniciar el análisis por lote.', 400);
  const documentIds = resolveBatchDocumentIds(job.id, requestedIds, await listDocumentsByJob(job.id));
  if (!documentIds) return problem('El lote incluye CV ajenos a esta vacante.', 400);
  if (!documentIds.length) return problem('El lote no contiene CV disponibles para analizar.', 400);

  const id = requested.data.documentIds ? randomUUID() : state.data.batch!.id;
  const saved = await saveJobPreselection(job.id, state.version, { ...state.data, batch: { id, documentIds } });
  if (!saved) return problem(conflictMessage, 409);
  if (isJobProcessing(job.id)) return problem(runningMessage, 409);

  void executeJobAnalysis(job.id, documentIds).then(() => loadBatchResponse(job, id)).catch((error: unknown) => {
    console.error('[Preselection] Batch reconciliation failed', error instanceof Error ? error.name : 'unknown');
  });

  const batch = await loadBatchResponse(job, id);
  return batch ? json(batch, 202) : problem(conflictMessage, 409);
}
