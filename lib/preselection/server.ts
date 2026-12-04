import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { checkRequestAuth } from '@/lib/auth/session';
import { getJob, getJobPreselection, listDocumentsByJob } from '@/lib/db';
import type { JobRecord } from '@/lib/db/types';
import { rankPreselection } from './evaluation';
import type { PreselectionData, PreselectionView } from './types';

export const MAX_SHORTLIST = 200;
export const revisionSchema = z.number().int().nonnegative();
export const idSchema = z.string().uuid();
const currency = z.string().trim().regex(/^[a-z]{3}$/i).transform((value) => value.toUpperCase());
const period = z.enum(['monthly', 'annual']);
const basis = z.enum(['net', 'gross']);

export const salaryBandSchema = z.object({
  currency,
  period,
  basis,
  minimum: z.number().positive().max(1_000_000_000_000),
  maximum: z.number().positive().max(1_000_000_000_000),
}).refine(({ minimum, maximum }) => minimum <= maximum, 'Rango de renta invertido');

export const settingsSchema = z.object({
  budget: salaryBandSchema.nullable(),
  salaryDefaults: z.object({ currency: currency.nullable(), period: period.nullable(), basis: basis.nullable() }),
  topCount: z.number().int().min(1).max(MAX_SHORTLIST),
});

export type JobContext = { params: Promise<{ jobId: string }> };

export function json(data: unknown, status = 200) {
  return NextResponse.json(data, { status, headers: { 'Cache-Control': 'private, no-store' } });
}

export function problem(error: string, status: number) {
  return json({ error }, status);
}

export async function loadAuthorizedJob(req: NextRequest, context: JobContext): Promise<JobRecord | NextResponse> {
  if (!(await checkRequestAuth(req))) return problem('No autorizado', 401);
  const { jobId } = await context.params;
  if (!idSchema.safeParse(jobId).success) return problem('Proceso no encontrado', 404);
  return (await getJob(jobId)) ?? problem('Proceso no encontrado', 404);
}

export function emptyPreselection(job: JobRecord): PreselectionData {
  return {
    source: null,
    settings: {
      budget: null,
      salaryDefaults: { currency: null, period: null, basis: null },
      topCount: Math.min(MAX_SHORTLIST, Math.max(1, job.scoring_config?.topCandidatesCount ?? 10)),
    },
    applicants: [],
    selectedIds: [],
  };
}

export async function loadPreselection(job: JobRecord) {
  return (await getJobPreselection(job.id)) ?? { version: 0, data: emptyPreselection(job) };
}

export async function asPreselectionView(
  job: JobRecord,
  { version, data }: { version: number; data: PreselectionData },
): Promise<PreselectionView> {
  const documents = data.applicants.some((applicant) => applicant.documentId) ? await listDocumentsByJob(job.id) : [];
  return {
    version,
    source: data.source,
    settings: data.settings,
    applicants: rankPreselection(data, job, documents),
    selectedIds: data.selectedIds,
    hasStructuredProfile: Boolean(job.structured_profile),
  };
}

export function selectedApplicants(view: PreselectionView) {
  const applicants = new Map(view.applicants.map((applicant) => [applicant.id, applicant]));
  return view.selectedIds.flatMap((id) => {
    const applicant = applicants.get(id);
    return applicant ? [applicant] : [];
  });
}

export const conflictMessage = 'La preselección se actualizó. Recarga la información y vuelve a intentar.';
