import { NextRequest, NextResponse } from 'next/server';
import { checkRequestAuth } from '@/lib/auth/session';
import { getJob, listAnalysesByJob, listDocumentsByJob } from '@/lib/db';
import { createTop12ZipArchive } from '@/lib/export/zip';
import { removeDiacritics } from '@/lib/export/filename';

interface RouteContext {
  params: Promise<{ jobId: string }>;
}

export async function GET(req: NextRequest, context: RouteContext) {
  const authed = await checkRequestAuth(req);
  if (!authed) {
    return NextResponse.json({ error: 'No autorizado' }, { status: 401 });
  }

  const { jobId } = await context.params;
  const job = await getJob(jobId);
  if (!job) {
    return NextResponse.json({ error: 'Proceso no encontrado' }, { status: 404 });
  }

  const analyses = await listAnalysesByJob(jobId);
  const documents = await listDocumentsByJob(jobId);
  const docMap = new Map(documents.map((d) => [d.id, d]));

  if (analyses.length === 0) {
    return NextResponse.json({ error: 'No hay candidatos analizados para exportar.' }, { status: 400 });
  }

  const allRanked = analyses.map((a) => ({
    analysis: a,
    document: docMap.get(a.document_id),
  }));

  const url = new URL(req.url);
  const queryLimit = url.searchParams.get('limit');
  const parsedLimit = queryLimit ? parseInt(queryLimit, 10) : NaN;
  const topCount =
    Number.isFinite(parsedLimit) && parsedLimit >= 1
      ? parsedLimit
      : job.scoring_config?.topCandidatesCount || 10;

  const topCandidates = allRanked
    .filter((item) => item.analysis.rank !== null && item.analysis.rank <= topCount && item.document)
    .map((item) => ({
      analysis: item.analysis,
      document: item.document!,
    }));

  try {
    const zipBuffer = await createTop12ZipArchive({
      job,
      topCandidates,
      allRankedCandidates: allRanked,
    });

    const cleanTitle = removeDiacritics(job.title).replace(/[^a-zA-Z0-9]/g, '_');
    const zipFilename = `Top${topCount}_${cleanTitle || 'Proceso'}.zip`;

    return new NextResponse(new Uint8Array(zipBuffer), {
      headers: {
        'Content-Type': 'application/zip',
        'Content-Disposition': `attachment; filename="${zipFilename}"`,
        'Content-Length': String(zipBuffer.length),
      },
    });
  } catch (err: unknown) {
    console.error('Error creating ZIP export:', err);
    return NextResponse.json({ error: 'Error al generar archivo ZIP' }, { status: 500 });
  }
}
