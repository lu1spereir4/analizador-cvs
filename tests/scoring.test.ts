import { describe, it, expect } from 'vitest';
import { computeCandidateScore } from '../lib/analysis/scoring';
import { sortAndRankCandidates } from '../lib/analysis/ranking';
import { DEFAULT_SCORING_CONFIG } from '../lib/analysis/scoringConfig';
import { StructuredJobProfile, CandidateAnalysisRecord } from '../lib/db/types';

const sampleJobProfile: StructuredJobProfile = {
  jobTitle: 'Data Engineer Senior',
  mustHave: [
    { id: 'must_python', label: 'Python', description: 'Python avanzado', category: 'must_have' },
    { id: 'must_sql', label: 'SQL', description: 'SQL avanzado', category: 'must_have' },
  ],
  niceToHave: [
    { id: 'nice_spark', label: 'Spark', description: 'Apache Spark', category: 'nice_to_have' },
  ],
  experienceRequirements: { minYears: 4, description: '4 años mínimos' },
  educationRequirements: ['Ingeniería Informática'],
  languageRequirements: [{ language: 'Inglés', minLevel: 'B2' }],
  responsibilities: ['Diseño de pipelines ETL'],
  contextualRequirements: [],
};

describe('Scoring Engine', () => {
  it('calculates full score when all criteria are VERIFIED_MATCH', () => {
    const scoreResult = computeCandidateScore({
      candidateProfile: {
        fullName: 'Juan Perez',
        firstName: 'Juan',
        lastName: 'Perez',
        email: 'juan@example.com',
        phone: null,
        location: null,
        currentRole: 'Senior Data Engineer',
        estimatedSeniority: 'Senior',
        totalExperienceYears: 5,
        relevantExperienceYears: 5,
        education: [{ institution: 'U Chile', degree: 'Ingeniero' }],
        experience: [{ company: 'Corp', role: 'Data Engineer', technologies: ['Python', 'SQL'], description: 'Desarrollo de pipelines masivos' }],
        technicalSkills: ['Python', 'SQL', 'AWS'],
        certifications: ['AWS Solution Architect'],
        languages: [{ language: 'Inglés', level: 'B2' }],
        projects: [{ name: 'ETL Pipeline', description: 'Pipelines batch' }],
      },
      evaluation: {
        criteria: [
          { criterionId: 'must_python', status: 'VERIFIED_MATCH', confidence: 1.0, evidence: ['5 años Python'], notes: '' },
          { criterionId: 'must_sql', status: 'VERIFIED_MATCH', confidence: 1.0, evidence: ['5 años SQL'], notes: '' },
          { criterionId: 'nice_spark', status: 'VERIFIED_MATCH', confidence: 1.0, evidence: ['Spark PySpark'], notes: '' },
        ],
        strengths: ['Python', 'SQL', 'Spark'],
        gaps: [],
        notEvidenced: [],
      },
      jobProfile: sampleJobProfile,
      scoringConfig: DEFAULT_SCORING_CONFIG,
    });

    expect(scoreResult.totalScore).toBe(100);
    expect(scoreResult.mustHaveCoverage).toBe(100);
    expect(scoreResult.verifiedMustHavesCount).toBe(2);
  });

  it('correctly applies PARTIAL_MATCH and NOT_EVIDENCED multipliers', () => {
    const scoreResult = computeCandidateScore({
      candidateProfile: {
        fullName: 'Maria Lopez',
        firstName: 'Maria',
        lastName: 'Lopez',
        email: null,
        phone: null,
        location: null,
        currentRole: null,
        estimatedSeniority: null,
        totalExperienceYears: 2,
        relevantExperienceYears: 2,
        education: [],
        experience: [],
        technicalSkills: [],
        certifications: [],
        languages: [],
        projects: [],
      },
      evaluation: {
        criteria: [
          { criterionId: 'must_python', status: 'PARTIAL_MATCH', confidence: 0.6, evidence: ['Python básico'], notes: '' },
          { criterionId: 'must_sql', status: 'NOT_EVIDENCED', confidence: 0.0, evidence: [], notes: '' },
          { criterionId: 'nice_spark', status: 'NOT_EVIDENCED', confidence: 0.0, evidence: [], notes: '' },
        ],
        strengths: [],
        gaps: ['SQL'],
        notEvidenced: ['SQL', 'Spark'],
      },
      jobProfile: sampleJobProfile,
      scoringConfig: DEFAULT_SCORING_CONFIG,
    });

    // must-have coverage: (0.6 + 0) / 2 = 0.3 * 40 = 12.0
    // experience: 2 / 4 = 0.5 * 20 = 10
    // career stability (fallback 2 years): 70 score * 10% weight = 7.0
    // total = 12 + 10 + 7 = 29.0
    expect(scoreResult.mustHaveCoverage).toBe(30); // 30% coverage
    expect(scoreResult.scoreBreakdown.mustHaveScore).toBe(12);
    expect(scoreResult.scoreBreakdown.experienceScore).toBe(10);
    expect(scoreResult.scoreBreakdown.stabilityScore).toBe(7);
    expect(scoreResult.totalScore).toBe(29);
  });

  it('penalizes job hopping (saltos frecuentes) and rewards stable career tenure', () => {
    // Stable candidate: 4 years in one company
    const stableScore = computeCandidateScore({
      candidateProfile: {
        fullName: 'Estable Lopez',
        firstName: 'Estable',
        lastName: 'Lopez',
        email: null,
        phone: null,
        location: null,
        currentRole: 'Senior Data Engineer',
        estimatedSeniority: 'Senior',
        totalExperienceYears: 4,
        relevantExperienceYears: 4,
        education: [{ institution: 'U Chile', degree: 'Ingeniero' }],
        experience: [
          {
            company: 'Tech Corp',
            role: 'Data Engineer',
            startDate: '2020-01-01',
            endDate: '2024-01-01',
            isCurrent: false,
            description: '4 años continuos en la misma empresa',
          },
        ],
        technicalSkills: ['Python', 'SQL'],
        certifications: [],
        languages: [],
        projects: [],
      },
      evaluation: {
        criteria: [
          { criterionId: 'must_python', status: 'VERIFIED_MATCH', confidence: 1.0, evidence: ['Python'], notes: '' },
          { criterionId: 'must_sql', status: 'VERIFIED_MATCH', confidence: 1.0, evidence: ['SQL'], notes: '' },
        ],
        strengths: [],
        gaps: [],
        notEvidenced: [],
      },
      jobProfile: sampleJobProfile,
      scoringConfig: DEFAULT_SCORING_CONFIG,
    });

    // Job hopper candidate: 4 jobs in 2 years, all short stints (< 1 year)
    const hopperScore = computeCandidateScore({
      candidateProfile: {
        fullName: 'Saltos Gomez',
        firstName: 'Saltos',
        lastName: 'Gomez',
        email: null,
        phone: null,
        location: null,
        currentRole: 'Data Engineer',
        estimatedSeniority: 'Senior',
        totalExperienceYears: 2,
        relevantExperienceYears: 4,
        education: [{ institution: 'U Chile', degree: 'Ingeniero' }],
        experience: [
          { company: 'Empresa A', role: 'Dev', startDate: '2022-01-01', endDate: '2022-06-01', isCurrent: false },
          { company: 'Empresa B', role: 'Dev', startDate: '2022-07-01', endDate: '2022-12-01', isCurrent: false },
          { company: 'Empresa C', role: 'Dev', startDate: '2023-01-01', endDate: '2023-06-01', isCurrent: false },
          { company: 'Empresa D', role: 'Dev', startDate: '2023-07-01', endDate: '2023-11-01', isCurrent: false },
        ],
        technicalSkills: ['Python', 'SQL'],
        certifications: [],
        languages: [],
        projects: [],
      },
      evaluation: {
        criteria: [
          { criterionId: 'must_python', status: 'VERIFIED_MATCH', confidence: 1.0, evidence: ['Python'], notes: '' },
          { criterionId: 'must_sql', status: 'VERIFIED_MATCH', confidence: 1.0, evidence: ['SQL'], notes: '' },
        ],
        strengths: [],
        gaps: [],
        notEvidenced: [],
      },
      jobProfile: sampleJobProfile,
      scoringConfig: DEFAULT_SCORING_CONFIG,
    });

    expect(stableScore.stabilityLevel).toBe('Alta Estabilidad');
    expect(stableScore.stabilityScore).toBeGreaterThanOrEqual(90);

    expect(hopperScore.stabilityLevel).toBe('Saltos Frecuentes');
    expect(hopperScore.stabilityScore).toBeLessThanOrEqual(40);

    // Stable candidate total score should exceed job hopper due to stability penalty
    expect(stableScore.totalScore).toBeGreaterThan(hopperScore.totalScore);
  });

  it('resolves ties using tie-breakers (must-have coverage, then experience)', () => {
    const candidateA = {
      id: 'cand-1',
      document_id: 'doc-1',
      job_id: 'job-1',
      score: 85.0,
      must_have_coverage: 100.0,
      relevant_experience: 4.0,
      candidate_profile: { fullName: 'Candidate A' },
      criterion_evaluation: { criteria: [], strengths: [], gaps: [], notEvidenced: [] },
    } as unknown as CandidateAnalysisRecord;

    const candidateB = {
      id: 'cand-2',
      document_id: 'doc-2',
      job_id: 'job-1',
      score: 85.0,
      must_have_coverage: 90.0, // lower must-have coverage
      relevant_experience: 5.0,
      candidate_profile: { fullName: 'Candidate B' },
      criterion_evaluation: { criteria: [], strengths: [], gaps: [], notEvidenced: [] },
    } as unknown as CandidateAnalysisRecord;

    const ranked = sortAndRankCandidates([candidateB, candidateA], sampleJobProfile);
    expect(ranked[0].candidate.id).toBe('cand-1'); // candidate A ranks first due to higher must-have coverage
    expect(ranked[0].rank).toBe(1);
    expect(ranked[1].rank).toBe(2);
  });
});
