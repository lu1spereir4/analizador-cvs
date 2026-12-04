import { describe, it, expect } from 'vitest';
import { isAnalystJob, isManagerialCandidate } from '../lib/analysis/roles';
import { computeCandidateScore } from '../lib/analysis/scoring';
import { sortAndRankCandidates } from '../lib/analysis/ranking';
import { DEFAULT_SCORING_CONFIG } from '../lib/analysis/scoringConfig';
import { StructuredJobProfile, CandidateAnalysisRecord } from '../lib/db/types';
import { generateRankingCsv } from '../lib/export/csv';

describe('Analyst Roles & Managerial Profile Filter', () => {
  const analystJob: StructuredJobProfile = {
    jobTitle: 'Analista de Datos Senior',
    mustHave: [
      { id: 'must_sql', label: 'SQL', description: 'SQL avanzado', category: 'must_have' },
    ],
    niceToHave: [],
    experienceRequirements: { minYears: 3, description: '3 años en análisis' },
    educationRequirements: ['Ingeniería'],
    languageRequirements: [],
    responsibilities: ['Crear dashboards y modelos'],
    contextualRequirements: [],
  };

  const nonAnalystJob: StructuredJobProfile = {
    jobTitle: 'Jefe de Operaciones y Planta',
    mustHave: [
      { id: 'must_liderazgo', label: 'Liderazgo', description: 'Gestión de equipos', category: 'must_have' },
    ],
    niceToHave: [],
    experienceRequirements: { minYears: 5, description: '5 años en operaciones' },
    educationRequirements: ['Ingeniería'],
    languageRequirements: [],
    responsibilities: ['Supervisar planta'],
    contextualRequirements: [],
  };

  it('correctly identifies analyst roles vs management positions', () => {
    expect(isAnalystJob('Analista de Datos')).toBe(true);
    expect(isAnalystJob('Junior Data Analyst')).toBe(true);
    expect(isAnalystJob('Analista Financiero Senior')).toBe(true);
    expect(isAnalystJob('Analista QA')).toBe(true);
    expect(isAnalystJob('Business Analytics Specialist')).toBe(true);

    // Management positions must NOT be treated as analyst jobs even if they mention analytics/analysts
    expect(isAnalystJob('Jefe de Analistas')).toBe(false);
    expect(isAnalystJob('Gerente de Analytics')).toBe(false);
    expect(isAnalystJob('Subgerente de Inteligencia de Negocios')).toBe(false);
    expect(isAnalystJob('Vendedor de Terreno')).toBe(false);
    expect(isAnalystJob('Director de Tecnología')).toBe(false);
  });

  it('correctly identifies managerial/boss profiles ("jefes")', () => {
    expect(isManagerialCandidate({ currentRole: 'Jefe de Operaciones' }).isManager).toBe(true);
    expect(isManagerialCandidate({ currentRole: 'Gerente General' }).isManager).toBe(true);
    expect(isManagerialCandidate({ currentRole: 'Subgerente de Finanzas' }).isManager).toBe(true);
    expect(isManagerialCandidate({ currentRole: 'Supervisor de Turno' }).isManager).toBe(true);
    expect(isManagerialCandidate({ currentRole: 'Head of Sales' }).isManager).toBe(true);
    expect(isManagerialCandidate({ currentRole: 'Líder de Área' }).isManager).toBe(true);

    // Recent experience as a boss
    expect(
      isManagerialCandidate({
        currentRole: 'Consultor Independiente',
        experience: [{ role: 'Jefa de Selección y RRHH', isCurrent: false }],
      }).isManager
    ).toBe(true);

    // Hands-on analysts should NOT be identified as managers
    expect(isManagerialCandidate({ currentRole: 'Analista de Datos' }).isManager).toBe(false);
    expect(isManagerialCandidate({ currentRole: 'Senior Data Analyst' }).isManager).toBe(false);
    expect(isManagerialCandidate({ currentRole: 'Desarrollador Full Stack' }).isManager).toBe(false);
    expect(isManagerialCandidate({ currentRole: 'Ingeniero de Software' }).isManager).toBe(false);
  });

  it('discards and penalizes a "Jefe" applying to an Analyst job', () => {
    const bossScore = computeCandidateScore({
      candidateProfile: {
        fullName: 'Carlos Gerente',
        firstName: 'Carlos',
        lastName: 'Gerente',
        email: 'carlos@example.com',
        phone: null,
        location: null,
        currentRole: 'Jefe de Administración y Finanzas',
        estimatedSeniority: 'Senior',
        totalExperienceYears: 8,
        relevantExperienceYears: 8,
        education: [{ institution: 'U Chile', degree: 'Ingeniero Comercial' }],
        experience: [
          { company: 'Corp SA', role: 'Jefe de Administración', technologies: ['SQL'], description: 'Liderar equipo' },
        ],
        technicalSkills: ['SQL', 'Excel'],
        certifications: [],
        languages: [],
        projects: [],
      },
      evaluation: {
        criteria: [
          { criterionId: 'must_sql', status: 'VERIFIED_MATCH', confidence: 1.0, evidence: ['Usa SQL'], notes: '' },
        ],
        strengths: ['SQL'],
        gaps: [],
        notEvidenced: [],
      },
      jobProfile: analystJob,
      scoringConfig: DEFAULT_SCORING_CONFIG,
    });

    expect(bossScore.totalScore).toBe(0);
    expect(bossScore.isManagerialMisfit).toBe(true);
    expect(bossScore.managerialRole).toContain('Jefe');
  });

  it('does NOT penalize a "Jefe" if the vacancy itself is NOT an analyst job', () => {
    const bossScore = computeCandidateScore({
      candidateProfile: {
        fullName: 'Carlos Gerente',
        firstName: 'Carlos',
        lastName: 'Gerente',
        email: 'carlos@example.com',
        phone: null,
        location: null,
        currentRole: 'Jefe de Operaciones',
        estimatedSeniority: 'Senior',
        totalExperienceYears: 8,
        relevantExperienceYears: 8,
        education: [{ institution: 'U Chile', degree: 'Ingeniero' }],
        experience: [
          { company: 'Corp SA', role: 'Jefe de Operaciones', technologies: [], description: 'Gestión de equipos' },
        ],
        technicalSkills: ['Liderazgo'],
        certifications: [],
        languages: [],
        projects: [],
      },
      evaluation: {
        criteria: [
          { criterionId: 'must_liderazgo', status: 'VERIFIED_MATCH', confidence: 1.0, evidence: ['Lidera equipos'], notes: '' },
        ],
        strengths: ['Liderazgo'],
        gaps: [],
        notEvidenced: [],
      },
      jobProfile: nonAnalystJob,
      scoringConfig: DEFAULT_SCORING_CONFIG,
    });

    expect(bossScore.totalScore).toBeGreaterThan(0);
    expect(bossScore.isManagerialMisfit).toBeUndefined();
  });

  it('ranks real analysts above discarded bosses and explains the rejection reason', () => {
    const analystCandidate = {
      id: 'cand-analyst',
      document_id: 'doc-1',
      job_id: 'job-1',
      score: 85.0,
      must_have_coverage: 100.0,
      relevant_experience: 4.0,
      candidate_profile: { fullName: 'Ana Analista', currentRole: 'Analista de Datos' },
      criterion_evaluation: { criteria: [], strengths: ['SQL'], gaps: [], notEvidenced: [] },
    } as unknown as CandidateAnalysisRecord;

    const bossCandidate = {
      id: 'cand-boss',
      document_id: 'doc-2',
      job_id: 'job-1',
      score: 0.0,
      must_have_coverage: 0.0,
      relevant_experience: 0.0,
      candidate_profile: { fullName: 'Pedro Boss', currentRole: 'Gerente de Operaciones' },
      criterion_evaluation: {
        criteria: [],
        strengths: [],
        gaps: ['Descartado: Rol de jefatura/gerencia ("Gerente de Operaciones"), incompatible con vacante de analista operativo.'],
        notEvidenced: [],
      },
    } as unknown as CandidateAnalysisRecord;

    const ranked = sortAndRankCandidates([bossCandidate, analystCandidate], analystJob);
    expect(ranked[0].candidate.id).toBe('cand-analyst');
    expect(ranked[0].rank).toBe(1);

    expect(ranked[1].candidate.id).toBe('cand-boss');
    expect(ranked[1].rank).toBe(2);
    expect(ranked[1].reasonForRank).toContain('jefatura');
  });

  it('exports CSV with Spanish headers', () => {
    const csv = generateRankingCsv([
      {
        analysis: {
          id: '1',
          rank: 1,
          score: 95.0,
          must_have_coverage: 100.0,
          relevant_experience: 4.0,
          candidate_profile: { fullName: 'Juan Perez' },
          criterion_evaluation: { strengths: ['Python'], gaps: [], notEvidenced: [] },
          reason_for_rank: 'Lidera ranking',
        } as unknown as CandidateAnalysisRecord,
      },
    ]);

    const firstLine = csv.split('\n')[0];
    expect(firstLine).toContain('Ranking');
    expect(firstLine).toContain('Nombre');
    expect(firstLine).toContain('Puntaje');
    expect(firstLine).toContain('Cobertura Requisitos Obligatorios (%)');
    expect(firstLine).toContain('Años Experiencia Relevante');
    expect(firstLine).toContain('Fortalezas');
    expect(firstLine).toContain('Brechas');
    expect(firstLine).toContain('No Evidenciado');
    expect(firstLine).toContain('Razón de Ranking');
    expect(firstLine).toContain('Archivo Original');
    expect(firstLine).toContain('Archivo Normalizado');

    // Must NOT contain old English headers
    expect(firstLine).not.toContain('MustHaveCoverage');
    expect(firstLine).not.toContain('RelevantExperienceYears');
    expect(firstLine).not.toContain('OriginalFilename');
  });
});
