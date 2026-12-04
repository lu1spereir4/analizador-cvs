import { NextRequest, NextResponse } from 'next/server';
import { checkRequestAuth } from '@/lib/auth/session';
import { listDocumentsByJob, createDocument, findDocumentBySha, getJob } from '@/lib/db';
import { getUploadedFileSize, getUploadSizeLimit } from '@/lib/storage/blob';
import { getUploadMimeType } from '@/lib/storage/upload';

interface RouteContext {
  params: Promise<{ jobId: string }>;
}

export async function GET(req: NextRequest, context: RouteContext) {
  const authed = await checkRequestAuth(req);
  if (!authed) {
    return NextResponse.json({ error: 'No autorizado' }, { status: 401 });
  }

  const { jobId } = await context.params;
  const docs = await listDocumentsByJob(jobId);
  return NextResponse.json({ documents: docs });
}

export async function POST(req: NextRequest, context: RouteContext) {
  const authed = await checkRequestAuth(req);
  if (!authed) {
    return NextResponse.json({ error: 'No autorizado' }, { status: 401 });
  }

  const { jobId } = await context.params;

  try {
    const body = await req.json().catch(() => null);
    const { original_filename, blob_path, sha256 } = body || {};

    if (typeof original_filename !== 'string' || original_filename.length > 255 ||
      typeof blob_path !== 'string' || typeof sha256 !== 'string' || !/^[a-f0-9]{64}$/i.test(sha256)) {
      return NextResponse.json({ error: 'Faltan campos obligatorios del documento' }, { status: 400 });
    }

    const mimeType = getUploadMimeType(original_filename, 'cvs');
    if (!mimeType) {
      return NextResponse.json({ error: 'Formato de documento no soportado' }, { status: 400 });
    }
    if (!(await getJob(jobId))) {
      return NextResponse.json({ error: 'Proceso no encontrado' }, { status: 404 });
    }
    const fileSize = await getUploadedFileSize(blob_path, jobId, 'cvs', mimeType);
    if (!fileSize || fileSize > getUploadSizeLimit('cvs')) {
      return NextResponse.json({ error: 'Documento cargado no válido' }, { status: 400 });
    }

    // Check for SHA-256 duplicate within this job
    const existingSha = await findDocumentBySha(jobId, sha256);
    const isDuplicate = Boolean(existingSha);

    const doc = await createDocument({
      job_id: jobId,
      original_filename,
      blob_path,
      mime_type: mimeType,
      file_size: fileSize,
      sha256,
      status: isDuplicate ? 'duplicate' : 'uploaded',
    });

    return NextResponse.json({
      document: doc,
      isDuplicate,
      message: isDuplicate ? 'Duplicado detectado (mismo hash SHA-256)' : 'Documento registrado con éxito',
    });
  } catch (err: unknown) {
    console.error('Error registering document:', err);
    return NextResponse.json({ error: 'Error al registrar documento' }, { status: 500 });
  }
}
