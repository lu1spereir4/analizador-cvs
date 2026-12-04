import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_SCORING_CONFIG } from '@/lib/analysis/scoringConfig';
import { executeJobAnalysis } from '@/lib/analysis/workflow';
import { buildPreselectionWorkbook } from '@/lib/export/preselection';
import { getJob, getJobPreselection, listDocumentsByJob, saveJobPreselection } from '@/lib/db';
import type { DocumentRecord, JobRecord } from '@/lib/db/types';
import { DEFAULT_SALARY_CONTEXT, type Applicant, type PreselectionData } from '@/lib/preselection/types';
import { PATCH } from '@/app/api/jobs/[jobId]/preselection/route';
import { POST as analyze } from '@/app/api/jobs/[jobId]/preselection/analyze/route';
import { GET as excel } from '@/app/api/jobs/[jobId]/preselection/export/xlsx/route';

vi.mock('@/lib/auth/session', () => ({ checkRequestAuth: vi.fn(async () => true) }));
vi.mock('@/lib/db', () => ({
  getJob: vi.fn(), getJobPreselection: vi.fn(), listDocumentsByJob: vi.fn(), saveJobPreselection: vi.fn(),
}));
vi.mock('@/lib/analysis/workflow', () => ({
  executeJobAnalysis: vi.fn(), isJobProcessing: vi.fn(() => false),
}));
vi.mock('@/lib/export/preselection', () => ({
  buildPreselectionWorkbook: vi.fn(async () => Buffer.from('test')),
  preselectionWorkbookFilename: vi.fn(() => 'Top.xlsx'),
}));

const jobId = '79f53f0d-39c5-4e76-8cd8-9f7fcdd75a8e';
const eligibleId = 'fce706a9-96cb-41f6-8b12-7ba084a317c5';
const overCapId = 'e2c0c67b-e12f-4c74-8506-be75cbc3b889';
const documentId = '3bdc4f76-5d5b-4cac-ae0a-12d6024f5b5f';
const overCapDocumentId = '9ee4c374-c205-4539-820b-2f9cc2b3f95b';
const context = { params: Promise.resolve({ jobId }) };
const endpoint = `http://localhost/api/jobs/${jobId}/preselection`;
const job: JobRecord = {
  id: jobId, title: 'Vacante de prueba', raw_description: '', created_at: '', updated_at: '',
  scoring_config: DEFAULT_SCORING_CONFIG,
  structured_profile: {
    jobTitle: 'Vacante de prueba', mustHave: [], niceToHave: [],
    experienceRequirements: { minYears: 0, description: '' }, languageRequirements: [],
    educationRequirements: [], responsibilities: [], contextualRequirements: [],
  },
};

function person(id: string, docId: string, amount: number): Applicant {
  return {
    id, sourceKey: id, sourceRow: 2, name: `Postulante ${amount}`, headline: null, currentRole: null,
    company: null, currentRoleStart: null, degree: null, institution: null, appliedAt: null, linkedinUrl: null,
    salary: { raw: String(amount), minimum: amount, maximum: amount, ...DEFAULT_SALARY_CONTEXT },
    answers: [], documentId: docId, evidence: [],
  };
}

function document(id: string): DocumentRecord {
  return {
    id, job_id: jobId, original_filename: 'Prueba.pdf', normalized_filename: null,
    blob_path: 'prueba.pdf', mime_type: 'application/pdf', file_size: 128, sha256: 'a'.repeat(64),
    status: 'uploaded', error: null, retry_count: 0, created_at: '', updated_at: '',
  };
}

const state: PreselectionData = {
  source: null,
  settings: {
    topCount: 5, salaryDefaults: DEFAULT_SALARY_CONTEXT,
    budget: { ...DEFAULT_SALARY_CONTEXT, minimum: null, maximum: 1_600_000 },
  },
  applicants: [person(eligibleId, documentId, 1_400_000), person(overCapId, overCapDocumentId, 1_800_000)],
  selectedIds: [overCapId, eligibleId],
};

function patch(body: object) {
  return new NextRequest(endpoint, {
    method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(getJob).mockResolvedValue(job);
  vi.mocked(listDocumentsByJob).mockResolvedValue([document(documentId), document(overCapDocumentId)]);
  vi.mocked(getJobPreselection).mockImplementation(async () => ({ version: 3, data: structuredClone(state) }));
  vi.mocked(saveJobPreselection).mockImplementation(async (_jobId, version, data) => ({ version: version + 1, data }));
});

describe('Top estricto por renta', () => {
  it('rechaza una selección manual fuera del tope y retira las rentas inválidas de selecciones anteriores', async () => {
    const invalid = await PATCH(patch({ version: 3, selectedIds: [overCapId] }), context);
    expect(invalid.status).toBe(400);
    expect(saveJobPreselection).not.toHaveBeenCalled();

    const updated = await PATCH(patch({ version: 3, settings: {
      ...state.settings, budget: { ...DEFAULT_SALARY_CONTEXT, maximum: 1_300_000 },
    } }), context);
    expect(updated.status).toBe(200);
    expect(await updated.json()).toMatchObject({ selectedIds: [], suggestedIds: [] });
    expect(saveJobPreselection).toHaveBeenCalledWith(jobId, 3, expect.objectContaining({ selectedIds: [] }));
  });

  it('limita exportación y análisis a CV elegibles del snapshot y rechaza las versiones vencidas', async () => {
    const stale = await excel(new NextRequest(`${endpoint}/export/xlsx?version=2`), context);
    expect(stale.status).toBe(409);
    expect(buildPreselectionWorkbook).not.toHaveBeenCalled();

    const exported = await excel(new NextRequest(`${endpoint}/export/xlsx?version=3`), context);
    expect(exported.status).toBe(200);
    expect(vi.mocked(buildPreselectionWorkbook).mock.calls[0][1].map(({ id }) => id)).toEqual([eligibleId]);

    const analyzed = await analyze(new NextRequest(`${endpoint}/analyze?version=3`, { method: 'POST' }), context);
    expect(analyzed.status).toBe(202);
    expect(await analyzed.json()).toMatchObject({ totalDocuments: 1 });
    expect(executeJobAnalysis).toHaveBeenCalledWith(jobId, [documentId]);
  });

  it('conserva un contexto no comparable configurado antes y deja esa renta pendiente de aclaración', async () => {
    const legacy = structuredClone(state);
    legacy.settings.salaryDefaults.currency = 'USD';
    legacy.applicants[0].salary.currency = null;
    vi.mocked(getJobPreselection).mockResolvedValue({ version: 3, data: legacy });
    const response = await excel(new NextRequest(`${endpoint}/export/xlsx?version=3`), context);
    expect(response.status).toBe(400);
    expect(buildPreselectionWorkbook).not.toHaveBeenCalled();
  });
});
