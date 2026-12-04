import { NextRequest, NextResponse } from 'next/server';
import { checkRequestAuth } from '@/lib/auth/session';
import { getJob, listAnalysesByJob, listDocumentsByJob } from '@/lib/db';
import { generateRankingCsv } from '@/lib/export/csv';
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

  const allRanked = analyses.map((a) => ({
    analysis: a,
    document: docMap.get(a.document_id),
  }));

  const csvContent = generateRankingCsv(allRanked);
  const cleanTitle = removeDiacritics(job.title).replace(/[^a-zA-Z0-9]/g, '_');
  const filename = `Ranking_${cleanTitle || 'Proceso'}.csv`;

  return new NextResponse(csvContent, {
    headers: {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="${filename}"`,
    },
  });
}
