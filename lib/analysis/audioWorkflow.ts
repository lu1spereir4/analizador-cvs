import { analyzeAudioInterview } from '../ai/audioPauta';
import {
  getAudioInterview,
  listAnalysesByJob,
  listAudioInterviewsByJob,
  listDocumentsByJob,
  updateAudioInterview,
} from '../db';
import type { AudioInterviewRecord, JobRecord } from '../db/types';
import { getFileBuffer } from '../storage/blob';
import { findBestCandidateMatchForAudio } from './audioMatching';

const STALE_AUDIO_MS = 6 * 60 * 1000;

interface AudioQueue {
  activeJobsByAudioId: Map<string, string>;
  tail: Promise<void>;
}

declare global {
  var __audioAnalysisQueue: AudioQueue | undefined;
}

const queue = globalThis.__audioAnalysisQueue ??= {
  activeJobsByAudioId: new Map(),
  tail: Promise.resolve(),
};

export function getActiveAudioAnalysisIds(jobId: string): string[] {
  return Array.from(queue.activeJobsByAudioId)
    .filter(([, activeJobId]) => activeJobId === jobId)
    .map(([audioId]) => audioId);
}

export function isAudioAnalysisInterrupted(interview: AudioInterviewRecord): boolean {
  const processing = interview.status === 'transcribing' || interview.status === 'analyzing';
  return processing && Date.now() - new Date(interview.updated_at).getTime() > STALE_AUDIO_MS;
}

export function queueAudioAnalysis(job: JobRecord, audioIds: string[]): string[] {
  const acceptedIds = audioIds.filter((id) => {
    if (queue.activeJobsByAudioId.has(id)) return false;
    queue.activeJobsByAudioId.set(id, job.id);
    return true;
  });
  if (acceptedIds.length === 0) return acceptedIds;

  queue.tail = queue.tail.then(async () => {
    for (const audioId of acceptedIds) {
      try {
        await processAudio(job, audioId);
      } catch (error) {
        console.error(`[Audio analysis ${audioId}]:`, error);
        const message = error instanceof Error ? error.message : 'Error procesando la entrevista de audio';
        await updateAudioInterview(audioId, { status: 'failed', error: message }).catch((updateError) => {
          console.error(`[Audio analysis ${audioId} status]:`, updateError);
        });
      } finally {
        queue.activeJobsByAudioId.delete(audioId);
      }
    }

    const interviews = await listAudioInterviewsByJob(job.id);
    let rank = 1;
    for (const interview of interviews) {
      if (interview.status === 'completed' && typeof interview.interview_score === 'number') {
        if (interview.rank !== rank) await updateAudioInterview(interview.id, { rank });
        rank++;
      }
    }
  }).catch((error) => {
    console.error(`[Audio rankings ${job.id}]:`, error);
  });

  return acceptedIds;
}

async function processAudio(job: JobRecord, audioId: string) {
  const interview = await updateAudioInterview(audioId, { status: 'transcribing', error: null });
  if (!interview) return;

  const result = await analyzeAudioInterview({
    audioBuffer: await getFileBuffer(interview.blob_path),
    mimeType: interview.mime_type,
    filename: interview.original_filename,
    jobProfile: job.structured_profile,
    jobTitle: job.title,
  });

  const [analyses, documents] = await Promise.all([
    listAnalysesByJob(job.id),
    listDocumentsByJob(job.id),
  ]);
  const latest = await getAudioInterview(audioId);
  if (!latest) return;

  const updates: Partial<AudioInterviewRecord> = {
    status: 'completed',
    candidate_name: result.candidate_name,
    evaluator_name: result.evaluator_name,
    evaluation_date: result.evaluation_date,
    transcription: result.transcription,
    pauta_text: result.pauta_text,
    interview_score: result.interview_score,
    competencies: result.competencies,
    guia_observacion: result.guia_observacion,
    resumen_ejecutivo: result.resumen_ejecutivo,
    recomendacion: result.recomendacion,
    error: null,
  };

  if (latest.match_method !== 'manual') {
    const probe = { ...latest, candidate_name: result.candidate_name, candidate_analysis_id: null, match_method: null };
    const documentMap = new Map(documents.map((document) => [document.id, document]));
    const match = findBestCandidateMatchForAudio(probe, analyses, documentMap);
    if (match) {
      updates.candidate_analysis_id = match.candidate.id;
      updates.match_method = 'auto';
    }
  }

  await updateAudioInterview(audioId, updates);
}
