import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { checkRequestAuth } from '@/lib/auth/session';
import { getJob, getJobPreselection, listDocumentsByJob } from '@/lib/db';
import type { JobRecord } from '@/lib/db/types';
import { compareSalary, effectiveApplicantSalary, rankPreselection, resolveSalary, suggestTopIds } from './evaluation';
import type { PreselectionData, PreselectionView } from './types';
import { DEFAULT_SALARY_CONTEXT, MAX_SHORTLIST } from './types';

export { MAX_SHORTLIST } from './types';
export const revisionSchema = z.number().int().nonnegative();
export const idSchema = z.string().uuid();
const clpAmount = z.number().int().positive().max(1_000_000_000_000);
const topCountSchema = z.number().int().min(1).max(MAX_SHORTLIST);
const fixedSalaryContext = {
  currency: z.literal(DEFAULT_SALARY_CONTEXT.currency),
  period: z.literal(DEFAULT_SALARY_CONTEXT.period),
  basis: z.literal(DEFAULT_SALARY_CONTEXT.basis),
};

const budgetSchema = z.object({
  ...fixedSalaryContext,
  maximum: clpAmount,
}).transform((budget) => ({ ...budget, minimum: null }));

export const salaryCorrectionSchema = z.object({
  ...fixedSalaryContext,
  minimum: clpAmount,
  maximum: clpAmount,
}).refine(({ minimum, maximum }) => minimum === maximum, 'Ingresa un monto único');

export const settingsSchema = z.object({
  budget: budgetSchema.nullable(),
  topCount: topCountSchema,
}).transform((settings) => ({ ...settings, salaryDefaults: DEFAULT_SALARY_CONTEXT }));

export type JobContext = { params: Promise<{ jobId: string }> };

export function json(data: unknown, status = 200) {
  return NextResponse.json(data, { status, headers: { 'Cache-Control': 'private, no-store' } });
}

export function problem(error: string, status: number) {
  return json({ error }, status);
}

export function requirePreselectionVersion(req: NextRequest, version: number) {
  const input = req.nextUrl.searchParams.get('version');
  if (input === null) return null;
  const parsed = revisionSchema.safeParse(/^\d+$/.test(input) ? Number(input) : null);
  if (!parsed.success) return problem('La versión de la preselección no es válida.', 400);
  return parsed.data === version ? null : problem(conflictMessage, 409);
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
      salaryDefaults: DEFAULT_SALARY_CONTEXT,
      topCount: Math.min(MAX_SHORTLIST, Math.max(1, job.scoring_config?.topCandidatesCount ?? 10)),
    },
    applicants: [],
    selectedIds: [],
  };
}

export function eligibleSelectionIds(data: PreselectionData, requested: readonly string[] = data.selectedIds): string[] {
  const eligible = new Set(data.applicants.filter((applicant) =>
    compareSalary(effectiveApplicantSalary(applicant), data.settings.budget) === 'compatible').map(({ id }) => id));
  return [...new Set(requested)].filter((id) => eligible.has(id)).slice(0, data.settings.topCount);
}

function normalizePreselection(data: PreselectionData): PreselectionData {
  const budget = budgetSchema.safeParse(data.settings.budget);
  const topCount = topCountSchema.safeParse(data.settings.topCount);
  const settings = {
    budget: budget.success ? budget.data : null,
    salaryDefaults: DEFAULT_SALARY_CONTEXT,
    topCount: topCount.success ? topCount.data : 10,
  };
  const applicants = data.applicants.map((applicant) => ({
    ...applicant,
    salary: resolveSalary(applicant.salary, data.settings.salaryDefaults),
  }));
  const normalized = { ...data, settings, applicants };
  return { ...normalized, selectedIds: eligibleSelectionIds(normalized) };
}

export async function loadPreselection(job: JobRecord) {
  const state = await getJobPreselection(job.id);
  return state ? { ...state, data: normalizePreselection(state.data) } : { version: 0, data: emptyPreselection(job) };
}

export async function asPreselectionView(
  job: JobRecord,
  state: { version: number; data: PreselectionData },
): Promise<PreselectionView> {
  const { version } = state;
  const data = normalizePreselection(state.data);
  const documents = data.applicants.some((applicant) => applicant.documentId) ? await listDocumentsByJob(job.id) : [];
  const applicants = rankPreselection(data, job, documents);
  return {
    version,
    source: data.source,
    settings: data.settings,
    applicants,
    selectedIds: data.selectedIds,
    suggestedIds: suggestTopIds(applicants, data.settings.topCount),
    hasStructuredProfile: Boolean(job.structured_profile),
  };
}

export function selectedApplicants(view: PreselectionView) {
  const applicants = new Map(view.applicants.filter(({ eligibleForTop }) => eligibleForTop)
    .map((applicant) => [applicant.id, applicant]));
  return [...new Set(view.selectedIds)].flatMap((id) => {
    const applicant = applicants.get(id);
    return applicant ? [applicant] : [];
  }).slice(0, view.settings.topCount);
}

export const conflictMessage = 'La preselección se actualizó. Recarga la información y vuelve a intentar.';
