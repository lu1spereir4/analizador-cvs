import {
  CandidateProfile,
  CandidateEvaluationResult,
  StructuredJobProfile,
  ScoringConfig,
  MatchStatus,
  CareerStabilityAnalysis,
} from '../db/types';
import { calculateNonOverlappingYears, analyzeCareerStability } from './experience';
import { isAnalystJob, isManagerialCandidate } from './roles';

export interface ComputedCandidateScore {
  totalScore: number;
  score: number; // alias for totalScore
  mustHaveCoverage: number; // 0 to 100%
  relevantExperienceYears: number;
  verifiedMustHavesCount: number;
  niceToHaveScore: number;
  stabilityScore: number; // Raw stability score 0-100
  stabilityLevel: CareerStabilityAnalysis['level'];
  stabilityAnalysis: CareerStabilityAnalysis;
  isManagerialMisfit?: boolean;
  managerialRole?: string;
  scoreBreakdown: {
    mustHaveScore: number;
    experienceScore: number;
    stabilityScore: number;
    niceToHaveScore: number;
    responsibilitiesScore: number;
    educationScore: number;
    projectsScore: number;
  };
}

export function computeCandidateScore(params: {
  candidateProfile: CandidateProfile;
  evaluation: CandidateEvaluationResult;
  jobProfile: StructuredJobProfile;
  scoringConfig: ScoringConfig;
}): ComputedCandidateScore {
  const { candidateProfile, evaluation, jobProfile, scoringConfig } = params;
  const multipliers = scoringConfig.multipliers;
  const weights = scoringConfig.weights;

  // 0. ANALYST ROLE VS MANAGERIAL PROFILE CHECK ("Ignorar jefes en roles de analistas")
  const isAnalyst = isAnalystJob(jobProfile.jobTitle, jobProfile.responsibilities?.join(' ') || '');
  const shouldIgnoreManagers = scoringConfig.ignoreManagersForAnalystRoles !== false;
  const managerCheck = isAnalyst && shouldIgnoreManagers ? isManagerialCandidate(candidateProfile) : { isManager: false };

  if (managerCheck.isManager) {
    const detectedRole = managerCheck.detectedRole || 'Jefatura/Gerencia';

    const stabilityAnalysis = analyzeCareerStability(
      candidateProfile.experience || [],
      candidateProfile.totalExperienceYears
    );

    return {
      totalScore: 0,
      score: 0,
      mustHaveCoverage: 0,
      relevantExperienceYears: 0,
      verifiedMustHavesCount: 0,
      niceToHaveScore: 0,
      stabilityScore: stabilityAnalysis.score,
      stabilityLevel: stabilityAnalysis.level,
      stabilityAnalysis,
      isManagerialMisfit: true,
      managerialRole: detectedRole,
      scoreBreakdown: {
        mustHaveScore: 0,
        experienceScore: 0,
        stabilityScore: 0,
        niceToHaveScore: 0,
        responsibilitiesScore: 0,
        educationScore: 0,
        projectsScore: 0,
      },
    };
  }

  // 1. MUST-HAVE COVERAGE (Weight: default 40)
  const mustHaves = jobProfile.mustHave || [];
  let mustHaveMultiplierSum = 0;
  let verifiedMustHavesCount = 0;

  for (const crit of mustHaves) {
    const item = evaluation.criteria.find((c) => c.criterionId === crit.id);
    const status: MatchStatus = item?.status || 'NOT_EVIDENCED';
    const mult = multipliers[status] ?? 0;
    mustHaveMultiplierSum += mult;

    if (status === 'VERIFIED_MATCH') {
      verifiedMustHavesCount++;
    }
  }

  const mustHaveCoverageFraction =
    mustHaves.length > 0 ? mustHaveMultiplierSum / mustHaves.length : 1.0;
  const mustHaveCoverage = Math.round(mustHaveCoverageFraction * 1000) / 10; // e.g. 95.0%
  const mustHaveWeight = weights.mustHaveCoverage ?? 40;
  const mustHaveScore = mustHaveCoverageFraction * mustHaveWeight;

  // 2. RELEVANT EXPERIENCE (Weight: default 20)
  // Compute verified non-overlapping years from career intervals; never allow AI estimate to exceed verified span
  const computedExperienceYears = calculateNonOverlappingYears(candidateProfile.experience || []);
  const hasAiRelevant =
    candidateProfile.relevantExperienceYears !== null &&
    candidateProfile.relevantExperienceYears !== undefined &&
    Number.isFinite(candidateProfile.relevantExperienceYears);
  const relevantExperienceYears = hasAiRelevant
    ? computedExperienceYears > 0
      ? Math.min(Math.max(0, candidateProfile.relevantExperienceYears!), computedExperienceYears)
      : Math.max(0, candidateProfile.relevantExperienceYears!)
    : computedExperienceYears;

  const requiredYears = jobProfile.experienceRequirements?.minYears || 1;
  const experienceRatio = Math.min(1.0, Math.max(0, relevantExperienceYears / Math.max(1, requiredYears)));
  const experienceWeight = weights.relevantExperience ?? 20;
  const experienceScore = experienceRatio * experienceWeight;

  // 3. CAREER STABILITY & JOB HOPPING / SALTOS EN EL CV (Weight: default 10)
  const stabilityWeight = typeof weights.careerStability === 'number' ? weights.careerStability : 10;
  const stabilityAnalysis = analyzeCareerStability(
    candidateProfile.experience || [],
    candidateProfile.totalExperienceYears
  );
  const stabilityFraction = stabilityAnalysis.score / 100;
  const weightedStabilityScore = stabilityFraction * stabilityWeight;

  // 4. NICE-TO-HAVE SKILLS (Weight: default 15)
  const niceToHaves = jobProfile.niceToHave || [];
  let niceToHaveMultiplierSum = 0;

  for (const crit of niceToHaves) {
    const item = evaluation.criteria.find((c) => c.criterionId === crit.id);
    const status: MatchStatus = item?.status || 'NOT_EVIDENCED';
    niceToHaveMultiplierSum += multipliers[status] ?? 0;
  }

  const niceToHaveFraction =
    niceToHaves.length > 0 ? niceToHaveMultiplierSum / niceToHaves.length : 0;
  const niceToHaveWeight = weights.niceToHaveSkills ?? 15;
  const niceToHaveScore = niceToHaveFraction * niceToHaveWeight;

  // 5. RELEVANT RESPONSIBILITIES (Weight: default 10)
  const responsibilitiesWeight = weights.relevantResponsibilities ?? 10;
  let responsibilitiesScore = 0;
  const hasSubstantiveRoles = (candidateProfile.experience || []).some(
    (e) => (e.description && e.description.length > 30) || (e.technologies && e.technologies.length > 0)
  );
  if (hasSubstantiveRoles) {
    responsibilitiesScore = responsibilitiesWeight;
  } else if ((candidateProfile.experience || []).length > 0) {
    responsibilitiesScore = responsibilitiesWeight * 0.6;
  }

  // 6. EDUCATION & CERTIFICATIONS (Weight: default 5)
  const educationWeight = weights.educationCertifications ?? 5;
  let educationScore = 0;
  const hasDegrees = (candidateProfile.education || []).length > 0;
  const hasCerts = (candidateProfile.certifications || []).length > 0;
  if (hasDegrees && hasCerts) {
    educationScore = educationWeight;
  } else if (hasDegrees || hasCerts) {
    educationScore = educationWeight * 0.8;
  }

  // 7. RELEVANT PROJECTS & TECHNICAL RESULTS (Weight: default 0)
  const projectsWeight = weights.relevantProjects ?? 0;
  let projectsScore = 0;
  const hasProjects = (candidateProfile.projects || []).length > 0;
  const hasTechnicalSkills = (candidateProfile.technicalSkills || []).length >= 3;
  if (hasProjects || hasTechnicalSkills) {
    projectsScore = projectsWeight;
  }

  // TOTAL SCORE
  // If job has no nice-to-have criteria configured, redistribute its unused weight proportionally across active dimensions
  const totalConfiguredWeight =
    mustHaveWeight +
    experienceWeight +
    stabilityWeight +
    niceToHaveWeight +
    responsibilitiesWeight +
    educationWeight +
    projectsWeight;
  const activeWeightScale =
    niceToHaves.length === 0 &&
    niceToHaveWeight > 0 &&
    totalConfiguredWeight > niceToHaveWeight
      ? totalConfiguredWeight / (totalConfiguredWeight - niceToHaveWeight)
      : 1;

  const rawTotal =
    (mustHaveScore +
      experienceScore +
      weightedStabilityScore +
      niceToHaveScore +
      responsibilitiesScore +
      educationScore +
      projectsScore) *
    activeWeightScale;

  const totalScore = Math.min(100, Math.max(0, Math.round(rawTotal * 10) / 10));

  return {
    totalScore,
    score: totalScore,
    mustHaveCoverage,
    relevantExperienceYears,
    verifiedMustHavesCount,
    niceToHaveScore: Math.round(niceToHaveScore * 10) / 10,
    stabilityScore: stabilityAnalysis.score,
    stabilityLevel: stabilityAnalysis.level,
    stabilityAnalysis,
    scoreBreakdown: {
      mustHaveScore: Math.round(mustHaveScore * activeWeightScale * 10) / 10,
      experienceScore: Math.round(experienceScore * activeWeightScale * 10) / 10,
      stabilityScore: Math.round(weightedStabilityScore * activeWeightScale * 10) / 10,
      niceToHaveScore: Math.round(niceToHaveScore * 10) / 10,
      responsibilitiesScore: Math.round(responsibilitiesScore * activeWeightScale * 10) / 10,
      educationScore: Math.round(educationScore * activeWeightScale * 10) / 10,
      projectsScore: Math.round(projectsScore * activeWeightScale * 10) / 10,
    },
  };
}
