import { NextRequest, NextResponse } from 'next/server';
import { checkRequestAuth } from '@/lib/auth/session';
import {
  getAudioInterview,
  getCandidateAnalysis,
  deleteAudioInterview,
  updateAudioInterview,
  listAudioInterviewsByJob,
  listAnalysesByJob,
  listDocumentsByJob,
} from '@/lib/db';
import { deleteStoredFile } from '@/lib/storage/blob';
import {
  UNLINKED_SENTINEL,
  findBestCandidateMatchForAudio,
} from '@/lib/analysis/audioMatching';

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ jobId: string; audioId: string }> }
) {
  const authed = await checkRequestAuth(req);
  if (!authed) {
    return NextResponse.json({ error: 'No autorizado' }, { status: 401 });
  }

  const { jobId, audioId } = await params;
  const interview = await getAudioInterview(audioId);
  if (!interview || interview.job_id !== jobId) {
    return NextResponse.json({ error: 'Entrevista no encontrada' }, { status: 404 });
  }

  return NextResponse.json({ interview });
}

export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ jobId: string; audioId: string }> }
) {
  const authed = await checkRequestAuth(req);
  if (!authed) {
    return NextResponse.json({ error: 'No autorizado' }, { status: 401 });
  }

  const { jobId, audioId } = await params;
  const interview = await getAudioInterview(audioId);
  if (!interview || interview.job_id !== jobId) {
    return NextResponse.json({ error: 'Entrevista no encontrada' }, { status: 404 });
  }

  const body = await req.json().catch(() => null);
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return NextResponse.json({ error: 'Datos de vinculación inválidos.' }, { status: 400 });
  }

  // Mode 'auto' re-runs fuzzy matching
  if (body.mode === 'auto') {
    const analyses = await listAnalysesByJob(jobId);
    const docs = await listDocumentsByJob(jobId);
    const docMap = new Map(docs.map((d) => [d.id, d]));
    const cleanCopy = { ...interview, candidate_analysis_id: null, match_method: null };
    const match = findBestCandidateMatchForAudio(cleanCopy, analyses, docMap);

    const updated = await updateAudioInterview(audioId, {
      candidate_analysis_id: match ? match.candidate.id : null,
      match_method: match ? 'auto' : null,
    });
    return NextResponse.json({ success: true, interview: updated });
  }

  const rawId = body.candidate_analysis_id;
  if (rawId !== null && typeof rawId !== 'string') {
    return NextResponse.json({ error: 'Indica el candidato o retira explícitamente la vinculación.' }, { status: 400 });
  }
  if (!rawId || rawId === UNLINKED_SENTINEL) {
    const updated = await updateAudioInterview(audioId, {
      candidate_analysis_id: UNLINKED_SENTINEL,
      match_method: 'manual',
    });
    return NextResponse.json({ success: true, interview: updated });
  }

  const candidate = await getCandidateAnalysis(rawId);
  if (!candidate || candidate.job_id !== jobId) {
    return NextResponse.json({ error: 'El candidato no pertenece a esta vacante.' }, { status: 400 });
  }
  const updated = await updateAudioInterview(audioId, {
    candidate_analysis_id: rawId,
    match_method: 'manual',
  });
  return NextResponse.json({ success: true, interview: updated });
}

export async function DELETE(
  req: NextRequest,
  { params }: { params: Promise<{ jobId: string; audioId: string }> }
) {
  const authed = await checkRequestAuth(req);
  if (!authed) {
    return NextResponse.json({ error: 'No autorizado' }, { status: 401 });
  }

  const { jobId, audioId } = await params;
  const interview = await getAudioInterview(audioId);
  if (!interview || interview.job_id !== jobId) {
    return NextResponse.json({ error: 'Entrevista no encontrada' }, { status: 404 });
  }

  if (interview.blob_path) {
    await deleteStoredFile(interview.blob_path);
  }

  await deleteAudioInterview(audioId);

  // Re-rank remaining completed audio interviews
  const remaining = await listAudioInterviewsByJob(jobId);
  let rank = 1;
  for (const item of remaining) {
    if (item.status === 'completed' && typeof item.interview_score === 'number') {
      await updateAudioInterview(item.id, { rank: rank++ });
    }
  }

  return NextResponse.json({ success: true, message: 'Entrevista eliminada' });
}
