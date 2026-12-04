import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { attachPreselectionDocument } from '@/lib/db';
import {
  asPreselectionView, idSchema, json, loadAuthorizedJob, loadPreselection, problem, type JobContext,
} from '@/lib/preselection/server';
import { getUploadedFileSize, getUploadSizeLimit } from '@/lib/storage/blob';
import { getUploadMimeType } from '@/lib/storage/upload';

const attachmentSchema = z.union([
  z.object({ applicantId: idSchema, documentId: idSchema }),
  z.object({
    applicantId: idSchema,
    original_filename: z.string().trim().min(1).max(255),
    blob_path: z.string().min(1).max(1024),
    sha256: z.string().regex(/^[a-f0-9]{64}$/i).transform((value) => value.toLowerCase()),
  }),
]);

const errors = {
  applicant_not_found: [404, 'Postulación no encontrada.'],
  job_not_found: [404, 'Proceso no encontrado.'],
  not_selected: [409, 'Confirma primero la postulación dentro del Top.'],
  already_linked: [409, 'La postulación ya tiene un CV vinculado.'],
  document_not_found: [404, 'El CV no está disponible en esta vacante.'],
  document_linked: [409, 'Este CV ya se vinculó a otra postulación de la vacante.'],
} as const;

export const runtime = 'nodejs';

export async function POST(req: NextRequest, context: JobContext) {
  const job = await loadAuthorizedJob(req, context);
  if (job instanceof NextResponse) return job;
  const input = attachmentSchema.safeParse(await req.json().catch(() => null));
  if (!input.success) return problem('Faltan los datos del CV o de la postulación.', 400);

  const { applicantId } = input.data;
  const { data } = await loadPreselection(job);
  if (!data.selectedIds.includes(applicantId)) {
    return problem('Confirma la postulación dentro del Top de rentas elegibles.', 409);
  }
  let attachment;
  if ('documentId' in input.data) {
    attachment = await attachPreselectionDocument(job.id, applicantId, { documentId: input.data.documentId });
  } else {
    const { original_filename, sha256, blob_path } = input.data;
    const mime_type = getUploadMimeType(original_filename, 'cvs');
    if (!mime_type) return problem('Formato de CV no soportado.', 400);
    const file_size = await getUploadedFileSize(blob_path, job.id, 'cvs', mime_type);
    if (!file_size || file_size > getUploadSizeLimit('cvs')) return problem('El CV cargado no es válido.', 400);
    attachment = await attachPreselectionDocument(job.id, applicantId, {
      original_filename, sha256, blob_path, mime_type, file_size,
    });
  }

  if (attachment.status !== 'attached') {
    const [status, error] = errors[attachment.status];
    return problem(error, status);
  }
  return json({ view: await asPreselectionView(job, attachment.state), document: attachment.document },
    attachment.createdDocument ? 201 : 200);
}
