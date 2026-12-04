import { describe, it, expect, vi, beforeEach } from 'vitest';
import { executeJobAnalysis } from '../lib/analysis/workflow';
import { DEFAULT_SCORING_CONFIG } from '../lib/analysis/scoringConfig';
import * as db from '../lib/db';
import * as storage from '../lib/storage/blob';
import * as ai from '../lib/ai/gemini';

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
  vi.clearAllMocks();
});

describe('Workflow Recovery & Stale Analysis Invalidation', () => {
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
