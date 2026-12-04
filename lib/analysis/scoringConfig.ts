import { ScoringConfig } from '../db/types';

export const DEFAULT_SCORING_CONFIG: ScoringConfig = {
  version: 'ranking-v1',
  topCandidatesCount: 10,
  ignoreManagersForAnalystRoles: true,
  weights: {
    mustHaveCoverage: 40,
    relevantExperience: 20,
    careerStability: 10,
    niceToHaveSkills: 15,
    relevantResponsibilities: 10,
    educationCertifications: 5,
    relevantProjects: 0,
  },
  multipliers: {
    VERIFIED_MATCH: 1.00,
    PARTIAL_MATCH: 0.60,
    RELATED_MATCH: 0.35,
    NOT_EVIDENCED: 0.00,
    CONTRADICTED: 0.00,
  },
};
