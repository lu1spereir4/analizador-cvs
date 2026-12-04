import { describe, it, expect, vi } from 'vitest';
import { sortAndRankCandidates } from '../lib/analysis/ranking';
import { computeCandidateScore } from '../lib/analysis/scoring';
import { DEFAULT_SCORING_CONFIG } from '../lib/analysis/scoringConfig';
import { normalizeCandidateFilename } from '../lib/export/filename';
import { StructuredJobProfile, CandidateAnalysisRecord } from '../lib/db/types';

describe('Scale Acceptance Test: 500 Candidates Processing & Ranking', () => {
  const jobProfile: StructuredJobProfile = {
    jobTitle: 'Data Engineer Senior',
    mustHave: [
      { id: 'must_python', label: 'Python', description: 'Python', category: 'must_have' },
      { id: 'must_sql', label: 'SQL', description: 'SQL', category: 'must_have' },
      { id: 'must_aws', label: 'AWS', description: 'AWS', category: 'must_have' },
      { id: 'must_etl', label: 'ETL', description: 'ETL', category: 'must_have' },
    ],
    niceToHave: [
      { id: 'nice_spark', label: 'Spark', description: 'Spark', category: 'nice_to_have' },
      { id: 'nice_airflow', label: 'Airflow', description: 'Airflow', category: 'nice_to_have' },
    ],
    experienceRequirements: { minYears: 4, description: '4 años' },
    educationRequirements: ['Ingeniería Informática'],
    languageRequirements: [{ language: 'Inglés', minLevel: 'B2' }],
    responsibilities: ['Pipelines ETL'],
    contextualRequirements: [],
  };

  it('orchestrates 500 candidates with bounded concurrency, deterministic scoring, ranking, and Top 12', async () => {
    const TOTAL_CANDIDATES = 500;
    const CONCURRENCY_LIMIT = 5;
    let activeConcurrency = 0;
    let peakConcurrency = 0;

    // Simulated 500 raw candidates
    const rawCandidates = Array.from({ length: TOTAL_CANDIDATES }, (_, i) => ({
      id: `cand-${i + 1}`,
      documentId: `doc-${i + 1}`,
      name: `Candidato ${i + 1}`,
      originalFilename: `CV_Candidato_${i + 1}_resume.pdf`,
      skillsCount: (i % 6) + 1,
      yearsExp: ((i % 10) + 1) * 0.8,
    }));

    // Mock Gemini processor simulating bounded concurrency and individual completion
    const mockProcessCandidate = async (candidate: typeof rawCandidates[0], index: number) => {
      activeConcurrency++;
      peakConcurrency = Math.max(peakConcurrency, activeConcurrency);

      // Verify concurrency never exceeds limit
      expect(activeConcurrency).toBeLessThanOrEqual(CONCURRENCY_LIMIT);

      // Simulate slight async work (2ms)
      await new Promise((resolve) => setTimeout(resolve, 2));

      activeConcurrency--;

      // Generate structured output
      const verifiedCount = Math.min(4, candidate.skillsCount);
      const criteria = jobProfile.mustHave.map((m, idx) => ({
        criterionId: m.id,
        status: (idx < verifiedCount ? 'VERIFIED_MATCH' : 'NOT_EVIDENCED') as any,
        confidence: 0.9,
        evidence: idx < verifiedCount ? [`Experiencia con ${m.label}`] : [],
        notes: '',
      }));

      const candidateProfile = {
        fullName: candidate.name,
        firstName: 'Candidato',
        lastName: `${candidate.id}`,
        email: `c${candidate.id}@example.com`,
        phone: null,
        location: 'Chile',
        currentRole: 'Engineer',
        estimatedSeniority: 'Senior',
        totalExperienceYears: candidate.yearsExp,
        relevantExperienceYears: candidate.yearsExp,
        education: [{ institution: 'U', degree: 'Ing' }],
        experience: [{ company: 'Corp', role: 'Dev', technologies: ['Python'] }],
        technicalSkills: ['Python', 'SQL'],
        certifications: [],
        languages: [{ language: 'Inglés', level: 'B2' }],
        projects: [{ name: 'Project', description: 'Desc' }],
      };

      const evalResult = {
        criteria,
        strengths: [`Skills: ${candidate.skillsCount}`],
        gaps: [],
        notEvidenced: [],
      };

      const scoreResult = computeCandidateScore({
        candidateProfile,
        evaluation: evalResult,
        jobProfile,
        scoringConfig: DEFAULT_SCORING_CONFIG,
      });

      return {
        id: candidate.id,
        document_id: candidate.documentId,
        job_id: 'job-500',
        candidate_profile: candidateProfile,
        criterion_evaluation: evalResult,
        score: scoreResult.totalScore,
        must_have_coverage: scoreResult.mustHaveCoverage,
        relevant_experience: scoreResult.relevantExperienceYears,
        rank: null,
        reason_for_rank: null,
        model_used: 'mock-flash',
        prompt_version: 'cv-analysis-v1',
        scoring_version: 'ranking-v1',
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      } as CandidateAnalysisRecord;
    };

    // Run pool with bounded concurrency
    const queue = [...rawCandidates];
    const results: CandidateAnalysisRecord[] = [];

    const worker = async () => {
      while (queue.length > 0) {
        const item = queue.shift();
        if (!item) break;
        const res = await mockProcessCandidate(item, results.length);
        results.push(res);
      }
    };

    const workers = Array.from({ length: CONCURRENCY_LIMIT }, () => worker());
    await Promise.all(workers);

    expect(results.length).toBe(TOTAL_CANDIDATES);
    expect(peakConcurrency).toBeLessThanOrEqual(CONCURRENCY_LIMIT);

    // Sort and rank all 500 candidates deterministically
    const ranked = sortAndRankCandidates(results, jobProfile);

    expect(ranked.length).toBe(TOTAL_CANDIDATES);
    expect(ranked[0].rank).toBe(1);
    expect(ranked[TOTAL_CANDIDATES - 1].rank).toBe(500);

    // Verify Top 12 candidates
    const top12 = ranked.slice(0, 12);
    expect(top12.length).toBe(12);

    // Candidate #1 must have higher or equal score than #2
    expect(top12[0].candidate.score).toBeGreaterThanOrEqual(top12[1].candidate.score);

    // Each Top 12 candidate has an explanation
    top12.forEach((item) => {
      expect(item.reasonForRank).toContain(jobProfile.jobTitle);
      expect(item.reasonForRank.length).toBeGreaterThan(20);
    });

    // Test filename normalization on Top 12
    const namesSet = new Set<string>();
    const normalizedFiles = top12.map((item, idx) =>
      normalizeCandidateFilename(
        item.candidate.candidate_profile.fullName,
        'cv.pdf',
        idx + 1,
        namesSet
      )
    );

    expect(normalizedFiles.length).toBe(12);
    // Ensure all 12 filenames are unique
    const uniqueFiles = new Set(normalizedFiles.map((n) => n.filename));
    expect(uniqueFiles.size).toBe(12);
  });
});
