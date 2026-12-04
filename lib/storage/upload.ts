export type UploadKind = 'cvs' | 'audio';

const DOCUMENT_MIME_TYPES: Record<string, string> = {
  '.pdf': 'application/pdf',
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.doc': 'application/msword',
  '.txt': 'text/plain',
  '.rtf': 'application/rtf',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
};

const AUDIO_MIME_TYPES: Record<string, string> = {
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.m4a': 'audio/mp4',
  '.mp4': 'audio/mp4',
  '.ogg': 'audio/ogg',
  '.webm': 'audio/webm',
  '.aac': 'audio/aac',
  '.flac': 'audio/flac',
};

export const AUDIO_UPLOAD_LIMIT_BYTES = 200 * 1024 * 1024;

export function getUploadExtension(filename: string): string {
  return filename.match(/\.[a-z0-9]+$/i)?.[0].toLowerCase() || '';
}

export function getUploadMimeType(filename: string, kind: UploadKind): string | undefined {
  const mimeTypes = kind === 'audio' ? AUDIO_MIME_TYPES : DOCUMENT_MIME_TYPES;
  return mimeTypes[getUploadExtension(filename)];
}

export type UploadTarget =
  | { mode: 'local' }
  | { mode: 'blob'; pathname: string; token: string; mimeType: string };
