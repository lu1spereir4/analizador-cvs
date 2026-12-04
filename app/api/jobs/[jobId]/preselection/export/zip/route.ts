import { Readable } from 'node:stream';
import archiver from 'archiver';
import { NextRequest, NextResponse } from 'next/server';
import { listDocumentsByJob } from '@/lib/db';
import { buildPreselectionWorkbook, preselectionWorkbookFilename } from '@/lib/export/preselection';
import { getFileResponse } from '@/lib/storage/blob';
import {
  asPreselectionView, loadAuthorizedJob, loadPreselection, problem, requirePreselectionVersion, selectedApplicants, type JobContext,
} from '@/lib/preselection/server';

export const runtime = 'nodejs';

export async function GET(req: NextRequest, context: JobContext) {
  const job = await loadAuthorizedJob(req, context);
  if (job instanceof NextResponse) return job;
  const state = await loadPreselection(job);
  const versionError = requirePreselectionVersion(req, state.version);
  if (versionError) return versionError;
  const view = await asPreselectionView(job, state);
  const selected = selectedApplicants(view);
  if (!selected.some(({ documentName }) => documentName)) return problem('Vincula al menos un CV de la selección.', 400);

  const documents = new Map((await listDocumentsByJob(job.id)).map((document) => [document.id, document]));
  const workbook = await buildPreselectionWorkbook(job.title, selected, view.settings);
  const filename = preselectionWorkbookFilename(job.title, selected.length);
  const archive = archiver('zip', { store: true });
  const stream = Readable.toWeb(archive) as ReadableStream<Uint8Array>;

  void (async () => {
    archive.append(workbook, { name: filename });
    const missing: string[] = [];
    for (const [index, applicant] of selected.entries()) {
      if (archive.destroyed) return;
      const document = applicant.documentId ? documents.get(applicant.documentId) : undefined;
      const rank = String(index + 1).padStart(2, '0');
      if (!document) {
        missing.push(`${rank}. ${applicant.name} (CV pendiente de vincular)`);
        continue;
      }
      const response = await getFileResponse(document.blob_path).catch(() => null);
      if (!response?.ok || !response.body) {
        missing.push(`${rank}. ${applicant.name} (CV no disponible en almacenamiento)`);
        continue;
      }
      const safeName = (document.normalized_filename ?? document.original_filename)
        .replace(/[\\/\p{C}:*?"<>|]/gu, '_').slice(0, 200);
      const input = Readable.fromWeb(response.body as Parameters<typeof Readable.fromWeb>[0]);
      const entry = `${rank}_${safeName}`;
      // Keep one retrieved CV active at a time, so large shortlists stream with bounded memory.
      const appended = new Promise<void>((resolve, reject) => {
        function onEntry(queued: { name: string }) {
          if (queued.name === entry) {
            cleanup();
            resolve();
          }
        }
        function onAbort(error: Error) {
          cleanup();
          input.destroy();
          reject(error);
        }
        function onClose() { onAbort(new Error('Descarga cancelada')); }
        function cleanup() {
          archive.off('entry', onEntry);
          archive.off('error', onAbort);
          archive.off('close', onClose);
          input.off('error', onAbort);
        }
        archive.on('entry', onEntry);
        archive.once('error', onAbort);
        archive.once('close', onClose);
        input.once('error', onAbort);
        archive.append(input, { name: entry });
      });
      await appended;
    }
    if (missing.length) archive.append(missing.join('\n'), { name: 'CV_pendientes.txt' });
    await archive.finalize();
  })().catch((error: unknown) => {
    if (!archive.destroyed) archive.destroy(error instanceof Error ? error : new Error('Error creando ZIP'));
  });

  return new NextResponse(stream, { headers: {
    'Cache-Control': 'private, no-store',
    'Content-Type': 'application/zip',
    'Content-Disposition': `attachment; filename="${filename.replace(/\.xlsx$/, '.zip')}"`,
  } });
}
