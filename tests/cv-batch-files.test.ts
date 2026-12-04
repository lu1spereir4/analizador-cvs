import JSZip from 'jszip';
import { describe, expect, it } from 'vitest';
import { CV_BATCH_LIMITS, expandCvBatchFiles } from '../lib/storage/cvBatchFiles';

async function zipBytes(entries: Record<string, string>, compression: 'STORE' | 'DEFLATE' = 'DEFLATE') {
  const zip = new JSZip();
  for (const [name, value] of Object.entries(entries)) zip.file(name, value, { createFolders: false });
  return new Uint8Array(await zip.generateAsync({ type: 'uint8array', compression }));
}

function zipFile(bytes: Uint8Array) {
  return new File([new Uint8Array(bytes)], 'postulantes.zip', { type: 'application/zip' });
}

function centralOffset(bytes: Uint8Array) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return view.getUint32(bytes.length - 6, true);
}

describe('Carga conjunta de CV y ZIP de Recruiter', () => {
  it('extrae PDF anidados y nombres Unicode junto con CV sueltos, omitiendo metadatos y formatos ajenos', async () => {
    const zip = zipFile(await zipBytes({
      'Postulantes/José Pérez.pdf': '%PDF-1.4 CV sintetico José',
      'Postulantes/Maria.pdf': '%PDF-1.4 CV sintetico Maria',
      '__MACOSX/._Maria.pdf': 'metadatos',
      'Postulantes/.DS_Store': 'metadatos',
      'CV_pendientes.txt': 'Listado de personas sin CV, generado al exportar el Top.',
      'instrucciones.html': '<script>contenido externo</script>',
    }));
    const loose = new File(['CV aparte'], 'CV.txt');
    const result = await expandCvBatchFiles([loose, zip]);
    expect(result.files.map((file) => [file.name, file.type])).toEqual([
      ['CV.txt', ''], ['José Pérez.pdf', 'application/pdf'], ['Maria.pdf', 'application/pdf'],
    ]);
    expect(await result.files[1].text()).toBe('%PDF-1.4 CV sintetico José');
    expect(result.warnings).toEqual([expect.stringContaining('1 archivos vacíos o no compatibles')]);
  });

  it('conserva archivos válidos cuando otro ZIP está corrupto y no agrega una extracción incompleta', async () => {
    const corrupted = await zipBytes({ 'primero.pdf': 'archivo correcto', 'segundo.pdf': 'archivo alterado' }, 'STORE');
    const index = new TextDecoder().decode(corrupted).indexOf('archivo alterado');
    corrupted[index] ^= 1;
    const result = await expandCvBatchFiles([new File(['CV válido'], 'valido.txt'), zipFile(corrupted)]);
    expect(result.files.map((file) => file.name)).toEqual(['valido.txt']);
    expect(result.warnings[0]).toMatch(/integridad/);
  });

  it('rechaza rutas que salen del ZIP, ZIP anidados, enlaces simbólicos y cifrado', async () => {
    await expect(expandCvBatchFiles([zipFile(await zipBytes({ '../otro.pdf': 'CV' }))])).rejects.toThrow(/ruta/);
    await expect(expandCvBatchFiles([zipFile(await zipBytes({ 'carpeta/lote.zip': 'zip' }))])).rejects.toThrow(/anidados/);
    const symlink = new JSZip();
    symlink.file('enlace.pdf', '/etc/passwd', { unixPermissions: 0o120777 });
    await expect(expandCvBatchFiles([zipFile(await symlink.generateAsync({ type: 'uint8array', platform: 'UNIX' }))]))
      .rejects.toThrow(/simbólico/);
    const encrypted = await zipBytes({ 'cv.pdf': 'CV' });
    new DataView(encrypted.buffer).setUint16(centralOffset(encrypted) + 8, 1, true);
    await expect(expandCvBatchFiles([zipFile(encrypted)])).rejects.toThrow(/cifrados/);
  });

  it('detecta ZIP64 y tamaños descomprimidos excesivos antes de descomprimir', async () => {
    const zip64 = await zipBytes({ 'cv.pdf': 'CV' });
    new DataView(zip64.buffer).setUint32(centralOffset(zip64) + 24, 0xffffffff, true);
    await expect(expandCvBatchFiles([zipFile(zip64)])).rejects.toThrow(/ZIP64/);
    const oversized = await zipBytes({ 'cv.pdf': 'CV' });
    const view = new DataView(oversized.buffer);
    view.setUint32(centralOffset(oversized) + 24, CV_BATCH_LIMITS.fileBytes + 1, true);
    view.setUint32(22, CV_BATCH_LIMITS.fileBytes + 1, true);
    await expect(expandCvBatchFiles([zipFile(oversized)])).rejects.toThrow(/50 MB/);
  });

  it('detiene la descompresión si el contenido real supera un tamaño declarado falsificado', async () => {
    const forged = await zipBytes({ 'cv.txt': 'Nombre Sintético '.repeat(20_000) });
    const view = new DataView(forged.buffer);
    view.setUint32(centralOffset(forged) + 24, 1, true);
    view.setUint32(22, 1, true);
    await expect(expandCvBatchFiles([zipFile(forged)])).rejects.toThrow(/excede el tamaño declarado/);
  });

  it('aplica el límite de cantidad y tamaño total entre varios archivos del lote', async () => {
    const many = Array.from({ length: CV_BATCH_LIMITS.files + 1 }, (_, index) => new File(['CV'], `${index}.txt`));
    await expect(expandCvBatchFiles(many)).rejects.toThrow(/200 CV/);
    const large = Array.from({ length: 5 }, (_, index) => {
      const file = new File(['CV'], `${index}.txt`);
      Object.defineProperty(file, 'size', { value: CV_BATCH_LIMITS.fileBytes });
      return file;
    });
    await expect(expandCvBatchFiles(large)).rejects.toThrow(/200 MB descomprimido/);
  });
});
