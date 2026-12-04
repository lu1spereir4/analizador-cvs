import { randomUUID } from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { saveJobPreselection } from '@/lib/db';
import { reviewProfessionalEvidence } from '@/lib/preselection/evidence';
import {
  asPreselectionView, conflictMessage, idSchema, json, loadAuthorizedJob, loadPreselection,
  problem, revisionSchema, type JobContext,
} from '@/lib/preselection/server';

const evidenceSchema = z.object({
  applicantId: idSchema,
  version: revisionSchema,
  sourceType: z.enum(['candidate', 'recruiter', 'authorized_web']),
  sourceTitle: z.string().trim().min(3).max(120),
  sourceUrl: z.string().trim().max(500).url().refine((value) => {
    const url = URL.canParse(value) ? new URL(value) : null;
    return url?.protocol === 'https:' && !url.username && !url.password;
  }, 'Proporciona un enlace HTTPS de origen.').nullable(),
  sourceDate: z.string().date(),
  text: z.string().trim().min(20).max(10_000),
  authorized: z.literal(true),
});

export const runtime = 'nodejs';

export async function POST(req: NextRequest, context: JobContext) {
  const job = await loadAuthorizedJob(req, context);
  if (job instanceof NextResponse) return job;
  if (!job.structured_profile) return problem('Configura los requisitos de la vacante para analizar evidencia.', 400);
  const input = evidenceSchema.safeParse(await req.json().catch(() => null));
  if (!input.success) return problem('Completa los datos, la fecha y confirma la autorización de la fuente.', 400);
  const { applicantId, version, sourceType, sourceTitle, sourceUrl, sourceDate, text } = input.data;

  const current = await loadPreselection(job);
  if (current.version !== version) return problem(conflictMessage, 409);
  const applicant = current.data.applicants.find(({ id }) => id === applicantId);
  if (!applicant) return problem('Postulación no encontrada.', 404);
  if (sourceType === 'authorized_web' && !sourceUrl) return problem('Indica el enlace de la fuente web autorizada.', 400);

  const assessment = await reviewProfessionalEvidence(text, job.structured_profile);
  const next = {
    ...current.data,
    applicants: current.data.applicants.map((item) => item.id !== applicantId ? item : {
      ...item,
      evidence: [{
        id: randomUUID(), sourceType, sourceTitle, sourceUrl, sourceDate,
        analyzedAt: new Date().toISOString(), ...assessment,
      }, ...item.evidence],
    }),
  };
  const saved = await saveJobPreselection(job.id, version, next);
  return saved ? json(await asPreselectionView(job, saved)) : problem(conflictMessage, 409);
}
