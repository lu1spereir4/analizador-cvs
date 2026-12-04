import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { checkRequestAuth } from '@/lib/auth/session';
import { getAudioInterview, getDocument } from '@/lib/db';
import { getBlobToken, getFileResponse, getUploadSizeLimit, inferMimeTypeFromFilename, saveFileBuffer } from '@/lib/storage/blob';
import { getUploadMimeType } from '@/lib/storage/upload';

const storageRecordId = z.string().uuid();

export async function GET(req: NextRequest) {
  if (!(await checkRequestAuth(req))) {
    return NextResponse.json({ error: 'No autorizado' }, { status: 401 });
  }

  const { searchParams } = req.nextUrl;
  const documentId = searchParams.get('documentId');
  const audioId = searchParams.get('audioId');
  const localFilename = searchParams.get('name');

  let blobPath: string;
  let originalFilename: string;
  if (documentId || audioId) {
    if (!storageRecordId.safeParse(documentId || audioId).success) {
      return NextResponse.json({ error: 'Identificador de archivo inválido' }, { status: 400 });
    }
    const record = documentId ? await getDocument(documentId) : await getAudioInterview(audioId!);
    if (!record) {
      return NextResponse.json({ error: 'Archivo no encontrado' }, { status: 404 });
    }
    blobPath = record.blob_path;
    originalFilename = record.original_filename;
  } else if (process.env.NODE_ENV !== 'production' && localFilename && /^[a-zA-Z0-9._-]+$/.test(localFilename)) {
    blobPath = localFilename;
    originalFilename = localFilename;
  } else {
    return NextResponse.json({ error: 'Archivo no especificado' }, { status: 400 });
  }

  try {
    const range = req.headers.get('Range');
    const response = await getFileResponse(blobPath, range || undefined);
    if (!response.ok && response.status !== 416) {
      return NextResponse.json({ error: 'No se pudo leer el archivo' }, { status: 404 });
    }

    const mimeType = inferMimeTypeFromFilename(originalFilename);
    const encodedFilename = encodeURIComponent(originalFilename).replace(/['()*]/g, (character) =>
      `%${character.charCodeAt(0).toString(16).toUpperCase()}`,
    );
    const headers = new Headers({
      'Content-Type': mimeType,
      'Content-Disposition': `inline; filename*=UTF-8''${encodedFilename}`,
      'Cache-Control': 'private, no-store',
      'X-Content-Type-Options': 'nosniff',
    });
    for (const name of ['Accept-Ranges', 'Content-Range', 'Content-Length']) {
      const value = response.headers.get(name);
      if (value) headers.set(name, value);
    }
    return new NextResponse(response.body, { status: response.status, headers });
  } catch (error) {
    console.error('Error leyendo archivo almacenado:', error);
    return NextResponse.json({ error: 'No se pudo leer el archivo' }, { status: 404 });
  }
}

export async function POST(req: NextRequest) {
  if (!(await checkRequestAuth(req))) {
    return NextResponse.json({ error: 'No autorizado' }, { status: 401 });
  }
  if (process.env.NODE_ENV === 'production' || getBlobToken()) {
    return NextResponse.json({ error: 'Use la carga directa a almacenamiento' }, { status: 405 });
  }

  try {
    const formData = await req.formData();
    const file = formData.get('file');
    if (!(file instanceof File) || !file.size) {
      return NextResponse.json({ error: 'No se envió un archivo válido' }, { status: 400 });
    }

    const audioMimeType = getUploadMimeType(file.name, 'audio');
    const mimeType = audioMimeType || getUploadMimeType(file.name, 'cvs');
    if (!mimeType) {
      return NextResponse.json({ error: 'Formato de archivo no soportado' }, { status: 400 });
    }
    if (file.size > getUploadSizeLimit(audioMimeType ? 'audio' : 'cvs')) {
      return NextResponse.json({ error: 'El archivo supera el tamaño máximo admitido' }, { status: 413 });
    }

    const result = await saveFileBuffer(file.name, Buffer.from(await file.arrayBuffer()), mimeType);
    return NextResponse.json({
      url: result.url,
      pathname: result.path,
      filename: file.name,
      size: file.size,
      mimeType,
    });
  } catch (error) {
    console.error('Error en la carga local:', error);
    return NextResponse.json({ error: 'Error al guardar archivo' }, { status: 500 });
  }
}
