import { NextRequest, NextResponse } from 'next/server';
import { checkRequestAuth } from '@/lib/auth/session';
import {
  getJob,
  listAnalysesByJob,
  listDocumentsByJob,
  listAudioInterviewsByJob,
} from '@/lib/db';
import { buildBidirectionalAudioLinks } from '@/lib/analysis/audioMatching';
import { generateTopCandidatesExecutivePdf } from '@/lib/export/pdf';

interface RouteContext {
  params: Promise<{ jobId: string }>;
}

export async function GET(req: NextRequest, context: RouteContext) {
  const authed = await checkRequestAuth(req);
  if (!authed) {
    return NextResponse.json({ error: 'No autorizado' }, { status: 401 });
  }

  const { jobId } = await context.params;
  const [job, analyses, documents, interviews] = await Promise.all([
    getJob(jobId),
    listAnalysesByJob(jobId),
    listDocumentsByJob(jobId),
    listAudioInterviewsByJob(jobId),
  ]);

  if (!job) {
    return NextResponse.json({ error: 'Proceso no encontrado' }, { status: 404 });
  }

  const docMap = new Map(documents.map((d) => [d.id, d]));
  const { candidateToAudioMap } = buildBidirectionalAudioLinks({
    analyses,
    interviews,
    docMap,
  });

  const url = new URL(req.url);
  const idsParam = url.searchParams.get('ids');
  const limitParam = url.searchParams.get('limit');
  const parsedLimit = limitParam ? parseInt(limitParam, 10) : NaN;
  const topCount =
    Number.isFinite(parsedLimit) && parsedLimit >= 1
      ? parsedLimit
      : job.scoring_config?.topCandidatesCount || 10;

  let selectedAnalyses = analyses;
  if (idsParam) {
    const requestedIds = idsParam
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    if (requestedIds.length > 0) {
      const idOrder = new Map(requestedIds.map((id, idx) => [id, idx]));
      selectedAnalyses = analyses
        .filter((a) => idOrder.has(a.id))
        .sort((a, b) => (idOrder.get(a.id) ?? 0) - (idOrder.get(b.id) ?? 0));
    }
  } else {
    selectedAnalyses = analyses.slice(0, topCount);
  }

  const items = selectedAnalyses.map((candidate) => ({
    candidate,
    linkedAudio: candidateToAudioMap.get(candidate.id) || null,
    interviewGuide:
      candidate.interview_guide || candidate.criterion_evaluation?.interviewGuide || null,
  }));

  const pdfBuffer = generateTopCandidatesExecutivePdf({
    job,
    items,
  });

  const safeJobTitle = job.title
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9]+/g, '_')
    .replace(/^_|_$/g, '');

  const filename = `Informe_Ejecutivo_${safeJobTitle || 'Vacante'}.pdf`;

  return new NextResponse(new Uint8Array(pdfBuffer), {
    headers: {
      'Content-Type': 'application/pdf',
      'Content-Disposition': `attachment; filename="${filename}"`,
      'Cache-Control': 'no-store',
    },
  });
}
