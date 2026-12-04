import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { GET, POST } from '@/app/api/jobs/[jobId]/preselection/batch/route';
import { DEFAULT_SCORING_CONFIG } from '@/lib/analysis/scoringConfig';
import { executeJobAnalysis } from '@/lib/analysis/workflow';
import { getJob, getJobPreselection, listAnalysesByJob, listDocumentsByJob, saveJobPreselection } from '@/lib/db';
import type { CandidateAnalysisRecord, DocumentRecord, JobRecord } from '@/lib/db/types';
import { planBatchMatches, resolveBatchDocumentIds } from '@/lib/preselection/matching';
import { DEFAULT_SALARY_CONTEXT, type Applicant, type PreselectionData } from '@/lib/preselection/types';

vi.mock('@/lib/auth/session', () => ({ checkRequestAuth: vi.fn(async () => true) }));
vi.mock('@/lib/analysis/workflow', () => ({ executeJobAnalysis: vi.fn(async () => {}), isJobProcessing: vi.fn(() => false) }));
vi.mock('@/lib/db', () => ({
  getJob: vi.fn(), getJobPreselection: vi.fn(), listDocumentsByJob: vi.fn(), getLatestAnalysisRun: vi.fn(async () => null),
  listAnalysesByJob: vi.fn(), saveJobPreselection: vi.fn(),
}));

const jobId = '79f53f0d-39c5-4e76-8cd8-9f7fcdd75a8e';
const firstDocumentId = '3bdc4f76-5d5b-4cac-ae0a-12d6024f5b5f';
const secondDocumentId = '9ee4c374-c205-4539-820b-2f9cc2b3f95b';
const batchId = 'f0aa5152-f7d9-4d12-a98d-2f8c45fd198f';
const endpoint = `http://localhost/api/jobs/${jobId}/preselection/batch`;
const context = { params: Promise.resolve({ jobId }) };
const job: JobRecord = {
  id: jobId, title: 'Vacante de prueba', raw_description: '', created_at: '', updated_at: '',
  scoring_config: DEFAULT_SCORING_CONFIG,
  structured_profile: {
    jobTitle: 'Vacante de prueba', mustHave: [], niceToHave: [],
    experienceRequirements: { minYears: 0, description: '' }, languageRequirements: [],
    educationRequirements: [], responsibilities: [], contextualRequirements: [],
  },
};

function person(id: string, name: string, amount = 1_200_000): Applicant {
  return {
    id, sourceKey: id, sourceRow: 2, name, headline: null, currentRole: null,
    company: null, currentRoleStart: null, degree: null, institution: null, appliedAt: null, linkedinUrl: null,
    salary: { raw: String(amount), minimum: amount, maximum: amount, ...DEFAULT_SALARY_CONTEXT },
    answers: [], documentId: null, evidence: [],
  };
}

function document(id: string, extra: Partial<DocumentRecord> = {}): DocumentRecord {
  return {
    id, job_id: jobId, original_filename: 'Nombre Por Confirmar.pdf', normalized_filename: null,
    blob_path: 'prueba.pdf', mime_type: 'application/pdf', file_size: 128, sha256: id.repeat(2),
    status: 'completed', error: null, retry_count: 0, created_at: '', updated_at: '', ...extra,
  };
}

function analysis(docId: string, name: string, confidence = 0.96): CandidateAnalysisRecord {
  return {
    id: docId, job_id: jobId, document_id: docId,
    candidate_profile: {
      fullName: name, firstName: '', lastName: '', email: null, phone: null, location: null, currentRole: null,
      estimatedSeniority: null, totalExperienceYears: null, relevantExperienceYears: null,
      education: [], experience: [], technicalSkills: [], certifications: [], languages: [], projects: [],
    },
    criterion_evaluation: {
      criteria: [], strengths: [], gaps: [], notEvidenced: [],
      documentMeta: { extractionConfidence: confidence, needsManualReview: false },
    },
    score: 0, must_have_coverage: 0, relevant_experience: 0, rank: null, reason_for_rank: null,
    model_used: 'fixture', prompt_version: 'v1', scoring_version: 'v1', created_at: '', updated_at: '',
  };
}

function state(applicants: Applicant[], documentIds = [firstDocumentId], selectedIds = [applicants[0].id]): PreselectionData {
  return {
    source: null, settings: {
      topCount: 2, salaryDefaults: DEFAULT_SALARY_CONTEXT,
      budget: { ...DEFAULT_SALARY_CONTEXT, minimum: null, maximum: 1_600_000 },
    },
    applicants, selectedIds, batch: { id: batchId, documentIds },
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(getJob).mockResolvedValue(job);
  vi.mocked(listDocumentsByJob).mockResolvedValue([]);
  vi.mocked(listAnalysesByJob).mockResolvedValue([]);
});

describe('Análisis por lote y vinculación por contenido', () => {
  it('normaliza el duplicado al CV original y rechaza identificadores de otras vacantes', () => {
    const original = document(firstDocumentId);
    const duplicate = document(secondDocumentId, { status: 'duplicate', sha256: original.sha256 });
    expect(resolveBatchDocumentIds(jobId, [secondDocumentId, firstDocumentId], [original, duplicate])).toEqual([firstDocumentId]);
    expect(resolveBatchDocumentIds(jobId, [secondDocumentId], [document(secondDocumentId, { job_id: 'otro' })])).toBeNull();
  });

  it('detecta homónimos fuera del Top y conflictos entre dos documentos antes de vincular uno de ellos', () => {
    const docs = [document(firstDocumentId), document(secondDocumentId)];
    const sameName = [analysis(firstDocumentId, 'ANA PÉREZ'), analysis(secondDocumentId, 'Ana Perez')];
    const homonyms = state([person('primera', 'Ana Pérez'), person('segunda', 'Ana Perez')]);
    const one = planBatchMatches(jobId, homonyms, docs, sameName, true);
    expect(one.links.size).toBe(0);
    expect(one.documents[0]).toMatchObject({ status: 'needs_review', applicantId: null });

    const bothFiles = state([person('única', 'Ana Pérez')], [firstDocumentId, secondDocumentId]);
    const two = planBatchMatches(jobId, bothFiles, docs, sameName, true);
    expect(two.links.size).toBe(0);
    expect(two.documents.every(({ status: item }) => item === 'needs_review')).toBe(true);
  });

  it('no adivina desde el nombre de archivo, exige confianza y respeta las correcciones manuales y la renta', () => {
    const current = state([person('primera', 'Ana Pérez')]);
    const docs = [document(firstDocumentId, { original_filename: 'Ana Pérez.pdf' })];
    for (const candidate of [analysis(firstDocumentId, ''), analysis(firstDocumentId, 'Ana Pérez', 0.7)]) {
      expect(planBatchMatches(jobId, current, docs, [candidate], true).links.size).toBe(0);
    }
    const confident = analysis(firstDocumentId, 'ANA PÉREZ');
    expect(planBatchMatches(jobId, current, docs, [confident], false).links.size).toBe(0);
    expect(planBatchMatches(jobId, current, docs, [confident], true).links.get('primera')).toBe(firstDocumentId);
    expect(planBatchMatches(jobId, { ...current, preventAutoLinkDocumentIds: [firstDocumentId] }, docs, [confident], true)
      .documents[0].status).toBe('needs_review');
    expect(planBatchMatches(jobId, state([person('primera', 'Ana Pérez', 2_400_000)]), docs, [confident], true)
      .documents[0].status).toBe('outside_top');
    const manuallyAssigned = { ...current, applicants: [{ ...current.applicants[0], documentId: firstDocumentId }] };
    const manual = planBatchMatches(jobId, manuallyAssigned, docs, [], true);
    expect(manual.documents[0].status).toBe('linked');
    expect(manual.links.size).toBe(0);
  });

  it('el arranque exige documentos propios y la lectura reanuda la vinculación confirmada de manera idempotente', async () => {
    let stored = { version: 3, data: state([person('primera', 'Ana Pérez')]) };
    vi.mocked(getJobPreselection).mockImplementation(async () => structuredClone(stored));
    vi.mocked(saveJobPreselection).mockImplementation(async (_jobId, version, data) => {
      if (version !== stored.version) return null;
      stored = { version: version + 1, data };
      return structuredClone(stored);
    });
    vi.mocked(listDocumentsByJob).mockResolvedValue([document(firstDocumentId), document(secondDocumentId, { job_id: 'otro' })]);
    vi.mocked(listAnalysesByJob).mockResolvedValue([analysis(firstDocumentId, 'Ana Perez')]);
    const response = await POST(new NextRequest(endpoint, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ version: 3, documentIds: [secondDocumentId] }),
    }), context);
    expect(response.status).toBe(400);
    expect(executeJobAnalysis).not.toHaveBeenCalled();
    expect(saveJobPreselection).not.toHaveBeenCalled();

    const reconciled = await GET(new NextRequest(endpoint), context);
    expect(await reconciled.json()).toMatchObject({ version: 4, batch: { linkedDocuments: 1, status: 'completed' } });
    expect(stored.data.applicants[0].documentId).toBe(firstDocumentId);
    const polled = await GET(new NextRequest(endpoint), context);
    expect(await polled.json()).toMatchObject({ version: 4, batch: { linkedDocuments: 1 } });
    expect(saveJobPreselection).toHaveBeenCalledTimes(1);
  });
});
