import { NextRequest, NextResponse } from 'next/server';
import { buildPreselectionWorkbook, preselectionWorkbookFilename } from '@/lib/export/preselection';
import {
  asPreselectionView, loadAuthorizedJob, loadPreselection, problem, selectedApplicants, type JobContext,
} from '@/lib/preselection/server';

export const runtime = 'nodejs';

export async function GET(req: NextRequest, context: JobContext) {
  const job = await loadAuthorizedJob(req, context);
  if (job instanceof NextResponse) return job;
  const view = await asPreselectionView(job, await loadPreselection(job));
  const selected = selectedApplicants(view);
  if (!selected.length) return problem('Confirma el Top antes de exportar el ranking.', 400);
  const file = await buildPreselectionWorkbook(job.title, selected, view.settings);
  const filename = preselectionWorkbookFilename(job.title, selected.length);
  return new NextResponse(new Uint8Array(file), { headers: {
    'Cache-Control': 'private, no-store',
    'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    'Content-Disposition': `attachment; filename="${filename}"`,
  } });
}
