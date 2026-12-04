import { CandidateAnalysisRecord, ScoringConfig, StructuredJobProfile } from '../db/types';
import { compareFinalists } from '../ai/gemini';
import { isAnalystJob, isManagerialCandidate } from './roles';

export interface RankableCandidate {
  record: CandidateAnalysisRecord;
  score: number;
  mustHaveCoverage: number;
  relevantExperienceYears: number;
  verifiedMustHavesCount: number;
  niceToHaveScore: number;
}

/**
 * Builds deterministic ranking explanation without needing a second LLM call
 */
export function generateDeterministicReason(
  rank: number,
  candidate: CandidateAnalysisRecord,
  jobProfile: StructuredJobProfile,
  topN: number = 10,
  scoringConfig?: ScoringConfig
): string {
  const profile = candidate.candidate_profile;
  const evalResult = candidate.criterion_evaluation;
  const score = candidate.score;
  const coverage = candidate.must_have_coverage;
  const expYears = candidate.relevant_experience;

  // Check if candidate is discarded because of managerial background for an analyst position
  const shouldIgnoreManagers = scoringConfig?.ignoreManagersForAnalystRoles !== false;
  const isAnalyst = isAnalystJob(jobProfile.jobTitle);
  const managerGap = (evalResult?.gaps || []).find((g) => g.toLowerCase().includes('jefatura') || g.toLowerCase().includes('gerencia'));
  const isManagerMisfit =
    shouldIgnoreManagers && isAnalyst && (Boolean(managerGap) || isManagerialCandidate(profile).isManager);

  if (isManagerMisfit) {
    const roleName = profile.currentRole || isManagerialCandidate(profile).detectedRole || 'Jefatura/Gerencia';
    return `Candidato no seleccionado para el ranking: Presenta perfil de jefatura/gestión directiva ("${roleName}"), lo cual representa sobrecalificación y desajuste funcional frente al perfil analítico operativo requerido para ${jobProfile.jobTitle}.`;
  }

  const strengthsSummary =
    evalResult.strengths && evalResult.strengths.length > 0
      ? evalResult.strengths.slice(0, 3).join(', ')
      : 'Alineación general con el perfil';

  const gapsSummary =
    evalResult.gaps && evalResult.gaps.length > 0
      ? evalResult.gaps.slice(0, 2).join(', ')
      : evalResult.notEvidenced && evalResult.notEvidenced.length > 0
      ? `Sin evidencia explícita de: ${evalResult.notEvidenced.slice(0, 2).join(', ')}`
      : 'Sin brechas críticas identificadas';

  let tierDesc = '';
  if (rank === 1) {
    tierDesc = `Lidera el ranking como el candidato con mayor ajuste integral para el cargo de ${jobProfile.jobTitle}.`;
  } else if (rank <= topN) {
    tierDesc = `Forma parte del Top ${topN} de finalistas recomendados para ${jobProfile.jobTitle}.`;
  } else {
    tierDesc = `Ocupa la posición #${rank} en la evaluación general de candidatos para el cargo de ${jobProfile.jobTitle}.`;
  }

  const stabilityInfo = candidate.stability_level
    ? ` Estabilidad laboral: ${candidate.stability_level} (${candidate.stability_score ?? 0}/100).`
    : '';

  return `${tierDesc} Registra un score de ${score}/100 con una cobertura de requisitos obligatorios del ${coverage}% y ${expYears} años de experiencia relevante.${stabilityInfo} Principales fortalezas: ${strengthsSummary}. Observaciones o brechas: ${gapsSummary}.`;
}

/**
 * Deterministically sorts candidates applying strict tie-breakers
 */
export function sortAndRankCandidates(
  candidates: CandidateAnalysisRecord[],
  jobProfile: StructuredJobProfile,
  topN: number = 10,
  scoringConfig?: ScoringConfig
): Array<{ candidate: CandidateAnalysisRecord; rank: number; reasonForRank: string }> {
  // Sort with tie-breakers:
  // 0. For analyst jobs (when ignoreManagersForAnalystRoles is enabled), non-managerial candidates come before managerial misfits
  // 1. score descending
  // 2. must-have coverage descending
  // 3. relevant experience years descending
  // 4. score breakdown
  const shouldIgnoreManagers = scoringConfig?.ignoreManagersForAnalystRoles !== false;
  const isAnalyst = isAnalystJob(jobProfile.jobTitle);

  const sorted = [...candidates].sort((a, b) => {
    if (isAnalyst && shouldIgnoreManagers) {
      const aIsManager =
        isManagerialCandidate(a.candidate_profile).isManager ||
        (a.criterion_evaluation?.gaps || []).some((g) => g.toLowerCase().includes('jefatura'));
      const bIsManager =
        isManagerialCandidate(b.candidate_profile).isManager ||
        (b.criterion_evaluation?.gaps || []).some((g) => g.toLowerCase().includes('jefatura'));

      if (aIsManager !== bIsManager) {
        return aIsManager ? 1 : -1;
      }
    }

    if (b.score !== a.score) return b.score - a.score;
    if (b.must_have_coverage !== a.must_have_coverage) {
      return b.must_have_coverage - a.must_have_coverage;
    }
    if (b.relevant_experience !== a.relevant_experience) {
      return b.relevant_experience - a.relevant_experience;
    }
    return a.document_id.localeCompare(b.document_id); // Stable deterministic tie-breaker
  });

  return sorted.map((candidate, idx) => {
    const rank = idx + 1;
    const reasonForRank = generateDeterministicReason(rank, candidate, jobProfile, topN, scoringConfig);
    return {
      candidate,
      rank,
      reasonForRank,
    };
  });
}

/**
 * Enhances top 20 candidate explanations with an optional comparative Gemini call if enabled
 */
export async function enhanceTop20WithComparativeAI(
  rankedList: Array<{ candidate: CandidateAnalysisRecord; rank: number; reasonForRank: string }>,
  jobProfile: StructuredJobProfile
): Promise<Array<{ candidate: CandidateAnalysisRecord; rank: number; reasonForRank: string }>> {
  const enableComparative = process.env.ENABLE_FINAL_COMPARISON === 'true';
  if (!enableComparative || rankedList.length === 0) {
    return rankedList;
  }

  const top20 = rankedList.slice(0, 20);
  try {
    const comparativeResults = await compareFinalists({
      jobProfile,
      candidates: top20.map((item) => ({
        id: item.candidate.id,
        name: item.candidate.candidate_profile.fullName || 'Candidato',
        score: item.candidate.score,
        rank: item.rank,
        strengths: item.candidate.criterion_evaluation.strengths,
        gaps: item.candidate.criterion_evaluation.gaps,
        notEvidenced: item.candidate.criterion_evaluation.notEvidenced,
        experienceYears: item.candidate.relevant_experience,
      })),
    });

    const resultMap = new Map(comparativeResults.map((r) => [r.candidateId, r.reasonForRank]));

    return rankedList.map((item) => {
      const aiReason = resultMap.get(item.candidate.id);
      if (aiReason) {
        return {
          ...item,
          reasonForRank: `${item.reasonForRank} [Comparativa IA: ${aiReason}]`,
        };
      }
      return item;
    });
  } catch (err) {
    console.warn('Optional comparative AI evaluation skipped or failed:', err);
    return rankedList;
  }
}
