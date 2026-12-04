import { describe, it, expect } from 'vitest';
import { createSessionToken, verifySessionToken } from '../lib/auth/token';
import {
  isAllowedBlobUrl,
  inferMimeTypeFromFilename,
  getFileBuffer,
} from '../lib/storage/blob';
import { resolveOpenRouterModel } from '../lib/ai/openrouter';
import { resolveGeminiModel } from '../lib/ai/gemini';
import {
  buildDeterministicInterviewGuide,
  resolveCriterionMeta,
  formatInterviewGuideAsText,
} from '../lib/analysis/interviewGuideClient';
import { normalizeCandidateFilename } from '../lib/export/filename';
import { generateRankingCsv } from '../lib/export/csv';
import {
  createJob,
  deleteJob,
  createAudioInterview,
  listAudioInterviewsByJob,
  upsertCandidateAnalysis,
  listAnalysesByJob,
} from '../lib/db';

describe('Audit Regression Suite — Security, Storage, AI Models, DB & Client Isolation', () => {
  it('signs and verifies Edge-compatible HMAC session tokens and rejects tampered tokens', async () => {
    const token = await createSessionToken();
    expect(token.split('.')).toHaveLength(2);
    expect(await verifySessionToken(token)).toBe(true);

    const [payload, sig] = token.split('.');
    const tamperedSig = sig.slice(0, -2) + (sig.endsWith('aa') ? 'bb' : 'aa');
    expect(await verifySessionToken(`${payload}.${tamperedSig}`)).toBe(false);
    expect(await verifySessionToken('invalid-token')).toBe(false);
    expect(await verifySessionToken(null)).toBe(false);
  });

  it('blocks SSRF / arbitrary external URLs while allowing official Vercel Blob URLs', async () => {
    expect(isAllowedBlobUrl('https://abc123.public.blob.vercel-storage.com/cvs/test.pdf')).toBe(true);
    expect(isAllowedBlobUrl('https://blob.vercel-storage.com/audio/interview.mp3')).toBe(true);
    expect(isAllowedBlobUrl('https://evil-attacker.com/blob.vercel-storage.com')).toBe(false);
    expect(isAllowedBlobUrl('http://169.254.169.254/latest/meta-data/')).toBe(false);
    expect(isAllowedBlobUrl('file:///etc/passwd')).toBe(false);

    await expect(getFileBuffer('https://evil-attacker.com/steal-token')).rejects.toThrow(
      /Forbidden remote URL host/
    );
  });

  it('infers accurate MIME types for audio players and document previews', () => {
    expect(inferMimeTypeFromFilename('entrevista_juan.mp3')).toBe('audio/mpeg');
    expect(inferMimeTypeFromFilename('recording.m4a')).toBe('audio/mp4');
    expect(inferMimeTypeFromFilename('grabacion.wav')).toBe('audio/wav');
    expect(inferMimeTypeFromFilename('cv_candidato.pdf')).toBe('application/pdf');
    expect(inferMimeTypeFromFilename('unknown.bin')).toBe('application/octet-stream');
  });

  it('prevents legacy gemini-3.6-flash and bare Gemini IDs from poisoning OpenRouter or Gemini SDK', () => {
    expect(resolveGeminiModel('gemini-3.6-flash')).toBe('gemini-3.5-flash-lite');
    expect(resolveGeminiModel('google/gemini-2.5-pro')).toBe('gemini-2.5-pro');
    expect(resolveGeminiModel(undefined, 'gemini-3.6-flash')).toBe('gemini-3.5-flash-lite');

    expect(resolveOpenRouterModel('gemini-3.6-flash')).toContain('/');
    expect(resolveOpenRouterModel('gemini-3.6-flash')).not.toContain('3.6');
    expect(resolveOpenRouterModel('anthropic/claude-3.5-sonnet')).toBe('anthropic/claude-3.5-sonnet');
  });

  it('handles symbol-only candidate names and base-name collisions cleanly', () => {
    const existing = new Set<string>(['luispereiracv']);
    const collided = normalizeCandidateFilename('Luis Pereira', 'cv.pdf', 1, existing);
    expect(collided.filename).toBe('LuisPereiraCV_2.pdf');

    const symbolOnly = normalizeCandidateFilename('--- ***', 'scan.pdf', 7, existing);
    expect(symbolOnly.filename).toBe('Candidato007CV.pdf');
    expect(symbolOnly.needsNameReview).toBe(true);
  });

  it('cascades audio interview deletion on deleteJob and sorts NULLS LAST in listAnalysesByJob', async () => {
    const job = await createJob({
      title: 'Vacante Test Cascada',
      raw_description: 'Descripción de prueba',
    });

    await createAudioInterview({
      job_id: job.id,
      original_filename: 'test.mp3',
      blob_path: 'test.mp3',
      mime_type: 'audio/mpeg',
      file_size: 1024,
      status: 'uploaded',
      pauta_text: null,
    });
    expect((await listAudioInterviewsByJob(job.id)).length).toBe(1);

    // Insert unranked analysis (high score) and ranked #1 analysis
    await upsertCandidateAnalysis({
      document_id: 'doc-unranked',
      job_id: job.id,
      candidate_profile: {
        fullName: 'Sin Rank',
        firstName: 'Sin',
        lastName: 'Rank',
        email: null,
        phone: null,
        location: null,
        currentRole: null,
        estimatedSeniority: null,
        totalExperienceYears: 5,
        relevantExperienceYears: 5,
        education: [],
        experience: [],
        technicalSkills: [],
        certifications: [],
        languages: [],
        projects: [],
      },
      criterion_evaluation: { criteria: [], strengths: [], gaps: [], notEvidenced: [] },
      score: 99,
      must_have_coverage: 100,
      relevant_experience: 5,
      rank: null,
      model_used: 'test',
      prompt_version: 'v1',
      scoring_version: 'v1',
    });

    await upsertCandidateAnalysis({
      document_id: 'doc-ranked-1',
      job_id: job.id,
      candidate_profile: {
        fullName: 'Con Rank Uno',
        firstName: 'Con',
        lastName: 'Rank',
        email: null,
        phone: null,
        location: null,
        currentRole: null,
        estimatedSeniority: null,
        totalExperienceYears: 4,
        relevantExperienceYears: 4,
        education: [],
        experience: [],
        technicalSkills: [],
        certifications: [],
        languages: [],
        projects: [],
      },
      criterion_evaluation: { criteria: [], strengths: [], gaps: [], notEvidenced: [] },
      score: 85,
      must_have_coverage: 90,
      relevant_experience: 4,
      rank: 1,
      model_used: 'test',
      prompt_version: 'v1',
      scoring_version: 'v1',
    });

    const analyses = await listAnalysesByJob(job.id);
    expect(analyses).toHaveLength(2);
    // Ranked #1 must come BEFORE unranked (NULLS LAST)
    expect(analyses[0].rank).toBe(1);
    expect(analyses[1].rank).toBeNull();

    // CSV export handles numeric or stringified numeric values without throwing
    const csv = generateRankingCsv([
      {
        analysis: {
          ...analyses[0],
          score: '85.50' as unknown as number,
          must_have_coverage: '90.00' as unknown as number,
          relevant_experience: '4.00' as unknown as number,
        },
      },
    ]);
    expect(csv).toContain('"85.5"');

    // Client-safe deterministic interview guide works cleanly
    const meta = resolveCriterionMeta('must_sql', null);
    expect(meta.isMustHave).toBe(true);
    const guide = buildDeterministicInterviewGuide(analyses[0], null, job.title);
    expect(guide.questions.length).toBeGreaterThan(0);
    expect(formatInterviewGuideAsText('Con Rank Uno', job.title, guide)).toContain('STAR');

    // Delete job and verify audio interviews were cascade-deleted and second delete returns false
    expect(await deleteJob(job.id)).toBe(true);
    expect(await listAudioInterviewsByJob(job.id)).toHaveLength(0);
    expect(await deleteJob(job.id)).toBe(false);
  });
});
