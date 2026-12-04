import { NextRequest, NextResponse } from 'next/server';
import { checkRequestAuth } from '@/lib/auth/session';
import { getJob, listAnalysesByJob, listDocumentsByJob } from '@/lib/db';
import { generateCandidatesExcel } from '@/lib/export/excel';
import { removeDiacritics } from '@/lib/export/filename';
import { loadPreselection } from '@/lib/preselection/server';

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

  const [analyses, documents, preselection] = await Promise.all([
    listAnalysesByJob(jobId), listDocumentsByJob(jobId), loadPreselection(job),
  ]);
  const docMap = new Map(documents.map((d) => [d.id, d]));
  const applicantsByDocument = new Map(preselection?.data.applicants.flatMap((applicant) =>
    applicant.documentId ? [[applicant.documentId, applicant] as const] : []) ?? []);

  if (analyses.length === 0) {
    return NextResponse.json({ error: 'No hay candidatos analizados para exportar.' }, { status: 400 });
  }

  const url = new URL(req.url);
  const queryLimit = url.searchParams.get('limit');
  const parsedLimit = queryLimit ? parseInt(queryLimit, 10) : NaN;
  const topCount =
    Number.isFinite(parsedLimit) && parsedLimit >= 1
      ? parsedLimit
      : job.scoring_config?.topCandidatesCount || 10;
  const topOnly = url.searchParams.get('top_only') === 'true';

  let candidateItems = analyses.map((a) => ({
    analysis: a,
    document: docMap.get(a.document_id),
    applicant: applicantsByDocument.get(a.document_id),
  }));

  if (topOnly) {
    candidateItems = candidateItems.filter(
      (item) => item.analysis.rank !== null && item.analysis.rank <= topCount
    );
  }

  try {
    const excelBuffer = await generateCandidatesExcel({
      job,
      candidates: candidateItems,
      topCount,
      budget: preselection?.data.settings.budget ?? null,
    });

    const cleanTitle = removeDiacritics(job.title).replace(/[^a-zA-Z0-9]/g, '_');
    const filename = topOnly
      ? `Top${topCount}_${cleanTitle || 'Proceso'}_Analisis.xlsx`
      : `${cleanTitle || 'Proceso'}_Candidatos_Analisis.xlsx`;

    return new NextResponse(new Uint8Array(excelBuffer), {
      headers: {
        'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'Content-Disposition': `attachment; filename="${filename}"`,
        'Content-Length': String(excelBuffer.length),
        'Cache-Control': 'no-store',
      },
    });
  } catch (err: unknown) {
    console.error('Error generating Excel export:', err);
    return NextResponse.json({ error: 'Error al generar archivo Excel' }, { status: 500 });
  }
}
