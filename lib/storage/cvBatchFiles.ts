import type JSZip from 'jszip';
import { getUploadExtension, getUploadMimeType } from './upload';

const MiB = 1024 * 1024;
export const CV_BATCH_LIMITS = {
  files: 200,
  totalBytes: 200 * MiB,
  fileBytes: 50 * MiB,
  archiveBytes: 64 * MiB,
} as const;

interface ArchiveEntry {
  name: string;
  bytes: number;
  crc: number;
  directory: boolean;
}

class BatchLimitError extends Error {}

const crcTable = Uint32Array.from({ length: 256 }, (_, index) => {
  let value = index;
  for (let bit = 0; bit < 8; bit++) value = (value >>> 1) ^ (value & 1 ? 0xedb88320 : 0);
  return value >>> 0;
});

function updateCrc(crc: number, data: Uint8Array): number {
  for (const byte of data) crc = (crc >>> 8) ^ crcTable[(crc ^ byte) & 0xff];
  return crc;
}

function archiveError(detail: string): Error {
  return new Error(`No se pudo abrir el ZIP: ${detail}`);
}

function safePath(name: string): string {
  if (!name || /[\u0000-\u001f\u007f\\]/.test(name) || name.startsWith('/') || /^[a-z]:/i.test(name) ||
    name.split('/').some((part) => part === '..' || part === '.')) {
    throw archiveError('contiene una ruta de archivo no válida.');
  }
  return name;
}

function isMetadata(name: string): boolean {
  return name.split('/').some((part) => part.startsWith('.') || part === '__MACOSX') ||
    name.split('/').pop()?.toLowerCase() === 'cv_pendientes.txt';
}

function safeFilename(name: string): string {
  const basename = name.split('/').pop()!.replace(/[\u202a-\u202e\u2066-\u2069]/g, '').trim();
  const extension = getUploadExtension(basename);
  return basename.length > 255 ? basename.slice(0, 255 - extension.length) + extension : basename;
}

/** Inspect bounds before JSZip can allocate or inflate any file. */
function inspectArchive(data: Uint8Array): ArchiveEntry[] {
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  let end = -1;
  for (let offset = data.length - 22; offset >= Math.max(0, data.length - 65_557); offset--) {
    if (view.getUint32(offset, true) === 0x06054b50 && offset + 22 + view.getUint16(offset + 20, true) === data.length) {
      end = offset;
      break;
    }
  }
  if (end < 0) throw archiveError('el archivo está incompleto o no tiene formato ZIP.');
  const count = view.getUint16(end + 10, true);
  const directorySize = view.getUint32(end + 12, true);
  const directoryOffset = view.getUint32(end + 16, true);
  if (count === 0xffff || directorySize === 0xffffffff || directoryOffset === 0xffffffff ||
    (end >= 20 && view.getUint32(end - 20, true) === 0x07064b50)) {
    throw archiveError('ZIP64 no está admitido. Divide los archivos en ZIP más pequeños.');
  }
  if (view.getUint16(end + 4, true) || view.getUint16(end + 6, true) || view.getUint16(end + 8, true) !== count) {
    throw archiveError('los archivos ZIP divididos en varias partes no están admitidos.');
  }
  if (!count || count > 1_000 || directoryOffset + directorySize !== end) {
    throw archiveError('la estructura del archivo no es válida o contiene demasiadas entradas.');
  }
  const decoder = new TextDecoder();
  const entries: ArchiveEntry[] = [];
  const names = new Set<string>();
  const payloads: Array<[number, number]> = [];
  let totalBytes = 0;
  let offset = directoryOffset;
  for (let index = 0; index < count; index++) {
    if (offset + 46 > end || view.getUint32(offset, true) !== 0x02014b50) throw archiveError('el índice de archivos está dañado.');
    const flags = view.getUint16(offset + 8, true);
    const method = view.getUint16(offset + 10, true);
    const crc = view.getUint32(offset + 16, true);
    const compressed = view.getUint32(offset + 20, true);
    const bytes = view.getUint32(offset + 24, true);
    const nameSize = view.getUint16(offset + 28, true);
    const extraSize = view.getUint16(offset + 30, true);
    const commentSize = view.getUint16(offset + 32, true);
    const local = view.getUint32(offset + 42, true);
    const next = offset + 46 + nameSize + extraSize + commentSize;
    if (next > end) throw archiveError('el índice de archivos está incompleto.');
    if (flags & 0x41) throw archiveError('los archivos cifrados o protegidos con contraseña no están admitidos.');
    if (method !== 0 && method !== 8) throw archiveError('usa una compresión no compatible. Guarda un ZIP estándar.');
    if (view.getUint16(offset + 34, true) || [compressed, bytes, local].includes(0xffffffff)) {
      throw archiveError('ZIP64 o archivos divididos no están admitidos.');
    }
    const attributes = view.getUint32(offset + 38, true);
    if (((attributes >>> 16) & 0xf000) === 0xa000) throw archiveError('contiene un enlace simbólico.');
    const nameBytes = data.subarray(offset + 46, offset + 46 + nameSize);
    let name = safePath(decoder.decode(nameBytes));
    for (let extra = offset + 46 + nameSize; extra < offset + 46 + nameSize + extraSize;) {
      if (extra + 4 > offset + 46 + nameSize + extraSize) throw archiveError('los metadatos están dañados.');
      const kind = view.getUint16(extra, true);
      const length = view.getUint16(extra + 2, true);
      const limit = extra + 4 + length;
      if (limit > offset + 46 + nameSize + extraSize) throw archiveError('los metadatos están incompletos.');
      if (kind === 1) throw archiveError('ZIP64 no está admitido.');
      if (kind === 0x7075 && length >= 5 && data[extra + 4] === 1 &&
        view.getUint32(extra + 5, true) === ((updateCrc(0xffffffff, nameBytes) ^ 0xffffffff) >>> 0)) {
        name = safePath(decoder.decode(data.subarray(extra + 9, limit)));
      }
      extra = limit;
    }
    if (names.has(name)) throw archiveError('contiene rutas duplicadas; vuelve a exportarlo.');
    names.add(name);
    if (local + 30 > directoryOffset || view.getUint32(local, true) !== 0x04034b50) throw archiveError('un archivo interno está dañado.');
    const localFlags = view.getUint16(local + 6, true);
    const payload = local + 30 + view.getUint16(local + 26, true) + view.getUint16(local + 28, true);
    if ((localFlags & 0x41) || view.getUint16(local + 8, true) !== method || payload + compressed > directoryOffset) {
      throw archiveError('un archivo interno no es válido o está cifrado.');
    }
    if (!(localFlags & 8) && (view.getUint32(local + 14, true) !== crc ||
      view.getUint32(local + 18, true) !== compressed || view.getUint32(local + 22, true) !== bytes)) {
      throw archiveError('los tamaños internos del archivo no coinciden.');
    }
    payloads.push([local, payload + compressed]);
    totalBytes += bytes;
    if (totalBytes > CV_BATCH_LIMITS.totalBytes || bytes > CV_BATCH_LIMITS.fileBytes) {
      throw archiveError('supera 50 MB por CV o 200 MB de contenido total.');
    }
    entries.push({ name, bytes, crc, directory: name.endsWith('/') || Boolean(attributes & 0x10) });
    offset = next;
  }
  if (offset !== end) throw archiveError('el índice de archivos no coincide con su tamaño.');
  payloads.sort((a, b) => a[0] - b[0]);
  if (payloads.some(([start], index) => index > 0 && start < payloads[index - 1][1])) {
    throw archiveError('contiene archivos internos superpuestos.');
  }
  return entries;
}

function extractBounded(file: JSZip.JSZipObject, entry: ArchiveEntry): Promise<Uint8Array<ArrayBuffer>> {
  return new Promise((resolve, reject) => {
    const chunks: Uint8Array[] = [];
    let size = 0;
    let crc = 0xffffffff;
    let settled = false;
    // JSZip documents internalStream for browser backpressure, but 3.10.1 omits it from JSZipObject's types.
    const stream = (file as JSZip.JSZipObject & {
      internalStream(type: 'uint8array'): JSZip.JSZipStreamHelper<Uint8Array>;
    }).internalStream('uint8array');
    const fail = (error: Error) => {
      if (settled) return;
      settled = true;
      stream.pause();
      chunks.length = 0;
      reject(error);
    };
    stream.on('data', (chunk: Uint8Array) => {
      if (settled) return;
      size += chunk.length;
      if (size > entry.bytes || size > CV_BATCH_LIMITS.fileBytes) {
        fail(archiveError('el contenido descomprimido excede el tamaño declarado.'));
        return;
      }
      crc = updateCrc(crc, chunk);
      chunks.push(chunk);
    });
    stream.on('error', () => fail(archiveError('un archivo está dañado o incompleto.')));
    stream.on('end', () => {
      if (settled) return;
      if (size !== entry.bytes || ((crc ^ 0xffffffff) >>> 0) !== entry.crc) {
        fail(archiveError('la comprobación de integridad de un archivo falló.'));
        return;
      }
      settled = true;
      const result = new Uint8Array(size);
      let position = 0;
      for (const chunk of chunks) { result.set(chunk, position); position += chunk.length; }
      resolve(result);
    });
    stream.resume();
  });
}

/** Expand a Recruiter PDF ZIP or loose CVs locally; no document is uploaded here. */
export async function expandCvBatchFiles(input: readonly File[]): Promise<{ files: File[]; warnings: string[] }> {
  const files: File[] = [];
  const warnings: string[] = [];
  let totalBytes = 0;
  const reserve = (size: number) => {
    if (files.length >= CV_BATCH_LIMITS.files) throw new BatchLimitError('Carga hasta 200 CV por lote.');
    if (size > CV_BATCH_LIMITS.fileBytes) throw new Error('Cada CV debe pesar como máximo 50 MB.');
    totalBytes += size;
    if (totalBytes > CV_BATCH_LIMITS.totalBytes) throw new BatchLimitError('El lote debe pesar como máximo 200 MB descomprimido.');
  };
  for (const file of input) {
    const previousCount = files.length;
    const previousBytes = totalBytes;
    try {
    if (getUploadExtension(file.name) !== '.zip') {
      if (!getUploadMimeType(file.name, 'cvs')) { warnings.push(`Se omitió ${file.name}: formato no compatible.`); continue; }
      if (!file.size) { warnings.push(`Se omitió ${file.name}: archivo vacío.`); continue; }
      reserve(file.size);
      files.push(file);
      continue;
    }
    if (file.size > CV_BATCH_LIMITS.archiveBytes) throw new Error('El ZIP debe pesar como máximo 64 MB.');
    const bytes = new Uint8Array(await file.arrayBuffer());
    const entries = inspectArchive(bytes);
    const content = entries.filter(({ directory, name }) => !directory && !isMetadata(name));
    if (content.some(({ name }) => getUploadExtension(name) === '.zip')) throw archiveError('extrae primero los ZIP anidados.');
    const supported = content.filter(({ name, bytes: size }) => size > 0 && Boolean(getUploadMimeType(name, 'cvs')));
    if (files.length + supported.length > CV_BATCH_LIMITS.files) throw new BatchLimitError('Carga hasta 200 CV por lote.');
    if (totalBytes + supported.reduce((total, entry) => total + entry.bytes, 0) > CV_BATCH_LIMITS.totalBytes) {
      throw new BatchLimitError('El lote debe pesar como máximo 200 MB descomprimido.');
    }
    if (content.length > supported.length) warnings.push(`Se omitieron ${content.length - supported.length} archivos vacíos o no compatibles de ${file.name}.`);
    const { default: Zip } = await import('jszip');
    let archive: JSZip;
    try { archive = await Zip.loadAsync(bytes, { createFolders: false }); }
    catch { throw archiveError('no se pudo leer el contenido. Descárgalo nuevamente.'); }
    for (const entry of supported) {
      const archived = archive.file(entry.name);
      if (!archived || archived.dir) throw archiveError('un nombre de archivo no coincide con el índice.');
      reserve(entry.bytes);
      const expanded = await extractBounded(archived, entry);
      files.push(new File([expanded], safeFilename(entry.name), {
        type: getUploadMimeType(entry.name, 'cvs'), lastModified: archived.date.getTime(),
      }));
    }
    } catch (error) {
      if (error instanceof BatchLimitError) throw error;
      files.length = previousCount;
      totalBytes = previousBytes;
      warnings.push(`${file.name}: ${error instanceof Error ? error.message : 'No se pudo leer el archivo.'}`);
    }
  }
  if (!files.length) throw new Error(warnings[0] ?? 'No hay CV compatibles en la selección. Usa PDF, Word, TXT, RTF o imágenes.');
  return { files, warnings };
}
