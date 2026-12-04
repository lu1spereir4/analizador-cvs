import {
  AudioInterviewRecord,
  CandidateAnalysisRecord,
  DocumentRecord,
} from '../db/types';

export const UNLINKED_SENTINEL = '__unlinked__';

const NOISE_WORDS = new Set([
  'cv',
  'curriculum',
  'vitae',
  'resumen',
  'resume',
  'entrevista',
  'audio',
  'grabacion',
  'pauta',
  'candidato',
  'candidata',
  'postulante',
  'evaluacion',
  'final',
  'copia',
]);

/**
 * Normalizes a person name or filename into clean, accent-free lowercase tokens
 */
export function normalizePersonName(raw?: string | null): string {
  if (!raw) return '';
  const withoutExt = raw.replace(/\.[a-z0-9]{2,5}$/i, '');
  const ascii = withoutExt
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[_\-.,()/\\[\]]+/g, ' ')
    .replace(/[^a-z\s]/g, ' ');

  const tokens = ascii
    .split(/\s+/)
    .map((t) => t.trim())
    .filter((t) => t.length >= 2 && !NOISE_WORDS.has(t));

  return tokens.join(' ');
}

/**
 * Computes similarity [0..1] between two person names (handling Spanish compound names)
 */
export function computeNameSimilarity(rawA?: string | null, rawB?: string | null): number {
  const normA = normalizePersonName(rawA);
  const normB = normalizePersonName(rawB);
  if (!normA || !normB) return 0;
  if (normA === normB) return 1.0;

  const tokensA = normA.split(' ');
  const tokensB = normB.split(' ');

  const setB = new Set(tokensB);
  const matchingTokens = tokensA.filter((t) => setB.has(t));

  if (matchingTokens.length === 0) return 0;

  const minLen = Math.min(tokensA.length, tokensB.length);
  const maxLen = Math.max(tokensA.length, tokensB.length);

  // If shorter name has >= 2 tokens (e.g. "juan perez") and all appear in "juan carlos perez soto"
  if (minLen >= 2 && matchingTokens.length === minLen) {
    return 0.92;
  }

  // At least 2 tokens overlap (e.g. first name + first surname)
  if (matchingTokens.length >= 2) {
    const dice = (2 * matchingTokens.length) / (tokensA.length + tokensB.length);
    const firstMatches = tokensA[0] === tokensB[0];
    return Math.min(0.95, firstMatches ? Math.max(0.78, dice) : Math.max(0.74, dice));
  }

  // Single token match only counts if both are single-token names
  if (minLen === 1 && maxLen === 1 && matchingTokens.length === 1) {
    return 0.75;
  }

  return (2 * matchingTokens.length) / (tokensA.length + tokensB.length) * 0.6;
}

/**
 * Computes 360° Combined Score (60% CV Filter + 40% Behavioral Audio Interview)
 */
export function computeCombined360Score(
  cvScore: number,
  interviewScore?: number | null,
  weights: { cv: number; audio: number } = { cv: 0.6, audio: 0.4 }
): number | null {
  if (typeof interviewScore !== 'number' || Number.isNaN(interviewScore)) {
    return null;
  }
  const combined = Number(cvScore) * weights.cv + Number(interviewScore) * weights.audio;
  return Math.round(combined * 10) / 10;
}

export interface AudioCandidateMatch {
  candidate: CandidateAnalysisRecord;
  confidence: number;
  method: 'auto' | 'manual';
}

/**
 * Finds the best matching CV candidate for an audio interview
 */
export function findBestCandidateMatchForAudio(
  interview: AudioInterviewRecord,
  analyses: CandidateAnalysisRecord[],
  docMap?: Map<string, DocumentRecord>
): AudioCandidateMatch | null {
  if (!analyses || analyses.length === 0) return null;

  // 1. Respect explicit manual unlink or link
  if (interview.match_method === 'manual') {
    if (!interview.candidate_analysis_id || interview.candidate_analysis_id === UNLINKED_SENTINEL) {
      return null;
    }
    const manualTarget = analyses.find((a) => a.id === interview.candidate_analysis_id);
    if (manualTarget) {
      return { candidate: manualTarget, confidence: 1.0, method: 'manual' };
    }
  }

  // 2. Respect persisted auto link if still valid
  if (
    interview.candidate_analysis_id &&
    interview.candidate_analysis_id !== UNLINKED_SENTINEL
  ) {
    const persisted = analyses.find((a) => a.id === interview.candidate_analysis_id);
    if (persisted) {
      return {
        candidate: persisted,
        confidence: 0.95,
        method: interview.match_method || 'auto',
      };
    }
  }

  // 3. Automatic fuzzy matching by extracted candidate_name or audio filename
  const audioSources = [interview.candidate_name, interview.original_filename].filter(
    (s): s is string => Boolean(s && s.trim().length > 0)
  );
  if (audioSources.length === 0) return null;

  let bestCandidate: CandidateAnalysisRecord | null = null;
  let bestScore = 0;
  let secondBestScore = 0;

  for (const analysis of analyses) {
    const profile = analysis.candidate_profile;
    const doc = docMap?.get(analysis.document_id);
    const candidateNames = [
      profile?.fullName,
      profile?.firstName && profile?.lastName ? `${profile.firstName} ${profile.lastName}` : null,
      doc?.original_filename,
    ].filter((s): s is string => Boolean(s && s.trim().length > 0));

    let candidateBest = 0;
    for (const aName of audioSources) {
      for (const cName of candidateNames) {
        const sim = computeNameSimilarity(aName, cName);
        if (sim > candidateBest) {
          candidateBest = sim;
        }
      }
    }

    if (candidateBest > bestScore) {
      secondBestScore = bestScore;
      bestScore = candidateBest;
      bestCandidate = analysis;
    } else if (candidateBest > secondBestScore) {
      secondBestScore = candidateBest;
    }
  }

  // Abstain from auto-linking if two distinct candidates tie or fall within an ambiguous margin (< 0.05)
  const isAmbiguous = secondBestScore >= 0.72 && bestScore - secondBestScore < 0.05;

  if (bestCandidate && bestScore >= 0.72 && !isAmbiguous) {
    return {
      candidate: bestCandidate,
      confidence: Math.round(bestScore * 100) / 100,
      method: 'auto',
    };
  }

  return null;
}

export interface LinkedCandidateSummary {
  id: string;
  fullName: string;
  currentRole: string | null;
  cvScore: number;
  rank: number | null;
  combinedScore: number | null;
  matchMethod: 'auto' | 'manual';
  confidence: number;
}

export interface LinkedAudioSummary {
  id: string;
  original_filename: string;
  status: AudioInterviewRecord['status'];
  candidate_name?: string | null;
  interview_score?: number | null;
  recomendacion?: string | null;
  resumen_ejecutivo?: string | null;
  pauta_text?: string | null;
  competencies?: AudioInterviewRecord['competencies'];
  matchMethod: 'auto' | 'manual';
  combinedScore: number | null;
}

/**
 * Cross-links audio interviews and CV analyses in both directions
 */
export function buildBidirectionalAudioLinks(params: {
  analyses: CandidateAnalysisRecord[];
  interviews: AudioInterviewRecord[];
  docMap?: Map<string, DocumentRecord>;
}): {
  audioToCandidateMap: Map<string, LinkedCandidateSummary>;
  candidateToAudioMap: Map<string, LinkedAudioSummary>;
} {
  const { analyses, interviews, docMap } = params;
  const audioToCandidateMap = new Map<string, LinkedCandidateSummary>();
  const candidateToAudioMap = new Map<string, LinkedAudioSummary>();

  for (const interview of interviews) {
    const match = findBestCandidateMatchForAudio(interview, analyses, docMap);
    if (!match) continue;

    const cand = match.candidate;
    const combinedScore =
      interview.status === 'completed'
        ? computeCombined360Score(Number(cand.score), interview.interview_score)
        : null;

    audioToCandidateMap.set(interview.id, {
      id: cand.id,
      fullName: cand.candidate_profile?.fullName || 'Candidato',
      currentRole: cand.candidate_profile?.currentRole || null,
      cvScore: Number(cand.score),
      rank: cand.rank,
      combinedScore,
      matchMethod: match.method,
      confidence: match.confidence,
    });

    // If multiple audios match same candidate, prefer completed or higher score
    const existing = candidateToAudioMap.get(cand.id);
    const shouldReplace =
      !existing ||
      (interview.status === 'completed' && existing.status !== 'completed') ||
      (interview.status === existing.status &&
        (interview.interview_score ?? -1) > (existing.interview_score ?? -1));

    if (shouldReplace) {
      candidateToAudioMap.set(cand.id, {
        id: interview.id,
        original_filename: interview.original_filename,
        status: interview.status,
        candidate_name: interview.candidate_name,
        interview_score: interview.interview_score,
        recomendacion: interview.recomendacion,
        resumen_ejecutivo: interview.resumen_ejecutivo,
        pauta_text: interview.pauta_text,
        competencies: interview.competencies,
        matchMethod: match.method,
        combinedScore,
      });
    }
  }

  return { audioToCandidateMap, candidateToAudioMap };
}
