import { NextRequest, NextResponse } from 'next/server';
import { executeJobAnalysis, isJobProcessing } from '@/lib/analysis/workflow';
import { listDocumentsByJob } from '@/lib/db';
import { json, loadAuthorizedJob, loadPreselection, problem, type JobContext } from '@/lib/preselection/server';

export const runtime = 'nodejs';

export async function POST(req: NextRequest, context: JobContext) {
  const job = await loadAuthorizedJob(req, context);
  if (job instanceof NextResponse) return job;
  if (!job.structured_profile) return problem('Configura los requisitos de la vacante antes de analizar CV.', 400);
  const { data } = await loadPreselection(job);
  const orderedApplicants = new Set(data.selectedIds);
  const available = new Set((await listDocumentsByJob(job.id))
    .filter((document) => document.status !== 'duplicate').map(({ id }) => id));
  const documentIds = data.applicants.flatMap(({ id, documentId }) =>
    orderedApplicants.has(id) && documentId && available.has(documentId) ? [documentId] : []);
  if (!documentIds.length) return problem('Vincula al menos un CV de la selección antes de analizar.', 400);
  if (isJobProcessing(job.id)) return problem('Ya hay un análisis en curso para esta vacante.', 409);

  void executeJobAnalysis(job.id, documentIds);
  return json({ status: 'processing', totalDocuments: documentIds.length }, 202);
}
