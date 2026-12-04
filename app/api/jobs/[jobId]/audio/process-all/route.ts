import { NextRequest, NextResponse } from 'next/server';
import { checkRequestAuth } from '@/lib/auth/session';
import { getJob, listAudioInterviewsByJob } from '@/lib/db';
import {
  getActiveAudioAnalysisIds,
  isAudioAnalysisInterrupted,
  queueAudioAnalysis,
} from '@/lib/analysis/audioWorkflow';

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ jobId: string }> }
) {
  if (!(await checkRequestAuth(req))) {
    return NextResponse.json({ error: 'No autorizado' }, { status: 401 });
  }

  const { jobId } = await params;
  const job = await getJob(jobId);
  if (!job) {
    return NextResponse.json({ error: 'Proceso no encontrado' }, { status: 404 });
  }

  const body = await req.json().catch(() => null);
  const batchSize = typeof body?.batchSize === 'number' && body.batchSize >= 1
    ? Math.min(10, Math.floor(body.batchSize))
    : undefined;
  const excludedIds = new Set(Array.isArray(body?.excludeIds) ? body.excludeIds : []);
  const interviews = await listAudioInterviewsByJob(jobId);
  const activeIds = new Set(getActiveAudioAnalysisIds(jobId));

  const pending = interviews.filter((interview) =>
    !excludedIds.has(interview.id) &&
    !activeIds.has(interview.id) &&
    (interview.status === 'uploaded' || interview.status === 'failed' ||
      isAudioAnalysisInterrupted(interview))
  );
  queueAudioAnalysis(job, pending.slice(0, batchSize).map((interview) => interview.id));

  const processingIds = getActiveAudioAnalysisIds(jobId);
  return NextResponse.json(
    { success: true, processingIds, remainingCount: Math.max(0, pending.length - (batchSize ?? pending.length)) },
    { status: processingIds.length > 0 ? 202 : 200 }
  );
}
