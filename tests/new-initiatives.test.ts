import { describe, it, expect, vi, beforeEach } from 'vitest';
import { FileState } from '@google/generative-ai/server';
import {
  shouldUseGoogleFileApi,
  uploadAudioViaGoogleFileApi,
} from '../lib/ai/audioPauta';
import { withTimeout } from '../lib/ai/helpers';
import {
  buildDeterministicInterviewGuide,
  formatInterviewGuideAsText,
  resolveCriterionMeta,
} from '../lib/ai/interviewGuide';
import {
  normalizePersonName,
  computeNameSimilarity,
  computeCombined360Score,
  findBestCandidateMatchForAudio,
  buildBidirectionalAudioLinks,
  UNLINKED_SENTINEL,
} from '../lib/analysis/audioMatching';
import {
  encodeWinAnsiPdfString,
  generateCandidateOnePagerPdf,
  generateTopCandidatesExecutivePdf,
} from '../lib/export/pdf';
import {
  getOrCreateJobContextCache,
  clearContextCacheRegistry,
  getContextCacheStats,
} from '../lib/ai/contextCache';
import {
  AudioInterviewRecord,
  CandidateAnalysisRecord,
  JobRecord,
  StructuredJobProfile,
} from '../lib/db/types';
import { DEFAULT_SCORING_CONFIG } from '../lib/analysis/scoringConfig';

const sampleJobProfile: StructuredJobProfile = {
  jobTitle: 'Data Engineer Senior',
  mustHave: [
    { id: 'must_python', label: 'Python', description: 'Pipelines de datos en Python', category: 'must_have' },
    { id: 'must_aws', label: 'AWS Glue & Redshift', description: 'Arquitectura cloud en AWS', category: 'must_have' },
  ],
  niceToHave: [
    { id: 'nice_spark', label: 'Apache Spark', description: 'Procesamiento distribuido PySpark', category: 'nice_to_have' },
  ],
  experienceRequirements: { minYears: 4, description: '4 años construyendo ETL' },
  educationRequirements: ['Ingeniería Civil Informática'],
  languageRequirements: [{ language: 'Inglés', minLevel: 'B2' }],
  responsibilities: ['Diseñar pipelines batch y streaming'],
  contextualRequirements: [],
};

const sampleJob: JobRecord = {
  id: 'job-test-1',
  title: 'Data Engineer Senior',
  raw_description: 'Data Engineer Senior con Python y AWS',
  structured_profile: sampleJobProfile,
  scoring_config: DEFAULT_SCORING_CONFIG,
  created_at: new Date().toISOString(),
  updated_at: new Date().toISOString(),
};

function makeCandidate(overrides: Partial<CandidateAnalysisRecord> = {}): CandidateAnalysisRecord {
  return {
    id: 'cand-1',
    document_id: 'doc-1',
    job_id: 'job-test-1',
    candidate_profile: {
      fullName: 'María José González Soto',
      firstName: 'María José',
      lastName: 'González Soto',
      email: 'maria@example.com',
      phone: '+56911112222',
      location: 'Concepción, Chile',
      currentRole: 'Ingeniera de Datos',
      estimatedSeniority: 'Senior',
      totalExperienceYears: 5,
      relevantExperienceYears: 4.5,
      education: [{ institution: 'UdeC', degree: 'Ingeniería Civil Informática' }],
      experience: [
        {
          company: 'Arauco',
          role: 'Ingeniera de Datos',
          startDate: '2023-01',
          endDate: '2023-07',
          isCurrent: false,
          technologies: ['Python', 'SQL'],
        },
        {
          company: 'Masisa',
          role: 'Data Engineer',
          startDate: '2023-08',
          isCurrent: true,
          technologies: ['Python'],
        },
      ],
      technicalSkills: ['Python', 'SQL', 'Airflow'],
      certifications: [],
      languages: [{ language: 'Inglés', level: 'B2' }],
      projects: [],
    },
    criterion_evaluation: {
      criteria: [
        {
          criterionId: 'must_python',
          status: 'VERIFIED_MATCH',
          confidence: 0.95,
          evidence: ['4 años programando ETL en Python'],
          notes: 'Dominio sólido',
        },
        {
          criterionId: 'must_aws',
          status: 'NOT_EVIDENCED',
          confidence: 0.9,
          evidence: [],
          notes: 'No menciona AWS Glue ni Redshift',
        },
        {
          criterionId: 'nice_spark',
          status: 'PARTIAL_MATCH',
          confidence: 0.7,
          evidence: ['Curso de PySpark'],
          notes: 'Sin proyectos productivos detallados',
        },
      ],
      strengths: ['Sólida base en Python y SQL', 'Experiencia en sector industrial'],
      gaps: ['Falta experiencia comprobable en AWS Glue y Redshift'],
      notEvidenced: ['Streaming en tiempo real con Kafka'],
    },
    score: 82,
    must_have_coverage: 50,
    relevant_experience: 4.5,
    rank: 1,
    reason_for_rank: 'Lidera por experiencia directa en Python aunque debe validarse AWS.',
    model_used: 'gemini-3.6-flash',
    prompt_version: 'cv-analysis-v1',
    scoring_version: 'ranking-v1',
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
    ...overrides,
  };
}

describe('1. Google File API (>15-20MB) & Timeout Guard', () => {
  it('activates Google File API threshold for large audio buffers (>20 MB)', () => {
    expect(shouldUseGoogleFileApi(5 * 1024 * 1024)).toBe(false);
    expect(shouldUseGoogleFileApi(22 * 1024 * 1024)).toBe(true);
  });

  it('uploads via GoogleAIFileManager, polls PROCESSING -> ACTIVE, and cleans up remote file', async () => {
    let pollCalls = 0;
    const deleteSpy = vi.fn().mockResolvedValue(undefined);
    const mockFileManager = {
      uploadFile: vi.fn().mockResolvedValue({
        file: {
          name: 'files/audio-large-123',
          uri: 'https://generativelanguage.googleapis.com/v1beta/files/audio-large-123',
          mimeType: 'audio/mp3',
          state: FileState.PROCESSING,
        },
      }),
      getFile: vi.fn().mockImplementation(async () => {
        pollCalls++;
        return {
          name: 'files/audio-large-123',
          uri: 'https://generativelanguage.googleapis.com/v1beta/files/audio-large-123',
          mimeType: 'audio/mp3',
          state: pollCalls >= 2 ? FileState.ACTIVE : FileState.PROCESSING,
        };
      }),
      deleteFile: deleteSpy,
    };

    const uploaded = await uploadAudioViaGoogleFileApi({
      audioBuffer: Buffer.alloc(1024),
      mimeType: 'audio/mp3',
      filename: 'entrevista_1hora.mp3',
      apiKey: 'fake-key',
      pollIntervalMs: 5,
      fileManagerOverride: mockFileManager as any,
    });

    expect(uploaded.fileUri).toContain('files/audio-large-123');
    expect(pollCalls).toBe(2);

    await uploaded.cleanup();
    expect(deleteSpy).toHaveBeenCalledWith('files/audio-large-123');
  });

  it('aborts hung async operations cleanly via withTimeout before serverless hard-kill', async () => {
    await expect(
      withTimeout(
        () => new Promise((resolve) => setTimeout(() => resolve('ok'), 200)),
        25,
        'prueba de timeout'
      )
    ).rejects.toThrow(/Tiempo límite excedido/);
  });
});

describe('2. Interview Guide Generator based on CV Gaps', () => {
  it('generates targeted STAR questions for missing must-haves, partial matches, and short tenures', () => {
    const candidate = makeCandidate();
    const guide = buildDeterministicInterviewGuide(candidate, sampleJobProfile, sampleJob.title);

    expect(guide.questions.length).toBeGreaterThanOrEqual(4);
    const targets = guide.questions.map((q) => q.targetGap).join(' | ');
    expect(targets).toContain('AWS Glue & Redshift');
    expect(targets).toContain('Apache Spark');
    expect(guide.questions.some((q) => q.category === 'estabilidad_trayectoria')).toBe(true);

    const formatted = formatInterviewGuideAsText(
      candidate.candidate_profile.fullName,
      sampleJob.title,
      guide
    );
    expect(formatted).toContain('GUÍA DE ENTREVISTA ESTRUCTURADA — MARÍA JOSÉ GONZÁLEZ SOTO');
    expect(formatted).toContain('Qué observar (STAR):');
  });

  it('resolves criterion labels cleanly for side-by-side comparison and detail views', () => {
    const meta = resolveCriterionMeta('must_aws', sampleJobProfile);
    expect(meta.label).toBe('AWS Glue & Redshift');
    expect(meta.isMustHave).toBe(true);
  });
});

describe('3. Bidirectional CV <-> Audio Interview Linking & 360° Score', () => {
  it('matches Spanish compound/accented names and audio filenames accurately', () => {
    expect(normalizePersonName('Entrevista_María_José_González.m4a')).toBe('maria jose gonzalez');
    expect(
      computeNameSimilarity('María José González Soto', 'Maria Gonzalez')
    ).toBeGreaterThanOrEqual(0.9);
  });

  it('computes 360° score (60% CV + 40% Audio) and respects manual unlink sentinel', () => {
    expect(computeCombined360Score(80, 90)).toBe(84);

    const cand = makeCandidate({ score: 85 });
    const audio: AudioInterviewRecord = {
      id: 'aud-1',
      job_id: 'job-test-1',
      original_filename: 'entrevista_maria_gonzalez.mp3',
      blob_path: 'entrevista_maria_gonzalez.mp3',
      mime_type: 'audio/mpeg',
      file_size: 5_000_000,
      status: 'completed',
      candidate_name: 'Maria Gonzalez Soto',
      interview_score: 75,
      pauta_text: 'Pauta...',
      recomendacion: 'AVANZA a entrevista técnica',
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    };

    const { audioToCandidateMap, candidateToAudioMap } = buildBidirectionalAudioLinks({
      analyses: [cand],
      interviews: [audio],
    });

    expect(audioToCandidateMap.get('aud-1')?.id).toBe('cand-1');
    // 85 * 0.6 + 75 * 0.4 = 51 + 30 = 81
    expect(candidateToAudioMap.get('cand-1')?.combinedScore).toBe(81);

    // Manual unlink should suppress auto-linking
    const unlinkedAudio: AudioInterviewRecord = {
      ...audio,
      candidate_analysis_id: UNLINKED_SENTINEL,
      match_method: 'manual',
    };
    expect(findBestCandidateMatchForAudio(unlinkedAudio, [cand])).toBeNull();
  });
});

describe('4 & 5. Executive PDF One-Pager & Consolidated Multi-Page Report', () => {
  it('encodes Spanish diacritics into compliant WinAnsi octal PDF literals', () => {
    const encoded = encodeWinAnsiPdfString('Evaluación María Núñez — ¿Cumple?');
    expect(encoded.startsWith('(')).toBe(true);
    expect(encoded.endsWith(')')).toBe(true);
    // Pure 7-bit ASCII bytes inside PDF stream
    for (let i = 0; i < encoded.length; i++) {
      expect(encoded.charCodeAt(i)).toBeLessThan(128);
    }
  });

  it('generates valid PDF 1.4 binary One-Pager and Consolidated Executive PDF', () => {
    const c1 = makeCandidate({ id: 'c1', rank: 1, score: 88 });
    const c2 = makeCandidate({
      id: 'c2',
      rank: 2,
      score: 79,
      candidate_profile: {
        ...c1.candidate_profile,
        fullName: 'Carlos Andrés Pérez Muñoz',
      },
    });

    const singlePdf = generateCandidateOnePagerPdf({
      job: sampleJob,
      candidate: c1,
      linkedAudio: {
        id: 'aud-1',
        original_filename: 'maria.mp3',
        status: 'completed',
        interview_score: 85,
        recomendacion: 'AVANZA a Test Thomas PPA',
        resumen_ejecutivo: 'Excelente claridad comunicacional y ejemplos STAR.',
        matchMethod: 'auto',
        combinedScore: 86.8,
      },
    });

    const singleStr = singlePdf.toString('latin1');
    expect(singleStr.startsWith('%PDF-1.4')).toBe(true);
    expect(singleStr).toContain('/Count 1');
    expect(singleStr).toContain('xref');
    expect(singleStr.trim().endsWith('%%EOF')).toBe(true);

    const consolidatedPdf = generateTopCandidatesExecutivePdf({
      job: sampleJob,
      items: [{ candidate: c1 }, { candidate: c2 }],
    });
    const multiStr = consolidatedPdf.toString('latin1');
    expect(multiStr.startsWith('%PDF-1.4')).toBe(true);
    // 1 Cover page + 2 Candidate One-Pagers = 3 pages
    expect(multiStr).toContain('/Count 3');
  });
});

describe('6. Gemini Context Caching for Mass CV Runs', () => {
  beforeEach(() => {
    clearContextCacheRegistry();
  });

  it('creates context cache once and reuses across batch calls', async () => {
    const createSpy = vi.fn().mockResolvedValue({
      name: 'cachedContents/job-batch-xyz',
      model: 'models/gemini-3.6-flash',
    });
    const mockManager = {
      create: createSpy,
      delete: vi.fn().mockResolvedValue(undefined),
    };

    const first = await getOrCreateJobContextCache({
      jobId: 'job-500',
      jobProfile: sampleJobProfile,
      modelName: 'gemini-3.6-flash',
      cacheManagerOverride: mockManager,
    });
    const second = await getOrCreateJobContextCache({
      jobId: 'job-500',
      jobProfile: sampleJobProfile,
      modelName: 'gemini-3.6-flash',
      cacheManagerOverride: mockManager,
    });

    expect(first?.cachedContent.name).toBe('cachedContents/job-batch-xyz');
    expect(second?.cachedContent.name).toBe('cachedContents/job-batch-xyz');
    expect(createSpy).toHaveBeenCalledTimes(1);

    const stats = getContextCacheStats();
    expect(stats[0].hits).toBe(2);
  });

  it('memoizes unsupported fallback when prompt is below Gemini minimum token threshold', async () => {
    const failingCreate = vi
      .fn()
      .mockRejectedValue(new Error('400 CachedContent has too few tokens (minimum 4096)'));
    const mockManager = {
      create: failingCreate,
      delete: vi.fn().mockResolvedValue(undefined),
    };

    const first = await getOrCreateJobContextCache({
      jobId: 'job-small',
      jobProfile: sampleJobProfile,
      modelName: 'gemini-3.6-flash',
      cacheManagerOverride: mockManager,
    });
    const second = await getOrCreateJobContextCache({
      jobId: 'job-small',
      jobProfile: sampleJobProfile,
      modelName: 'gemini-3.6-flash',
      cacheManagerOverride: mockManager,
    });

    expect(first).toBeNull();
    expect(second).toBeNull();
    // Should NOT keep hammering create() on subsequent CVs
    expect(failingCreate).toHaveBeenCalledTimes(1);
  });
});
