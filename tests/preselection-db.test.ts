import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Applicant, PreselectionData } from '@/lib/preselection/types';

const disk = vi.hoisted(() => new Map<string, string>());

vi.mock('fs', () => ({
  default: {
    existsSync: (file: string) => disk.has(file),
    readFileSync: (file: string) => disk.get(file),
    mkdirSync: vi.fn(),
    writeFileSync: (file: string, contents: string) => disk.set(file, contents),
    renameSync: (from: string, to: string) => {
      disk.set(to, disk.get(from)!);
      disk.delete(from);
    },
  },
}));

function applicant(id: string): Applicant {
  return {
    id, sourceKey: id, sourceRow: 2, name: `Prueba ${id}`,
    headline: null, currentRole: null, company: null, currentRoleStart: null,
    degree: null, institution: null, appliedAt: null, linkedinUrl: null,
    salary: { raw: null, minimum: null, maximum: null, currency: null, period: null, basis: null },
    answers: [], documentId: null, evidence: [],
  };
}

const first = 'postulacion-1';
const second = 'postulacion-2';
const fixture = (selectedIds = [first, second]): PreselectionData => ({
  source: null,
  settings: { topCount: 2, budget: null, salaryDefaults: { currency: null, period: null, basis: null } },
  applicants: [applicant(first), applicant(second)],
  selectedIds,
});
const uploadedFile = {
  original_filename: 'prueba.pdf', blob_path: 'cvs/prueba.pdf', mime_type: 'application/pdf',
  file_size: 128, sha256: 'a'.repeat(64),
};

async function importDatabase() {
  delete globalThis.__memoryDb;
  vi.resetModules();
  return import('@/lib/db');
}

beforeEach(() => {
  disk.clear();
  vi.stubEnv('DATABASE_URL', '');
});

afterEach(() => {
  delete globalThis.__memoryDb;
  vi.unstubAllEnvs();
});

describe('persistence of job preselection', () => {
  it('prevents stale writes and reloads the selected order from persistent storage', async () => {
    const db = await importDatabase();
    const job = await db.createJob({ title: 'Prueba', raw_description: 'Prueba' });

    expect(await db.getJobPreselection(job.id)).toBeNull();
    const original = await db.saveJobPreselection(job.id, 0, fixture());
    expect(original?.version).toBe(1);
    expect(await db.saveJobPreselection(job.id, 0, fixture())).toBeNull();

    expect(await db.saveJobPreselection(job.id, 1, fixture([second, first]))).toMatchObject({ version: 2 });
    expect(await db.saveJobPreselection(job.id, 1, fixture())).toBeNull();

    const restartedDb = await importDatabase();
    expect(await restartedDb.getJobPreselection(job.id)).toMatchObject({
      version: 2, data: { selectedIds: [second, first] },
    });
    await restartedDb.deleteJob(job.id);
    expect(await restartedDb.getJobPreselection(job.id)).toBeNull();
  });

  it('atomically assigns an upload, reuses retries and rejects a second applicant for the same file', async () => {
    const db = await importDatabase();
    const job = await db.createJob({ title: 'Prueba', raw_description: 'Prueba' });
    await db.saveJobPreselection(job.id, 0, fixture());

    const [attachment, competing] = await Promise.all([
      db.attachPreselectionDocument(job.id, first, uploadedFile),
      db.attachPreselectionDocument(job.id, second, { ...uploadedFile, blob_path: 'cvs/competing.pdf' }),
    ]);
    expect(attachment).toMatchObject({ status: 'attached', createdDocument: true, state: { version: 2 } });
    expect(competing).toEqual({ status: 'document_linked' });

    const retry = await db.attachPreselectionDocument(job.id, first, {
      ...uploadedFile, blob_path: 'cvs/retry.pdf', sha256: uploadedFile.sha256.toUpperCase(),
    });
    expect(retry).toMatchObject({ status: 'attached', createdDocument: false, state: { version: 2 } });
    expect(await db.attachPreselectionDocument(job.id, first, { ...uploadedFile, sha256: 'b'.repeat(64) }))
      .toEqual({ status: 'already_linked' });
    expect(await db.listDocumentsByJob(job.id)).toHaveLength(1);
  });

  it('reuses a registered upload and enforces job boundaries and confirmed selection', async () => {
    const db = await importDatabase();
    const job = await db.createJob({ title: 'Prueba', raw_description: 'Prueba' });
    const other = await db.createJob({ title: 'Otro', raw_description: 'Prueba' });
    await db.saveJobPreselection(job.id, 0, fixture([first]));

    const manual = await db.registerJobDocument({ ...uploadedFile, job_id: job.id });
    const foreign = await db.registerJobDocument({ ...uploadedFile, job_id: other.id });
    expect(manual?.isDuplicate).toBe(false);
    expect(await db.attachPreselectionDocument(job.id, second, uploadedFile)).toEqual({ status: 'not_selected' });
    expect(await db.attachPreselectionDocument(job.id, first, { documentId: foreign!.document.id }))
      .toEqual({ status: 'document_not_found' });
    expect(await db.attachPreselectionDocument(job.id, first, uploadedFile)).toMatchObject({
      status: 'attached', document: { id: manual!.document.id }, createdDocument: false,
    });
    expect(await db.listDocumentsByJob(job.id)).toHaveLength(1);
  });
});
