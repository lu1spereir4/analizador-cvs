import { NextRequest, NextResponse } from 'next/server';
import { checkRequestAuth } from '@/lib/auth/session';
import { getAudioInterview, getJob } from '@/lib/db';
import {
  getActiveAudioAnalysisIds,
  isAudioAnalysisInterrupted,
  queueAudioAnalysis,
} from '@/lib/analysis/audioWorkflow';

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ jobId: string; audioId: string }> }
) {
  if (!(await checkRequestAuth(req))) {
    return NextResponse.json({ error: 'No autorizado' }, { status: 401 });
  }

  const { jobId, audioId } = await params;
  const job = await getJob(jobId);
  if (!job) {
    return NextResponse.json({ error: 'Proceso no encontrado' }, { status: 404 });
  }

  const interview = await getAudioInterview(audioId);
  if (!interview || interview.job_id !== jobId) {
    return NextResponse.json({ error: 'Entrevista de audio no encontrada' }, { status: 404 });
  }

  if (getActiveAudioAnalysisIds(jobId).includes(audioId)) {
    return NextResponse.json({ success: true, processingIds: [audioId] }, { status: 202 });
  }
  if (
    (interview.status === 'transcribing' || interview.status === 'analyzing') &&
    !isAudioAnalysisInterrupted(interview)
  ) {
    return NextResponse.json(
      { error: 'La entrevista sigue en procesamiento. Vuelve a consultar en unos minutos.' },
      { status: 409 }
    );
  }

  const processingIds = queueAudioAnalysis(job, [audioId]);
  return NextResponse.json({ success: true, processingIds }, { status: 202 });
}
