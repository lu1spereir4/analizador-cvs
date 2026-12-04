import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { POST as retry } from '@/app/api/jobs/[jobId]/retry-failed/route';
import { GET as status } from '@/app/api/jobs/[jobId]/status/route';
import { checkRequestAuth } from '@/lib/auth/session';
import { executeJobAnalysis, isJobProcessing } from '@/lib/analysis/workflow';
import { getJob, getLatestAnalysisRun, listDocumentsByJob } from '@/lib/db';

vi.mock('@/lib/auth/session', () => ({ checkRequestAuth: vi.fn() }));
vi.mock('@/lib/analysis/workflow', () => ({ executeJobAnalysis: vi.fn(async () => {}), isJobProcessing: vi.fn() }));
vi.mock('@/lib/db', () => ({ getJob: vi.fn(), getLatestAnalysisRun: vi.fn(), listDocumentsByJob: vi.fn() }));

const context = { params: Promise.resolve({ jobId: 'job' }) };
const request = () => new NextRequest('http://localhost/api/jobs/job/retry-failed', { method: 'POST' });

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(checkRequestAuth).mockResolvedValue(true);
  vi.mocked(isJobProcessing).mockReturnValue(false);
  vi.mocked(getJob).mockResolvedValue({ id: 'job', structured_profile: {} } as any);
  vi.mocked(getLatestAnalysisRun).mockResolvedValue({
    id: 'run', status: 'processing', document_ids: ['selected'], started_at: new Date().toISOString(),
  } as any);
  vi.mocked(listDocumentsByJob).mockResolvedValue([
    { id: 'selected', status: 'retrying' },
    { id: 'outside', status: 'failed' },
  ] as any);
});

describe('Retry and progress boundaries', () => {
  it('resumes interrupted retries within the saved run scope, leaving other failed CVs out', async () => {
    const response = await retry(request(), context);
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ requeuedCount: 1 });
    expect(executeJobAnalysis).toHaveBeenCalledExactlyOnceWith('job', ['selected']);
  });

  it('does not start another retry while the analysis worker owns the job', async () => {
    vi.mocked(isJobProcessing).mockReturnValue(true);
    expect((await retry(request(), context)).status).toBe(409);
    expect(executeJobAnalysis).not.toHaveBeenCalled();
  });

  it('does not retry failed documents outside a completed scoped run', async () => {
    vi.mocked(listDocumentsByJob).mockResolvedValue([
      { id: 'selected', status: 'completed' }, { id: 'outside', status: 'failed' },
    ] as any);
    expect((await retry(request(), context)).status).toBe(200);
    expect(executeJobAnalysis).not.toHaveBeenCalled();
  });

  it.each(['processing', 'partial_failure'])('never reports an unfinished retry as completed when the run is %s', async (runStatus) => {
    vi.mocked(getLatestAnalysisRun).mockResolvedValue({ id: 'run', status: runStatus, document_ids: ['selected', 'done'] } as any);
    vi.mocked(listDocumentsByJob).mockResolvedValue([
      { id: 'selected', status: 'retrying' }, { id: 'done', status: 'completed' }, { id: 'outside', status: 'failed' },
    ] as any);
    const response = await status(request(), context);
    expect(await response.json()).toMatchObject({
      status: runStatus, totalDocuments: 2, completedDocuments: 1, retryingDocuments: 1, failedDocuments: 0,
    });
  });

  it('rejects unauthenticated polling and retries before reading candidate data', async () => {
    vi.mocked(checkRequestAuth).mockResolvedValue(false);
    expect((await retry(request(), context)).status).toBe(401);
    expect((await status(request(), context)).status).toBe(401);
    expect(listDocumentsByJob).not.toHaveBeenCalled();
    expect(executeJobAnalysis).not.toHaveBeenCalled();
  });
});
