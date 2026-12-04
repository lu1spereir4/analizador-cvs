import { NextRequest, NextResponse } from 'next/server';
import { checkRequestAuth } from '@/lib/auth/session';
import { getJob, getCandidateAnalysis, createAudioInterview, listAnalysesByJob, listDocumentsByJob } from '@/lib/db';
import { getBlobToken, getUploadedFileSize, getUploadSizeLimit, saveFileBuffer } from '@/lib/storage/blob';
import { getUploadMimeType } from '@/lib/storage/upload';
import { findBestCandidateMatchForAudio } from '@/lib/analysis/audioMatching';

export const maxDuration = 300; // 5 mins

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ jobId: string }> }
) {
  const authed = await checkRequestAuth(req);
  if (!authed) {
    return NextResponse.json({ error: 'No autorizado' }, { status: 401 });
  }

  const { jobId } = await params;
  const job = await getJob(jobId);
  if (!job) {
    return NextResponse.json({ error: 'Proceso no encontrado' }, { status: 404 });
  }

  try {
    const contentType = req.headers.get('content-type') || '';

    let filename = '';
    let blobPath = '';
    let fileSize = 0;
    let explicitCandidateId: string | null = null;

    if (contentType.includes('application/json')) {
      const body = await req.json().catch(() => null);
      filename = typeof body?.original_filename === 'string' ? body.original_filename : '';
      blobPath = typeof body?.blob_path === 'string' ? body.blob_path : '';
      explicitCandidateId = typeof body?.candidate_analysis_id === 'string' ? body.candidate_analysis_id : null;

      if (!filename || filename.length > 255 || !blobPath) {
        return NextResponse.json(
          { error: 'Datos incompletos para registrar la grabación de audio' },
          { status: 400 }
        );
      }
      const mimeType = getUploadMimeType(filename, 'audio');
      if (mimeType) fileSize = await getUploadedFileSize(blobPath, jobId, 'audio', mimeType) ?? 0;
    } else {
      if (process.env.NODE_ENV === 'production' || getBlobToken()) {
        return NextResponse.json({ error: 'Use la carga directa a almacenamiento' }, { status: 405 });
      }
      const formData = await req.formData();
      const file = formData.get('file');
      const candField = formData.get('candidate_analysis_id');
      if (typeof candField === 'string' && candField.trim()) {
        explicitCandidateId = candField.trim();
      }

      if (!(file instanceof File)) {
        return NextResponse.json({ error: 'No se envió ningún archivo de audio' }, { status: 400 });
      }

      filename = file.name;
      fileSize = file.size;

      const mimeType = getUploadMimeType(filename, 'audio');
      if (mimeType && fileSize && fileSize <= getUploadSizeLimit('audio')) {
        const storageResult = await saveFileBuffer(filename, Buffer.from(await file.arrayBuffer()), mimeType);
        blobPath = storageResult.path;
      }
    }

    const mimeType = getUploadMimeType(filename, 'audio');
    if (!mimeType) {
      return NextResponse.json({ error: 'Formato de audio no soportado' }, { status: 400 });
    }
    if (!blobPath || !fileSize || fileSize > getUploadSizeLimit('audio')) {
      return NextResponse.json({ error: 'Grabación cargada no válida' }, { status: 400 });
    }

    if (explicitCandidateId) {
      const candidate = await getCandidateAnalysis(explicitCandidateId);
      if (!candidate || candidate.job_id !== jobId) {
        return NextResponse.json({ error: 'El candidato no pertenece a esta vacante.' }, { status: 400 });
      }
    }

    // Attempt initial automatic link by filename if not explicitly provided
    let linkedId: string | null = explicitCandidateId;
    let matchMethod: 'auto' | 'manual' | null = explicitCandidateId ? 'manual' : null;

    if (!linkedId) {
      const analyses = await listAnalysesByJob(jobId);
      const documents = await listDocumentsByJob(jobId);
      const docMap = new Map(documents.map((d) => [d.id, d]));
      const tempInterview = {
        id: 'temp',
        job_id: jobId,
        original_filename: filename,
        blob_path: blobPath,
        mime_type: mimeType,
        file_size: fileSize,
        status: 'uploaded' as const,
        pauta_text: null,
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      };
      const match = findBestCandidateMatchForAudio(tempInterview, analyses, docMap);
      if (match) {
        linkedId = match.candidate.id;
        matchMethod = 'auto';
      }
    }

    const record = await createAudioInterview({
      job_id: jobId,
      original_filename: filename,
      blob_path: blobPath,
      mime_type: mimeType,
      file_size: fileSize,
      status: 'uploaded',
      pauta_text: null,
      candidate_analysis_id: linkedId,
      match_method: matchMethod,
    });

    return NextResponse.json({ success: true, interview: record });
  } catch (err: unknown) {
    console.error('[Audio Upload Error]:', err);
    return NextResponse.json(
      { error: 'Error al guardar la grabación de audio' },
      { status: 500 }
    );
  }
}
