import { NextRequest } from 'next/server';
import { expect, it, vi } from 'vitest';
import { POST as processSingle } from '../app/api/jobs/[jobId]/audio/[audioId]/process/route';
import { POST as processAll } from '../app/api/jobs/[jobId]/audio/process-all/route';
import { analyzeAudioInterview, type AudioAnalysisResult } from '../lib/ai/audioPauta';
import { getActiveAudioAnalysisIds } from '../lib/analysis/audioWorkflow';
import { DEFAULT_SCORING_CONFIG } from '../lib/analysis/scoringConfig';
import { getAudioInterview, getJob, listAudioInterviewsByJob, updateAudioInterview } from '../lib/db';
import type { AudioInterviewRecord } from '../lib/db/types';

vi.mock('../lib/auth/session', () => ({ checkRequestAuth: async () => true }));
vi.mock('../lib/storage/blob', () => ({ getFileBuffer: async () => Buffer.from('test audio') }));
vi.mock('../lib/ai/audioPauta', () => ({ analyzeAudioInterview: vi.fn() }));
vi.mock('../lib/db', () => ({
  getAudioInterview: vi.fn(),
  getJob: vi.fn(),
  listAudioInterviewsByJob: vi.fn(),
  listAnalysesByJob: async () => [],
  listDocumentsByJob: async () => [],
  updateAudioInterview: vi.fn(),
}));

it('accepts audio processing before the model completes and deduplicates a concurrent batch request', async () => {
  const jobId = 'job-audio';
  const audioId = 'interview-audio';
  const timestamp = new Date().toISOString();
  let interview: AudioInterviewRecord = {
    id: audioId,
    job_id: jobId,
    original_filename: 'test.wav',
    blob_path: 'test.wav',
    mime_type: 'audio/wav',
    file_size: 10,
    status: 'uploaded',
    pauta_text: null,
    candidate_analysis_id: 'manual-candidate',
    match_method: 'manual',
    created_at: timestamp,
    updated_at: timestamp,
  };
  vi.mocked(getJob).mockResolvedValue({
    id: jobId,
    title: 'Cargo de prueba',
    raw_description: '',
    structured_profile: null,
    scoring_config: DEFAULT_SCORING_CONFIG,
    created_at: timestamp,
    updated_at: timestamp,
  });
  vi.mocked(getAudioInterview).mockImplementation(async () => interview);
  vi.mocked(listAudioInterviewsByJob).mockImplementation(async () => [interview]);
  vi.mocked(updateAudioInterview).mockImplementation(async (_id, updates) => {
    interview = { ...interview, ...updates };
    return interview;
  });

  const model = Promise.withResolvers<AudioAnalysisResult>();
  vi.mocked(analyzeAudioInterview).mockReturnValue(model.promise);
  const request = new NextRequest('https://example.test', { method: 'POST' });
  const accepted = await processSingle(request, { params: Promise.resolve({ jobId, audioId }) });

  expect(accepted.status).toBe(202);
  expect((await accepted.json()).processingIds).toEqual([audioId]);
  expect(getActiveAudioAnalysisIds(jobId)).toEqual([audioId]);
  const batch = await processAll(request, { params: Promise.resolve({ jobId }) });
  expect(batch.status).toBe(202);
  expect((await batch.json()).processingIds).toEqual([audioId]);

  model.resolve({
    candidate_name: 'Persona de prueba',
    evaluator_name: 'Evaluador',
    evaluation_date: '2026-12-04',
    transcription: 'Transcripción de prueba',
    pauta_text: 'Pauta de prueba',
    interview_score: 75,
    competencies: [],
    guia_observacion: { comunicacion_impacto: '', area_cognitiva: '', area_emocional: '', area_relacional: '' },
    resumen_ejecutivo: '',
    recomendacion: '',
  });

  await vi.waitFor(() => expect(interview).toMatchObject({
    status: 'completed', rank: 1, candidate_analysis_id: 'manual-candidate',
  }));
  expect(analyzeAudioInterview).toHaveBeenCalledTimes(1);
  expect(getActiveAudioAnalysisIds(jobId)).toEqual([]);
});
