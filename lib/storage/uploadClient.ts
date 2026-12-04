import { put } from '@vercel/blob/client';
import type { UploadKind, UploadTarget } from './upload';

export async function computeFileSha256(file: File): Promise<string> {
  const buffer = await file.arrayBuffer();
  const hash = await crypto.subtle.digest('SHA-256', buffer);
  return Array.from(new Uint8Array(hash), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

export async function uploadCandidateFile(jobId: string, file: File, kind: UploadKind): Promise<string> {
  const targetResponse = await fetch('/api/upload/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ jobId, kind, filename: file.name, size: file.size }),
  });
  if (!targetResponse.ok) {
    const result = await targetResponse.json().catch(() => null);
    throw new Error(result?.error || 'No se pudo preparar la carga del archivo');
  }

  const target = await targetResponse.json() as UploadTarget;
  if (target.mode === 'blob') {
    const result = await put(target.pathname, file, {
      access: 'private',
      token: target.token,
      contentType: target.mimeType,
      multipart: file.size > 5 * 1024 * 1024,
    });
    return result.pathname;
  }

  const formData = new FormData();
  formData.append('file', file);
  const uploadResponse = await fetch('/api/upload/file', { method: 'POST', body: formData });
  const result = await uploadResponse.json().catch(() => null);
  if (!uploadResponse.ok) {
    throw new Error(result?.error || 'No se pudo cargar el archivo');
  }
  return result.pathname;
}
