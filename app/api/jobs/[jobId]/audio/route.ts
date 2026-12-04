import { NextRequest, NextResponse } from 'next/server';
import { checkRequestAuth } from '@/lib/auth/session';
import {
  getJob,
  listAudioInterviewsByJob,
  listAnalysesByJob,
  listDocumentsByJob,
} from '@/lib/db';
import { buildBidirectionalAudioLinks } from '@/lib/analysis/audioMatching';
import { getActiveAudioAnalysisIds } from '@/lib/analysis/audioWorkflow';

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ jobId: string }> }
) {
  const authed = await checkRequestAuth(req);
  if (!authed) {
    return NextResponse.json({ error: 'No autorizado' }, { status: 401 });
  }

  const { jobId } = await params;
  const job = await getJob(jobId);
  if (!job) {
    return NextResponse.json({ error: 'Proceso no encontrado' }, { status: 404 });
  }

  const processingIds = getActiveAudioAnalysisIds(jobId);
  const [interviews, analyses, documents] = await Promise.all([
    listAudioInterviewsByJob(jobId),
    listAnalysesByJob(jobId),
    listDocumentsByJob(jobId),
  ]);
  const docMap = new Map(documents.map((d) => [d.id, d]));

  const { audioToCandidateMap } = buildBidirectionalAudioLinks({
    analyses,
    interviews,
    docMap,
  });

  // Assign dynamic rank for completed candidates + linked CV candidate info
  let rankCounter = 1;
  const ranked = interviews.map((item) => {
    const linkedCandidate = audioToCandidateMap.get(item.id) || null;
    if (item.status === 'completed' && typeof item.interview_score === 'number') {
      return { ...item, rank: rankCounter++, linkedCandidate };
    }
    return { ...item, rank: null, linkedCandidate };
  });

  const availableCandidates = analyses.map((a) => ({
    id: a.id,
    fullName: a.candidate_profile?.fullName || 'Candidato',
    currentRole: a.candidate_profile?.currentRole || null,
    rank: a.rank,
    score: Number(a.score),
  }));

  return NextResponse.json(
    { interviews: ranked, availableCandidates, processingIds },
    { headers: { 'Cache-Control': 'private, no-store' } }
  );
}
