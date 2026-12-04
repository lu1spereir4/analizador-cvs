import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { POST as upload } from '@/app/api/jobs/[jobId]/audio/upload/route';
import { PATCH as assign } from '@/app/api/jobs/[jobId]/audio/[audioId]/route';
import { createAudioInterview, getAudioInterview, getCandidateAnalysis, getJob, updateAudioInterview } from '@/lib/db';

vi.mock('@/lib/auth/session', () => ({ checkRequestAuth: vi.fn(async () => true) }));
vi.mock('@/lib/db', () => ({
  createAudioInterview: vi.fn(), getAudioInterview: vi.fn(), getCandidateAnalysis: vi.fn(), getJob: vi.fn(),
  updateAudioInterview: vi.fn(), listAnalysesByJob: vi.fn(async () => []), listDocumentsByJob: vi.fn(async () => []),
  listAudioInterviewsByJob: vi.fn(), deleteAudioInterview: vi.fn(),
}));
vi.mock('@/lib/storage/blob', () => ({
  getBlobToken: vi.fn(), getUploadedFileSize: vi.fn(async () => 1024), getUploadSizeLimit: vi.fn(() => 10000),
  saveFileBuffer: vi.fn(), deleteStoredFile: vi.fn(),
}));

const context = { params: Promise.resolve({ jobId: 'job', audioId: 'audio' }) };
function request(body: unknown) {
  return new NextRequest('http://localhost/api/jobs/job/audio/audio', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(getJob).mockResolvedValue({ id: 'job' } as any);
  vi.mocked(getAudioInterview).mockResolvedValue({ id: 'audio', job_id: 'job' } as any);
  vi.mocked(getCandidateAnalysis).mockResolvedValue({ id: 'candidate', job_id: 'job' } as any);
  vi.mocked(createAudioInterview).mockImplementation(async (record) => ({ ...record, id: 'audio' }) as any);
  vi.mocked(updateAudioInterview).mockImplementation(async (id, update) => ({ id, ...update }) as any);
});

describe('Audio assignment belongs to the same recruitment process', () => {
  it.each([null, { id: 'candidate', job_id: 'another-job' }])('rejects an absent or foreign candidate during upload and reassignment', async (candidate) => {
    vi.mocked(getCandidateAnalysis).mockResolvedValue(candidate as any);
    const uploaded = await upload(request({
      original_filename: 'entrevista.wav', blob_path: 'stored-audio.wav', candidate_analysis_id: 'candidate',
    }), context);
    expect(uploaded.status).toBe(400);
    expect(createAudioInterview).not.toHaveBeenCalled();
    const assigned = await assign(request({ candidate_analysis_id: 'candidate' }), context);
    expect(assigned.status).toBe(400);
    expect(updateAudioInterview).not.toHaveBeenCalled();
  });

  it('accepts explicit assignment of a candidate from this job on upload and later corrections', async () => {
    expect((await upload(request({
      original_filename: 'entrevista.wav', blob_path: 'stored-audio.wav', candidate_analysis_id: 'candidate',
    }), context)).status).toBe(200);
    expect(createAudioInterview).toHaveBeenCalledWith(expect.objectContaining({ candidate_analysis_id: 'candidate', match_method: 'manual' }));
    expect((await assign(request({ candidate_analysis_id: 'candidate' }), context)).status).toBe(200);
    expect(updateAudioInterview).toHaveBeenCalledWith('audio', { candidate_analysis_id: 'candidate', match_method: 'manual' });
  });

  it('requires an explicit unlink and does not silently unlink a malformed request', async () => {
    expect((await assign(request({}), context)).status).toBe(400);
    expect((await assign(request(null), context)).status).toBe(400);
    expect(updateAudioInterview).not.toHaveBeenCalled();
    expect((await assign(request({ candidate_analysis_id: null }), context)).status).toBe(200);
    expect(updateAudioInterview).toHaveBeenCalledExactlyOnceWith('audio', { candidate_analysis_id: '__unlinked__', match_method: 'manual' });
    expect(getCandidateAnalysis).not.toHaveBeenCalled();
  });

  it('does not allow updating an interview from another job', async () => {
    vi.mocked(getAudioInterview).mockResolvedValue({ id: 'audio', job_id: 'another-job' } as any);
    expect((await assign(request({ candidate_analysis_id: 'candidate' }), context)).status).toBe(404);
    expect(updateAudioInterview).not.toHaveBeenCalled();
    expect(getCandidateAnalysis).not.toHaveBeenCalled();
  });
});
