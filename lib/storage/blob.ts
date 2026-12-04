import { BlobNotFoundError, del, get, head, put } from '@vercel/blob';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import {
  AUDIO_UPLOAD_LIMIT_BYTES,
  getUploadExtension,
  getUploadMimeType,
  type UploadKind,
} from './upload';

const LOCAL_STORAGE_DIR = path.join(process.cwd(), '.data', 'uploads');
const PRIVATE_BLOB_SUFFIX = '.private.blob.vercel-storage.com';

export function getBlobToken(): string | undefined {
  const token = process.env.BLOB_READ_WRITE_TOKEN?.trim();
  if (!token && process.env.NODE_ENV === 'production') {
    throw new Error('BLOB_READ_WRITE_TOKEN is required in production');
  }
  return token || undefined;
}

export function getUploadSizeLimit(kind: UploadKind): number {
  if (kind === 'audio') return AUDIO_UPLOAD_LIMIT_BYTES;

  const configured = Number(process.env.MAX_FILE_SIZE_MB);
  return (Number.isFinite(configured) && configured > 0 ? configured : 50) * 1024 * 1024;
}

export function isAllowedBlobUrl(input: string): boolean {
  try {
    const url = new URL(input);
    return url.protocol === 'https:' && !url.username && !url.password && !url.port && (
      url.hostname === 'blob.vercel-storage.com' || url.hostname.endsWith('.blob.vercel-storage.com')
    );
  } catch {
    return false;
  }
}

function isPrivateBlobUrl(input: string): boolean {
  return isAllowedBlobUrl(input) && new URL(input).hostname.endsWith(PRIVATE_BLOB_SUFFIX);
}

function isLocalFilename(filename: string): boolean {
  return /^[a-zA-Z0-9._-]+$/.test(filename) && filename !== '.' && filename !== '..';
}

function isBlobPathname(pathname: string): boolean {
  return /^(cvs|audio)\/(?!\/)/.test(pathname) && !pathname.split('/').some((part) => part === '..');
}

export function inferMimeTypeFromFilename(filename: string): string {
  const mimeType = getUploadMimeType(filename, 'cvs') || getUploadMimeType(filename, 'audio');
  if (mimeType === 'text/plain') return 'text/plain; charset=utf-8';
  return mimeType || 'application/octet-stream';
}

export async function saveFileBuffer(
  filename: string,
  buffer: Buffer,
  contentType: string,
): Promise<{ path: string; url: string }> {
  const token = getBlobToken();
  if (token) {
    const blob = await put(`cvs/${randomUUID()}${getUploadExtension(filename)}`, buffer, {
      access: 'private',
      contentType,
      cacheControlMaxAge: 60,
      token,
    });
    return { path: blob.pathname, url: blob.url };
  }

  await fs.mkdir(LOCAL_STORAGE_DIR, { recursive: true });
  const safeFilename = `${randomUUID()}${getUploadExtension(filename)}`;
  await fs.writeFile(path.join(LOCAL_STORAGE_DIR, safeFilename), buffer);
  return { path: safeFilename, url: `/api/upload/file?name=${encodeURIComponent(safeFilename)}` };
}

export async function getUploadedFileSize(
  pathname: string,
  jobId: string,
  kind: UploadKind,
  mimeType: string,
): Promise<number | null> {
  if (getUploadMimeType(pathname, kind) !== mimeType) return null;

  const token = getBlobToken();
  if (token) {
    if (path.posix.dirname(pathname) !== `${kind}/${jobId}` || !isBlobPathname(pathname)) {
      return null;
    }
    try {
      const details = await head(pathname, { token });
      return isPrivateBlobUrl(details.url) && details.pathname === pathname ? details.size : null;
    } catch (error) {
      if (error instanceof BlobNotFoundError) return null;
      throw error;
    }
  }

  if (!isLocalFilename(pathname)) return null;
  const details = await fs.stat(path.join(LOCAL_STORAGE_DIR, pathname)).catch(() => null);
  return details?.isFile() ? details.size : null;
}

function localFileResponse(buffer: Buffer, range?: string): Response {
  if (!range) {
    return new Response(new Uint8Array(buffer), {
      headers: { 'Accept-Ranges': 'bytes', 'Content-Length': String(buffer.length) },
    });
  }

  const requested = /^bytes=(\d*)-(\d*)$/.exec(range);
  if (requested) {
    const [, first, last] = requested;
    const start = first ? Number(first) : Math.max(0, buffer.length - Number(last));
    const end = first && last ? Math.min(Number(last), buffer.length - 1) : buffer.length - 1;
    if (start <= end && start < buffer.length) {
      return new Response(new Uint8Array(buffer.subarray(start, end + 1)), {
        status: 206,
        headers: {
          'Accept-Ranges': 'bytes',
          'Content-Length': String(end - start + 1),
          'Content-Range': `bytes ${start}-${end}/${buffer.length}`,
        },
      });
    }
  }

  return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${buffer.length}` } });
}

export async function getFileResponse(blobPathOrUrl: string, range?: string): Promise<Response> {
  const headers: Record<string, string> = { 'Accept-Encoding': 'identity' };
  if (range) headers.Range = range;
  if (URL.canParse(blobPathOrUrl)) {
    if (!isAllowedBlobUrl(blobPathOrUrl)) {
      throw new Error('Forbidden remote URL host for storage fetch');
    }
    if (!isPrivateBlobUrl(blobPathOrUrl)) {
      return fetch(blobPathOrUrl, { headers, redirect: 'error' });
    }
    // Older records stored complete URLs. Resolve only the pathname against the configured store.
    blobPathOrUrl = decodeURIComponent(new URL(blobPathOrUrl).pathname.slice(1));
  }

  if (isBlobPathname(blobPathOrUrl)) {
    const token = getBlobToken();
    const result = await get(blobPathOrUrl, { access: 'private', token, headers });
    if (!result || !result.stream) return new Response(null, { status: 404 });
    const status = result.headers.has('Content-Range') ? 206 : 200;
    const responseHeaders = new Headers();
    result.headers.forEach((value, key) => responseHeaders.set(key, value));
    return new Response(result.stream, { status, headers: responseHeaders });
  }

  if (!isLocalFilename(blobPathOrUrl)) return new Response(null, { status: 404 });

  const buffer = await fs.readFile(path.join(LOCAL_STORAGE_DIR, blobPathOrUrl));
  return localFileResponse(buffer, range);
}

export async function getFileBuffer(blobPathOrUrl: string): Promise<Buffer> {
  const response = await getFileResponse(blobPathOrUrl);
  if (!response.ok) throw new Error(`Could not read stored file (HTTP ${response.status})`);
  return Buffer.from(await response.arrayBuffer());
}

export async function deleteStoredFile(blobPathOrUrl: string): Promise<void> {
  if (URL.canParse(blobPathOrUrl) || isBlobPathname(blobPathOrUrl)) {
    if (URL.canParse(blobPathOrUrl) && !isAllowedBlobUrl(blobPathOrUrl)) return;
    const token = getBlobToken();
    if (token) await del(blobPathOrUrl, { token });
    return;
  }

  if (isLocalFilename(blobPathOrUrl)) {
    await fs.rm(path.join(LOCAL_STORAGE_DIR, blobPathOrUrl), { force: true });
  }
}
