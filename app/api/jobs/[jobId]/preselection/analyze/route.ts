import { NextRequest, NextResponse } from 'next/server';
import { executeJobAnalysis, isJobProcessing } from '@/lib/analysis/workflow';
import { listDocumentsByJob } from '@/lib/db';
import { json, loadAuthorizedJob, loadPreselection, problem, requirePreselectionVersion, type JobContext } from '@/lib/preselection/server';

export const runtime = 'nodejs';

export async function POST(req: NextRequest, context: JobContext) {
  const job = await loadAuthorizedJob(req, context);
  if (job instanceof NextResponse) return job;
  if (!job.structured_profile) return problem('Configura los requisitos de la vacante antes de analizar CV.', 400);
  const { data, version } = await loadPreselection(job);
  const versionError = requirePreselectionVersion(req, version);
  if (versionError) return versionError;
  if (!data.selectedIds.length) return problem('Confirma un Top dentro del tope de renta antes de analizar.', 400);
  const applicants = new Map(data.applicants.map((applicant) => [applicant.id, applicant]));
  const available = new Set((await listDocumentsByJob(job.id))
    .filter((document) => document.status !== 'duplicate').map(({ id }) => id));
  const documentIds = data.selectedIds.flatMap((id) => {
    const documentId = applicants.get(id)?.documentId;
    return documentId && available.has(documentId) ? [documentId] : [];
  });
  if (!documentIds.length) return problem('Vincula al menos un CV de la selección antes de analizar.', 400);
  if (isJobProcessing(job.id)) return problem('Ya hay un análisis en curso para esta vacante.', 409);

  void executeJobAnalysis(job.id, documentIds);
  return json({ status: 'processing', totalDocuments: documentIds.length }, 202);
}
