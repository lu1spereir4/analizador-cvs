import type { DocumentRecord } from '@/lib/db/types';
import { computeFileSha256, uploadCandidateFile } from '@/lib/storage/uploadClient';
import { getUploadMimeType } from '@/lib/storage/upload';
import { jsonRequest, preselectionRequest } from './client';

export interface CvUploadItem {
  id: string;
  file: File;
  phase: 'queued' | 'uploading' | 'uploaded' | 'duplicate' | 'failed';
  sha256?: string;
  blobPath?: string;
  documentId?: string;
  error?: string;
}

interface Registration {
  document: Pick<DocumentRecord, 'id'>;
  isDuplicate: boolean;
}

export async function uploadCvBatch(
  jobId: string,
  items: CvUploadItem[],
  onProgress: (id: string, change: Partial<CvUploadItem>) => void,
  onRegistered: (documentId: string) => void,
) {
  const endpoint = '/api/jobs/' + jobId + '/documents';
  const existing = await preselectionRequest<{ documents: DocumentRecord[] }>(endpoint).catch(() => null);
  const byHash = new Map<string, Promise<Registration>>();
  for (const document of existing?.documents ?? []) {
    if (document.status !== 'duplicate' && document.sha256) {
      byHash.set(document.sha256.toLowerCase(), Promise.resolve({ document, isDuplicate: true }));
    }
  }

  async function uploadItem(item: CvUploadItem) {
    const { id, file } = item;
    onProgress(id, { phase: 'uploading', error: undefined });
    try {
      if (!file.size) throw new Error('El archivo está vacío.');
      if (file.name.length > 255) throw new Error('Acorta el nombre del archivo.');
      if (!getUploadMimeType(file.name, 'cvs')) throw new Error('Formato de CV no compatible.');
      const sha256 = item.sha256 ?? await computeFileSha256(file);
      onProgress(id, { sha256 });
      let registration = byHash.get(sha256);
      const alreadyInBatch = !!registration;
      if (!registration) {
        registration = (async () => {
          const blobPath = item.blobPath ?? await uploadCandidateFile(jobId, file, 'cvs');
          onProgress(id, { blobPath });
          return preselectionRequest<Registration>(endpoint, jsonRequest('POST', {
            original_filename: file.name, blob_path: blobPath, sha256,
          }));
        })();
        byHash.set(sha256, registration);
      }
      const { document, isDuplicate } = await registration;
      onRegistered(document.id);
      onProgress(id, { documentId: document.id, phase: alreadyInBatch || isDuplicate ? 'duplicate' : 'uploaded' });
    } catch (error) {
      onProgress(id, { phase: 'failed', error: error instanceof Error ? error.message : 'No se pudo cargar el archivo.' });
    }
  }

  let next = 0;
  const workers = Array.from({ length: Math.min(3, items.length) }, async () => {
    for (let index = next++; index < items.length; index = next++) await uploadItem(items[index]);
  });
  await Promise.all(workers);
}
