import { randomUUID } from 'node:crypto';
import { generateClientTokenFromReadWriteToken } from '@vercel/blob/client';
import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { checkRequestAuth } from '@/lib/auth/session';
import { getJob } from '@/lib/db';
import { getBlobToken, getUploadSizeLimit } from '@/lib/storage/blob';
import { getUploadExtension, getUploadMimeType, type UploadTarget } from '@/lib/storage/upload';

const uploadRequestSchema = z.object({
  jobId: z.string().uuid(),
  kind: z.enum(['cvs', 'audio']),
  filename: z.string().trim().min(1).max(255),
  size: z.number().int().positive(),
});

export async function POST(request: NextRequest) {
  if (!(await checkRequestAuth(request))) {
    return NextResponse.json({ error: 'No autorizado' }, { status: 401 });
  }

  const input = uploadRequestSchema.safeParse(await request.json().catch(() => null));
  if (!input.success) {
    return NextResponse.json({ error: 'Datos de carga inválidos' }, { status: 400 });
  }

  const { jobId, kind, filename, size } = input.data;
  const mimeType = getUploadMimeType(filename, kind);
  if (!mimeType) {
    return NextResponse.json({ error: 'Formato de archivo no soportado' }, { status: 400 });
  }
  if (size > getUploadSizeLimit(kind)) {
    return NextResponse.json({ error: 'El archivo supera el tamaño máximo admitido' }, { status: 413 });
  }
  if (!(await getJob(jobId))) {
    return NextResponse.json({ error: 'Proceso no encontrado' }, { status: 404 });
  }

  try {
    const readWriteToken = getBlobToken();
    if (!readWriteToken) {
      return NextResponse.json<UploadTarget>({ mode: 'local' });
    }

    const pathname = `${kind}/${jobId}/${randomUUID()}${getUploadExtension(filename)}`;
    const token = await generateClientTokenFromReadWriteToken({
      token: readWriteToken,
      pathname,
      allowedContentTypes: [mimeType],
      maximumSizeInBytes: size,
      validUntil: Date.now() + 30 * 60 * 1000,
      cacheControlMaxAge: 60,
    });
    return NextResponse.json<UploadTarget>(
      { mode: 'blob', pathname, token, mimeType },
      { headers: { 'Cache-Control': 'no-store' } },
    );
  } catch (error) {
    console.error('Error generando permiso de carga:', error);
    return NextResponse.json({ error: 'Almacenamiento de archivos no disponible' }, { status: 503 });
  }
}
