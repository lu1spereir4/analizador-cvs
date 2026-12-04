import { describe, it, expect, vi, afterEach } from 'vitest';
import { createHmac } from 'node:crypto';
import {
  normalizeCandidateAnalysisResponse,
  retryWithBackoff,
} from '../lib/ai/helpers';
import { CandidateAnalysisResponseSchema } from '../lib/ai/schemas';
import { computeCandidateScore } from '../lib/analysis/scoring';
import {
  analyzeCareerStability,
  calculateNonOverlappingYears,
  parseFlexibleDate,
} from '../lib/analysis/experience';
import { sortAndRankCandidates } from '../lib/analysis/ranking';
import { DEFAULT_SCORING_CONFIG } from '../lib/analysis/scoringConfig';
import { normalizeCandidateFilename } from '../lib/export/filename';
import { verifySessionToken } from '../lib/auth/token';
import { escapeCsvField } from '../lib/export/csv';
import { analyzeAudioInterview } from '../lib/ai/audioPauta';
import { findBestCandidateMatchForAudio } from '../lib/analysis/audioMatching';
import { StructuredJobProfile, CandidateAnalysisRecord } from '../lib/db/types';

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe('CV Processing Reliability & Real-World Failure Regressions', () => {
  it('normalizes nullable education, nullable experience dates, string projects, and null project descriptions without Zod errors', () => {
    const rawFromLlm = {
      candidate: {
        fullName: 'Edgardo Gacitúa',
        firstName: 'Edgardo',
        lastName: 'Gacitúa',
        email: null,
        phone: null,
        location: 'Concepción',
        currentRole: 'Prevencionista de Riesgos',
        estimatedSeniority: 'Senior',
        totalExperienceYears: '8.5',
        relevantExperienceYears: '7',
        education: [
          { institution: null, degree: 'Ingeniería en Prevención de Riesgos', field: null, startYear: '2014', endYear: null },
          'Diplomado en Seguridad Industrial',
        ],
        experience: [
          {
            company: 'Constructora Sur',
            role: 'Prevencionista',
            startDate: null,
            endDate: null,
            isCurrent: null,
            description: null,
            technologies: null,
          },
          {
            company: 'Planta Industrial',
            role: 'Asesor SSO',
            startDate: '2021-03',
            endDate: 'A la fecha',
            technologies: 'SAP, Excel',
          },
        ],
        technicalSkills: ['SAP', { name: 'Excel Avanzado' }, null],
        certifications: ['Registro SEREMI', null],
        languages: ['Español nativo', { language: 'Inglés', level: null }],
        projects: [
          'Implementación ISO 45001 en planta industrial',
          { name: 'Plan de Emergencia', description: null },
        ],
      },
      evaluation: {
        criteria: [
          {
            criterionId: 'must_normativa_sso',
            status: 'verified_match',
            confidence: 95,
            evidence: ['DS 594 y Ley 16.744', null],
            notes: null,
          },
        ],
        strengths: ['Experiencia en plantas industriales', null],
        gaps: [],
        notEvidenced: [],
      },
      document: {
        extractionConfidence: 92,
        needsManualReview: false,
        notes: null,
      },
    };

    const normalized = normalizeCandidateAnalysisResponse(rawFromLlm);
    const parsed = CandidateAnalysisResponseSchema.parse(normalized);

    expect(parsed.candidate.education).toHaveLength(2);
    expect(parsed.candidate.education[0].institution).toBe('');
    expect(parsed.candidate.education[0].startYear).toBe(2014);
    expect(parsed.candidate.experience[0].startDate).toBeUndefined();
    expect(parsed.candidate.experience[0].endDate).toBeUndefined();
    expect(parsed.candidate.experience[1].isCurrent).toBe(true);
    expect(parsed.candidate.experience[1].technologies).toEqual(['SAP', 'Excel']);
    expect(parsed.candidate.projects).toEqual([
      { name: 'Implementación ISO 45001 en planta industrial', description: '' },
      { name: 'Plan de Emergencia', description: '' },
    ]);
    expect(parsed.candidate.languages).toEqual([
      { language: 'Español nativo', level: '' },
      { language: 'Inglés', level: '' },
    ]);
    expect(parsed.evaluation.criteria[0].status).toBe('VERIFIED_MATCH');
    expect(parsed.evaluation.criteria[0].confidence).toBe(0.95);
    expect(parsed.document.extractionConfidence).toBe(0.92);
  });

  it('retries transient OpenRouter 520 / 502 / 504 / timeout errors and does not retry 401 auth errors', async () => {
    const fn520 = vi
      .fn()
      .mockRejectedValueOnce(new Error('[OpenRouter Error 520]: {"error":{"message":"Provider returned error","code":520}}'))
      .mockRejectedValueOnce(new Error('[OpenRouter Error 502]: Bad Gateway'))
      .mockResolvedValueOnce('ok-after-520');

    const res = await retryWithBackoff(fn520, 4, 5);
    expect(res).toBe('ok-after-520');
    expect(fn520).toHaveBeenCalledTimes(3);

    const fn401 = vi.fn().mockRejectedValue(new Error('[OpenRouter Error 401]: Unauthorized'));
    await expect(retryWithBackoff(fn401, 3, 5)).rejects.toThrow('401');
    expect(fn401).toHaveBeenCalledTimes(1);
  });

  it('redistributes unused niceToHave weight when job has no nice-to-have criteria', () => {
    const prevencionistaProfile: StructuredJobProfile = {
      jobTitle: 'Prevencionista de Riesgos',
      mustHave: [
        { id: 'must_sso', label: 'SSO', description: 'Normativa SSO', category: 'must_have' },
      ],
      niceToHave: [],
      experienceRequirements: { minYears: 1, description: '1 año en planta' },
      educationRequirements: ['Ingeniería en Prevención de Riesgos'],
      languageRequirements: [],
      responsibilities: ['Supervisar seguridad'],
      contextualRequirements: [],
    };

    const result = computeCandidateScore({
      candidateProfile: {
        fullName: 'Cristian Palma',
        firstName: 'Cristian',
        lastName: 'Palma',
        email: null,
        phone: null,
        location: null,
        currentRole: 'Prevencionista de Riesgos',
        estimatedSeniority: 'Senior',
        totalExperienceYears: 5,
        relevantExperienceYears: 5,
        education: [{ institution: 'U', degree: 'Ing Prevención' }],
        experience: [
          {
            company: 'Planta Industrial',
            role: 'Prevencionista',
            startDate: '2020-01',
            endDate: '2025-01',
            description: 'Gestión integral de prevención de riesgos y seguridad ocupacional',
            technologies: ['SAP', 'Excel'],
          },
        ],
        technicalSkills: ['SAP', 'Excel', 'SSO'],
        certifications: ['Registro SEREMI'],
        languages: [],
        projects: [],
      },
      evaluation: {
        criteria: [
          { criterionId: 'must_sso', status: 'VERIFIED_MATCH', confidence: 1, evidence: ['DS 594'], notes: '' },
        ],
        strengths: ['SSO'],
        gaps: [],
        notEvidenced: [],
      },
      jobProfile: prevencionistaProfile,
      scoringConfig: DEFAULT_SCORING_CONFIG,
    });

    // Without redistribution, score was capped at 85; with redistribution a perfect match reaches 100
    expect(result.totalScore).toBe(100);
  });

  it('caps AI relevantExperienceYears by verified non-overlapping career intervals', () => {
    const jobProfile: StructuredJobProfile = {
      jobTitle: 'Ejecutivo Comercial',
      mustHave: [],
      niceToHave: [],
      experienceRequirements: { minYears: 5, description: '' },
      educationRequirements: [],
      languageRequirements: [],
      responsibilities: [],
      contextualRequirements: [],
    };

    const experience = [
      { company: 'A', role: 'Ejecutivo', startDate: '2020-01', endDate: '2021-12' },
      { company: 'B', role: 'Ejecutivo', startDate: '2020-01', endDate: '2021-12' },
    ];
    expect(calculateNonOverlappingYears(experience)).toBe(2);

    const score = computeCandidateScore({
      candidateProfile: {
        fullName: 'Persona Test',
        firstName: 'Persona',
        lastName: 'Test',
        email: null,
        phone: null,
        location: null,
        currentRole: 'Ejecutivo',
        estimatedSeniority: null,
        totalExperienceYears: 10,
        relevantExperienceYears: 10,
        education: [],
        experience,
        technicalSkills: [],
        certifications: [],
        languages: [],
        projects: [],
      },
      evaluation: { criteria: [], strengths: [], gaps: [], notEvidenced: [] },
      jobProfile,
      scoringConfig: DEFAULT_SCORING_CONFIG,
    });

    expect(score.relevantExperienceYears).toBe(2);
  });

  it('evaluates career stability fairly across promotions, internships, and brand-new current roles', () => {
    expect(parseFlexibleDate('A la fecha', true)?.getFullYear()).toBe(new Date().getFullYear());

    // Internal promotion at same company + internship should NOT be flagged as Saltos Frecuentes
    const promoted = analyzeCareerStability([
      { company: 'Coca-Cola Embonor S.A.', role: 'Coordinador de Ventas', startDate: '2025-05', endDate: '2026-10' },
      { company: 'Coca-Cola Embonor S.A.', role: 'Desarrollador B2B', startDate: '2024-07', endDate: '2025-05' },
      { company: 'Banco Santander', role: 'Práctica Profesional', startDate: '2022-01', endDate: '2022-02' },
    ]);
    expect(promoted.shortTenureCount).toBe(0);
    expect(promoted.level).toBe('Alta Estabilidad');
    expect(promoted.score).toBeGreaterThanOrEqual(75);

    // 1 short first job + 2.3y stable job + brand-new current role should NOT be Saltos Frecuentes
    const normalCareer = analyzeCareerStability([
      { company: 'PHN Industrial', role: 'Prevencionista', startDate: '2026-08', endDate: 'Presente', isCurrent: true },
      { company: 'Correas y Servicios', role: 'Prevencionista', startDate: '2023-11', endDate: '2026-01' },
      { company: 'RM Mantenciones', role: 'Prevencionista', startDate: '2022-11', endDate: '2023-05' },
    ]);
    expect(normalCareer.shortTenureCount).toBe(1);
    expect(normalCareer.score).toBeGreaterThanOrEqual(45);
  });

  it('respects ignoreManagersForAnalystRoles=false in both scoring and ranking without mutating evaluation.gaps', () => {
    const analystJob: StructuredJobProfile = {
      jobTitle: 'Analista de Datos',
      mustHave: [],
      niceToHave: [],
      experienceRequirements: { minYears: 2, description: '' },
      educationRequirements: [],
      languageRequirements: [],
      responsibilities: [],
      contextualRequirements: [],
    };
    const evalObj = { criteria: [], strengths: ['SQL'], gaps: [] as string[], notEvidenced: [] };
    const managerProfile = {
      fullName: 'Laura Gerente',
      firstName: 'Laura',
      lastName: 'Gerente',
      email: null,
      phone: null,
      location: null,
      currentRole: 'Gerente de Datos',
      estimatedSeniority: 'Senior',
      totalExperienceYears: 6,
      relevantExperienceYears: 6,
      education: [],
      experience: [],
      technicalSkills: [],
      certifications: [],
      languages: [],
      projects: [],
    };

    // Even when discarded, evaluation.gaps should not be mutated in-place
    computeCandidateScore({
      candidateProfile: managerProfile,
      evaluation: evalObj,
      jobProfile: analystJob,
      scoringConfig: DEFAULT_SCORING_CONFIG,
    });
    expect(evalObj.gaps).toEqual([]);

    // When managers are explicitly allowed, ranking keeps higher-scoring manager #1
    const allowManagersConfig = { ...DEFAULT_SCORING_CONFIG, ignoreManagersForAnalystRoles: false };
    const managerRecord = {
      id: 'mgr',
      document_id: 'd1',
      score: 95,
      must_have_coverage: 100,
      relevant_experience: 6,
      candidate_profile: managerProfile,
      criterion_evaluation: evalObj,
    } as unknown as CandidateAnalysisRecord;
    const analystRecord = {
      id: 'anl',
      document_id: 'd2',
      score: 40,
      must_have_coverage: 50,
      relevant_experience: 1,
      candidate_profile: { ...managerProfile, fullName: 'Pedro Analista', currentRole: 'Analista' },
      criterion_evaluation: evalObj,
    } as unknown as CandidateAnalysisRecord;

    const ranked = sortAndRankCandidates([analystRecord, managerRecord], analystJob, 10, allowManagersConfig);
    expect(ranked[0].candidate.id).toBe('mgr');
    expect(ranked[0].reasonForRank).not.toContain('no seleccionado');
  });

  it('renames 5-word Spanish names and compound surnames accurately', () => {
    const seen = new Set<string>();
    const r1 = normalizeCandidateFilename(
      'César Julio César Guzmán Guerrero',
      'CV CESAR GUZMAN.pdf',
      1,
      seen
    );
    expect(r1.filename).toBe('CesarGuzmanCV.pdf');

    const r2 = normalizeCandidateFilename(
      'César Julio César Guzmán Guerrero',
      'CV.pdf',
      2,
      new Set<string>(),
      'César Julio',
      'Guzmán Guerrero'
    );
    expect(r2.filename).toBe('CesarGuzmanCV.pdf');

    const r3 = normalizeCandidateFilename(
      'Matías San Martín Soto',
      'cv.pdf',
      3,
      new Set<string>(),
      'Matías',
      'San Martín Soto'
    );
    expect(r3.filename).toBe('MatiasSanMartinCV.pdf');
  });

  it('hardens session token verification, CSV formula neutralization, audio JSON parsing, and homonym matching', async () => {
    // 1. Session token must require authenticated === true and valid expiresAt
    vi.stubEnv('SESSION_SECRET', '');
    const forgedPayload = Buffer.from(JSON.stringify({ authenticated: false })).toString('base64url');
    const forgedSig = createHmac('sha256', 'analizador-cvs-secret-key-32-chars-long')
      .update(Buffer.from(forgedPayload, 'base64url'))
      .digest('base64url');
    expect(await verifySessionToken(`${forgedPayload}.${forgedSig}`)).toBe(false);

    // 2. CSV formula injection neutralized while keeping pure numbers intact
    expect(escapeCsvField('=1+1')).toBe(`"'=1+1"`);
    expect(escapeCsvField('+CMD|test')).toBe(`"'+CMD|test"`);
    expect(escapeCsvField('85.5')).toBe('"85.5"');

    // 3. Malformed audio AI response must throw instead of fabricating 75 / AVANZA
    vi.stubEnv('OPENROUTER_API_KEY', 'test-key');
    vi.stubEnv('GEMINI_API_KEY', '');
    vi.stubEnv('GEMINI_MAX_RETRIES', '2');
    vi.stubEnv('GEMINI_RETRY_BASE_MS', '5');
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({ choices: [{ message: { content: 'invalid non-JSON response' } }] }),
      })
    );
    await expect(
      analyzeAudioInterview({
        audioBuffer: Buffer.from('fake-audio'),
        mimeType: 'audio/mpeg',
        filename: 'test.mp3',
      })
    ).rejects.toThrow(/inválida|malformada|JSON/i);

    // 4. Ambiguous homonyms in audio matching must abstain instead of arbitrarily picking by array order
    const mk = (id: string) =>
      ({
        id,
        document_id: id,
        candidate_profile: { fullName: 'Juan Perez', firstName: 'Juan', lastName: 'Perez' },
      }) as unknown as CandidateAnalysisRecord;
    const audio: any = { candidate_name: 'Juan Perez', original_filename: 'entrevista.mp3' };
    expect(findBestCandidateMatchForAudio(audio, [mk('a'), mk('b')])).toBeNull();
  });
});
