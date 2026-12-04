import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { saveJobPreselection } from '@/lib/db';
import {
  asPreselectionView, conflictMessage, eligibleSelectionIds, idSchema, json, loadAuthorizedJob, loadPreselection,
  MAX_SHORTLIST, problem, revisionSchema, salaryCorrectionSchema, settingsSchema, type JobContext,
} from '@/lib/preselection/server';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const changeSchema = z.object({
  version: revisionSchema,
  settings: settingsSchema.optional(),
  selectedIds: z.array(idSchema).max(MAX_SHORTLIST).optional(),
  salaryCorrection: z.object({ applicantId: idSchema, salary: salaryCorrectionSchema.nullable() }).optional(),
  unlinkApplicantId: idSchema.optional(),
}).refine(({ settings, selectedIds, salaryCorrection, unlinkApplicantId }) =>
  !!(settings || selectedIds || salaryCorrection || unlinkApplicantId));

export async function GET(req: NextRequest, context: JobContext) {
  const job = await loadAuthorizedJob(req, context);
  if (job instanceof NextResponse) return job;
  return json(await asPreselectionView(job, await loadPreselection(job)));
}

export async function PATCH(req: NextRequest, context: JobContext) {
  const job = await loadAuthorizedJob(req, context);
  if (job instanceof NextResponse) return job;

  const parsed = changeSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return problem('Revisa el tope de renta líquida mensual en CLP y el tamaño de la selección.', 400);
  const { version, settings, selectedIds, salaryCorrection, unlinkApplicantId } = parsed.data;
  const current = await loadPreselection(job);
  if (current.version !== version) return problem(conflictMessage, 409);
  const next = structuredClone(current.data);
  if (settings) next.settings = settings;
  if (salaryCorrection) {
    const applicant = next.applicants.find(({ id }) => id === salaryCorrection.applicantId);
    if (!applicant) return problem('Postulación no encontrada.', 404);
    applicant.salaryOverride = salaryCorrection.salary;
  }
  if (unlinkApplicantId) {
    const applicant = next.applicants.find(({ id }) => id === unlinkApplicantId);
    if (!applicant) return problem('Postulación no encontrada.', 404);
    if (applicant.documentId) {
      next.preventAutoLinkDocumentIds = [...new Set([...(next.preventAutoLinkDocumentIds ?? []), applicant.documentId])];
    }
    applicant.documentId = null;
  }

  if (selectedIds) {
    const available = new Set(next.applicants.map(({ id }) => id));
    if (new Set(selectedIds).size !== selectedIds.length || selectedIds.some((id) => !available.has(id))) {
      return problem('La selección contiene postulaciones duplicadas o ajenas a la vacante.', 400);
    }
    if (selectedIds.length > next.settings.topCount) {
      return problem('Reduce la selección al tamaño del Top o aumenta su límite.', 400);
    }
    const eligibleIds = eligibleSelectionIds(next, selectedIds);
    if (eligibleIds.length !== selectedIds.length) {
      return problem('Selecciona postulaciones con renta confirmada en CLP líquidos mensuales dentro del tope.', 400);
    }
    next.selectedIds = eligibleIds;
  } else {
    next.selectedIds = eligibleSelectionIds(next);
  }

  const saved = await saveJobPreselection(job.id, version, next);
  return saved ? json(await asPreselectionView(job, saved)) : problem(conflictMessage, 409);
}
