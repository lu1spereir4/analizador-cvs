import { describe, it, expect, vi, beforeEach } from 'vitest';
import { executeJobAnalysis, isJobProcessing } from '../lib/analysis/workflow';
import { DEFAULT_SCORING_CONFIG } from '../lib/analysis/scoringConfig';
import * as db from '../lib/db';
import * as storage from '../lib/storage/blob';
import * as ai from '../lib/ai/gemini';
import { analysisContextKey } from '../lib/analysis/context';

vi.mock('../lib/db', () => ({
  getJob: vi.fn(),
  listDocumentsByJob: vi.fn(),
  updateDocument: vi.fn(),
  upsertCandidateAnalysis: vi.fn(),
  findAnalysis: vi.fn(),
  createAnalysisRun: vi.fn(),
  updateAnalysisRun: vi.fn(),
  getLatestAnalysisRun: vi.fn(),
  listAnalysesByJob: vi.fn(),
  updateAnalysisRankings: vi.fn(),
}));

vi.mock('../lib/storage/blob', () => ({
  getFileBuffer: vi.fn(),
}));

vi.mock('../lib/ai/gemini', () => ({
  analyzeCandidateDocument: vi.fn(),
  resolveGeminiModel: vi.fn(() => 'gemini-3.5-flash'),
}));

vi.mock('../lib/ai/openrouter', () => ({
  isOpenRouterConfigured: vi.fn(() => false),
}));

vi.mock('../lib/ai/contextCache', () => ({
  getOrCreateJobContextCache: vi.fn(async () => null),
  DEFAULT_CACHE_MIN_DOCS: 3,
}));

const sampleProfile: any = {
  jobTitle: 'Prevencionista de Riesgos',
  mustHave: [
    { id: 'must_sso', label: 'SSO', description: 'Normativa SSO', category: 'must_have' },
  ],
  niceToHave: [],
  experienceRequirements: { minYears: 1, description: 'Planta industrial' },
  educationRequirements: [],
  languageRequirements: [],
  responsibilities: [],
  contextualRequirements: [],
};

const mockAiResponse: any = {
  modelUsed: 'gemini-3.5-flash-lite',
  candidate: {
    fullName: 'Alicia Gómez Roa',
    firstName: 'Alicia',
    lastName: 'Gómez Roa',
    email: 'alicia@example.com',
    phone: null,
    location: null,
    currentRole: 'Prevencionista de Riesgos',
    estimatedSeniority: 'Senior',
    totalExperienceYears: 4,
    relevantExperienceYears: 4,
    education: [{ institution: 'UDLA', degree: 'Ingeniería en Prevención de Riesgos' }],
    experience: [
      {
        company: 'Planta Industrial',
        role: 'Prevencionista',
        startDate: '2021-01',
        endDate: '2025-01',
        description: 'Gestión de seguridad y salud ocupacional',
        technologies: ['SAP', 'Excel'],
      },
    ],
    technicalSkills: ['SAP', 'Excel', 'ISO 45001'],
    certifications: [],
    languages: [],
    projects: [{ name: 'Plan SSO', description: '' }],
  },
  evaluation: {
    criteria: [
      {
        criterionId: 'must_sso',
        status: 'VERIFIED_MATCH',
        confidence: 0.95,
        evidence: ['DS 594'],
        notes: 'Cumple',
      },
    ],
    strengths: ['SSO'],
    gaps: [],
    notEvidenced: [],
  },
  document: {
    extractionConfidence: 0.95,
    needsManualReview: false,
    notes: '',
  },
};

beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(db.updateAnalysisRun).mockResolvedValue({} as any);
});

describe('Workflow Recovery & Stale Analysis Invalidation', () => {
  function setupRecovery(status = 'processing', profile = sampleProfile, cachedContext = analysisContextKey(sampleProfile)) {
    const document = {
      id: 'recovery-cv', job_id: 'recovery-job', original_filename: 'cv.pdf', blob_path: 'cv.pdf',
      mime_type: 'application/pdf', status, retry_count: 0,
    };
    const cached = {
      id: 'cached-analysis', document_id: document.id, job_id: document.job_id,
      candidate_profile: mockAiResponse.candidate, prompt_version: 'cv-analysis-v1',
      criterion_evaluation: {
        ...mockAiResponse.evaluation, analysisContextKey: cachedContext,
        documentMeta: { extractionConfidence: 0.95, needsManualReview: true },
      },
    };
    vi.mocked(db.getJob).mockResolvedValue({
      id: document.job_id, title: 'Prevencionista', structured_profile: profile, scoring_config: DEFAULT_SCORING_CONFIG,
    } as any);
    vi.mocked(db.listDocumentsByJob).mockImplementation(async () => [{ ...document }] as any);
    vi.mocked(db.updateDocument).mockImplementation(async (_, update) => {
      if (update.status) document.status = update.status;
      return { ...document, ...update } as any;
    });
    vi.mocked(db.getLatestAnalysisRun).mockResolvedValue({ id: 'recovery-run', status: 'processing', total_documents: 1 } as any);
    vi.mocked(db.createAnalysisRun).mockResolvedValue({ id: 'recovery-run', status: 'processing' } as any);
    vi.mocked(db.findAnalysis).mockResolvedValue(cached as any);
    vi.mocked(db.listAnalysesByJob).mockResolvedValue([]);
    if (status === 'completed' || status === 'needs_review') vi.mocked(db.listAnalysesByJob).mockResolvedValueOnce([cached] as any);
    vi.mocked(storage.getFileBuffer).mockResolvedValue(Buffer.from('%PDF-1.4 content'));
    vi.mocked(ai.analyzeCandidateDocument).mockResolvedValue(mockAiResponse);
    return { document, cached };
  }

  it('reuses matching context after interruption without losing the required manual review', async () => {
    setupRecovery();
    await executeJobAnalysis('recovery-job');
    expect(ai.analyzeCandidateDocument).not.toHaveBeenCalled();
    expect(db.updateDocument).toHaveBeenLastCalledWith('recovery-cv', { status: 'needs_review', error: null });
  });

  it.each(['queued', 'completed', 'needs_review'])('invalidates %s CV when a recruiter edits a criterion without changing its ID', async (status) => {
    const changedProfile = {
      ...sampleProfile,
      mustHave: [{ ...sampleProfile.mustHave[0], description: 'Debe acreditar cinco años en minería subterránea' }],
    };
    setupRecovery(status, changedProfile);
    await executeJobAnalysis('recovery-job');
    expect(ai.analyzeCandidateDocument).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ jobProfile: changedProfile }));
    expect(db.upsertCandidateAnalysis).toHaveBeenCalledWith(expect.objectContaining({
      criterion_evaluation: expect.objectContaining({ analysisContextKey: analysisContextKey(changedProfile) }),
    }));
  });

  it('does not spend another AI request for a completed CV with the same criteria', async () => {
    setupRecovery('completed');
    await executeJobAnalysis('recovery-job');
    expect(ai.analyzeCandidateDocument).not.toHaveBeenCalled();
    expect(storage.getFileBuffer).not.toHaveBeenCalled();
    expect(db.updateDocument).not.toHaveBeenCalled();
  });

  it('reanalyzes legacy evaluations whose criterion IDs cannot prove the current requirements were evaluated', async () => {
    setupRecovery('completed', sampleProfile, '');
    await executeJobAnalysis('recovery-job');
    expect(ai.analyzeCandidateDocument).toHaveBeenCalledTimes(1);
  });

  it('keeps the job lock while another worker finishes after one worker encounters a storage failure', async () => {
    const { document } = setupRecovery('queued');
    const sibling = { ...document, id: 'second-cv', blob_path: 'second.pdf' };
    vi.mocked(db.listDocumentsByJob).mockImplementation(async () => [{ ...document }, { ...sibling }] as any);
    vi.mocked(db.findAnalysis).mockResolvedValue(null);
    vi.mocked(db.updateDocument).mockImplementation(async (id, update) => {
      if (id === document.id) throw new Error('Synthetic persistence interruption');
      if (update.status) sibling.status = update.status;
      return { ...sibling, ...update } as any;
    });
    let completeAI!: (value: any) => void;
    const pendingAI = new Promise<any>((resolve) => { completeAI = resolve; });
    vi.mocked(ai.analyzeCandidateDocument).mockReturnValue(pendingAI);

    const run = executeJobAnalysis('recovery-job');
    await vi.waitFor(() => expect(ai.analyzeCandidateDocument).toHaveBeenCalledTimes(1));
    expect(isJobProcessing('recovery-job')).toBe(true);
    await executeJobAnalysis('recovery-job');
    expect(ai.analyzeCandidateDocument).toHaveBeenCalledTimes(1);
    completeAI(mockAiResponse);
    await run;
    expect(isJobProcessing('recovery-job')).toBe(false);
    expect(db.updateAnalysisRun).toHaveBeenLastCalledWith('recovery-run', expect.objectContaining({ status: 'failed' }));
  });

  it('isolates a bad CV and retries it without paying to analyze its successful sibling again', async () => {
    const { document } = setupRecovery('queued');
    const sibling = { ...document, id: 'second-cv', blob_path: 'second.pdf' };
    const docs = [document, sibling];
    const saved = new Map<string, any>();
    vi.mocked(db.listDocumentsByJob).mockImplementation(async () => structuredClone(docs) as any);
    vi.mocked(db.updateDocument).mockImplementation(async (id, update) => {
      const current = docs.find((doc) => doc.id === id)!;
      Object.assign(current, update);
      return { ...current } as any;
    });
    vi.mocked(db.upsertCandidateAnalysis).mockImplementation(async (analysis) => {
      const record = { ...analysis, id: analysis.document_id };
      saved.set(record.document_id, record);
      return record as any;
    });
    vi.mocked(db.findAnalysis).mockImplementation(async (id) => saved.get(id) ?? null);
    vi.mocked(ai.analyzeCandidateDocument).mockRejectedValueOnce(new Error('Synthetic unreadable CV')).mockResolvedValue(mockAiResponse);
    await executeJobAnalysis('recovery-job');
    expect(document.status).toBe('failed');
    expect(sibling.status).toBe('completed');
    expect(db.updateAnalysisRun).toHaveBeenLastCalledWith('recovery-run', expect.objectContaining({
      status: 'partial_failure', processed_documents: 1, failed_documents: 1,
    }));
    vi.mocked(db.listAnalysesByJob).mockResolvedValueOnce([...saved.values()]);
    await executeJobAnalysis('recovery-job');
    expect(ai.analyzeCandidateDocument).toHaveBeenCalledTimes(3);
    expect(document.status).toBe('completed');
    expect(db.updateAnalysisRun).toHaveBeenLastCalledWith('recovery-run', expect.objectContaining({
      status: 'completed', processed_documents: 2, failed_documents: 0,
    }));
  });

  it('recovers interrupted documents left in processing status instead of silently marking run completed', async () => {
    const doc = {
      id: 'stuck-doc',
      job_id: 'job-stuck',
      original_filename: 'cv.pdf',
      blob_path: 'cv.pdf',
      mime_type: 'application/pdf',
      status: 'processing',
      retry_count: 0,
    };
    const state = { status: 'processing' };

    vi.mocked(db.getJob).mockResolvedValue({
      id: 'job-stuck',
      title: 'Prevencionista de Riesgos',
      structured_profile: sampleProfile,
      scoring_config: DEFAULT_SCORING_CONFIG,
    } as any);
    vi.mocked(db.listDocumentsByJob).mockImplementation(async () => [{ ...doc, status: state.status }] as any);
    vi.mocked(db.updateDocument).mockImplementation(async (_id, updates) => {
      if (updates.status) state.status = updates.status;
      return { ...doc, ...updates } as any;
    });
    vi.mocked(db.getLatestAnalysisRun).mockResolvedValue({
      id: 'run-1',
      status: 'processing',
      total_documents: 1,
    } as any);
    vi.mocked(db.findAnalysis).mockResolvedValue(null);
    vi.mocked(storage.getFileBuffer).mockResolvedValue(Buffer.from('%PDF-1.4 content'));
    vi.mocked(ai.analyzeCandidateDocument).mockResolvedValue(mockAiResponse);
    vi.mocked(db.listAnalysesByJob).mockResolvedValue([]);

    await executeJobAnalysis('job-stuck');

    expect(ai.analyzeCandidateDocument).toHaveBeenCalledTimes(1);
    expect(db.upsertCandidateAnalysis).toHaveBeenCalledTimes(1);
    expect(db.upsertCandidateAnalysis).toHaveBeenCalledWith(expect.objectContaining({
      model_used: mockAiResponse.modelUsed,
    }));
    expect(db.updateDocument).toHaveBeenLastCalledWith(
      'stuck-doc',
      expect.objectContaining({ status: 'completed', normalized_filename: 'AliciaGomezCV.pdf' })
    );
    expect(db.updateAnalysisRun).toHaveBeenLastCalledWith(
      'run-1',
      expect.objectContaining({ status: 'completed', processed_documents: 1, failed_documents: 0 })
    );
  });

  it('re-analyzes document when job requirements changed and cached analysis lacks new criteria', async () => {
    const changedProfile = {
      ...sampleProfile,
      mustHave: [
        ...sampleProfile.mustHave,
        { id: 'must_new_critical', label: 'Nuevo Requisito', description: 'Obligatorio', category: 'must_have' },
      ],
    };
    const doc = {
      id: 'stale-doc',
      job_id: 'job-changed',
      original_filename: 'cv.pdf',
      blob_path: 'cv.pdf',
      mime_type: 'application/pdf',
      status: 'queued',
      retry_count: 0,
    };

    vi.mocked(db.getJob).mockResolvedValue({
      id: 'job-changed',
      title: 'Prevencionista de Riesgos',
      structured_profile: changedProfile,
      scoring_config: DEFAULT_SCORING_CONFIG,
    } as any);
    vi.mocked(db.listDocumentsByJob).mockResolvedValue([doc] as any);
    vi.mocked(db.getLatestAnalysisRun).mockResolvedValue({
      id: 'run-2',
      status: 'processing',
      total_documents: 1,
    } as any);
    // Existing analysis only evaluated 'must_sso', missing 'must_new_critical'
    vi.mocked(db.findAnalysis).mockResolvedValue({
      id: 'old-analysis',
      document_id: 'stale-doc',
      candidate_profile: mockAiResponse.candidate,
      criterion_evaluation: mockAiResponse.evaluation,
    } as any);
    vi.mocked(storage.getFileBuffer).mockResolvedValue(Buffer.from('%PDF-1.4 content'));
    vi.mocked(ai.analyzeCandidateDocument).mockResolvedValue(mockAiResponse);
    vi.mocked(db.listAnalysesByJob).mockResolvedValue([]);

    await executeJobAnalysis('job-changed');

    expect(ai.analyzeCandidateDocument).toHaveBeenCalledTimes(1);
    expect(db.upsertCandidateAnalysis).toHaveBeenCalledTimes(1);
  });

  it('processes linked shortlist documents without pulling other CVs into the run', async () => {
    const selected = {
      id: 'selected-cv', job_id: 'shortlist-job', original_filename: 'selected.pdf',
      blob_path: 'selected.pdf', mime_type: 'application/pdf', status: 'uploaded', retry_count: 0,
    };
    const outside = { ...selected, id: 'outside-cv', blob_path: 'outside.pdf' };
    vi.mocked(db.getJob).mockResolvedValue({
      id: 'shortlist-job', title: 'Prevencionista', structured_profile: sampleProfile, scoring_config: DEFAULT_SCORING_CONFIG,
    } as any);
    vi.mocked(db.listDocumentsByJob).mockImplementation(async () => [{ ...selected }, outside] as any);
    vi.mocked(db.updateDocument).mockImplementation(async (_, update) => {
      if (update.status) selected.status = update.status;
      return { ...selected, ...update } as any;
    });
    vi.mocked(db.getLatestAnalysisRun).mockResolvedValue(null);
    vi.mocked(db.createAnalysisRun).mockResolvedValue({ id: 'shortlist-run', total_documents: 1 } as any);
    vi.mocked(db.findAnalysis).mockResolvedValue(null);
    vi.mocked(storage.getFileBuffer).mockResolvedValue(Buffer.from('%PDF-1.4 content'));
    vi.mocked(ai.analyzeCandidateDocument).mockResolvedValue(mockAiResponse);
    vi.mocked(db.listAnalysesByJob).mockResolvedValue([]);

    await executeJobAnalysis('shortlist-job', ['selected-cv']);

    expect(db.createAnalysisRun).toHaveBeenCalledWith('shortlist-job', 1, ['selected-cv']);
    expect(storage.getFileBuffer).toHaveBeenCalledExactlyOnceWith('selected.pdf');
    expect(ai.analyzeCandidateDocument).toHaveBeenCalledTimes(1);
    expect(db.upsertCandidateAnalysis).toHaveBeenCalledWith(expect.objectContaining({
      criterion_evaluation: expect.objectContaining({
        documentMeta: { extractionConfidence: 0.95, needsManualReview: false },
      }),
    }));
    expect(db.updateDocument).not.toHaveBeenCalledWith('outside-cv', expect.anything());
    expect(db.updateAnalysisRun).toHaveBeenLastCalledWith('shortlist-run', expect.objectContaining({
      status: 'completed', processed_documents: 1,
    }));
  });
});
