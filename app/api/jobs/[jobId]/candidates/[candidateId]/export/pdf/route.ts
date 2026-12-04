import { NextRequest, NextResponse } from 'next/server';
import { checkRequestAuth } from '@/lib/auth/session';
import {
  getJob,
  getCandidateAnalysis,
  listAnalysesByJob,
  listDocumentsByJob,
  listAudioInterviewsByJob,
} from '@/lib/db';
import { buildBidirectionalAudioLinks } from '@/lib/analysis/audioMatching';
import { generateCandidateOnePagerPdf } from '@/lib/export/pdf';

interface RouteContext {
  params: Promise<{ jobId: string; candidateId: string }>;
}

export async function GET(req: NextRequest, context: RouteContext) {
  const authed = await checkRequestAuth(req);
  if (!authed) {
    return NextResponse.json({ error: 'No autorizado' }, { status: 401 });
  }

  const { jobId, candidateId } = await context.params;
  const [job, candidate, analyses, documents, interviews] = await Promise.all([
    getJob(jobId),
    getCandidateAnalysis(candidateId),
    listAnalysesByJob(jobId),
    listDocumentsByJob(jobId),
    listAudioInterviewsByJob(jobId),
  ]);

  if (!job || !candidate || candidate.job_id !== jobId) {
    return NextResponse.json({ error: 'Candidato o proceso no encontrado' }, { status: 404 });
  }

  const docMap = new Map(documents.map((d) => [d.id, d]));
  const { candidateToAudioMap } = buildBidirectionalAudioLinks({
    analyses,
    interviews,
    docMap,
  });

  const linkedAudio = candidateToAudioMap.get(candidate.id) || null;
  const pdfBuffer = generateCandidateOnePagerPdf({
    job,
    candidate,
    linkedAudio,
    interviewGuide: candidate.interview_guide || candidate.criterion_evaluation?.interviewGuide || null,
  });

  const safeName = (candidate.candidate_profile?.fullName || 'Candidato')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9]+/g, '_')
    .replace(/^_|_$/g, '');

  const filename = `Informe_Ejecutivo_${safeName || 'Candidato'}.pdf`;

  return new NextResponse(new Uint8Array(pdfBuffer), {
    headers: {
      'Content-Type': 'application/pdf',
      'Content-Disposition': `attachment; filename="${filename}"`,
      'Cache-Control': 'no-store',
    },
  });
}
