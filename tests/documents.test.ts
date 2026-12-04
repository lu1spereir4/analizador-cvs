import { describe, it, expect } from 'vitest';
import { prepareDocumentForGemini } from '../lib/documents/normalize';

describe('Document Understanding Normalization', () => {
  it('prepares PDF as inline multimodal base64 for Gemini', async () => {
    const pdfBuffer = Buffer.from('%PDF-1.4 test dummy content');
    const prepared = await prepareDocumentForGemini(pdfBuffer, 'application/pdf', 'cv_canva.pdf');

    expect(prepared.type).toBe('inline_multimodal');
    expect(prepared.mimeType).toBe('application/pdf');
    expect(prepared.inlineData?.mimeType).toBe('application/pdf');
    expect(prepared.inlineData?.data).toBe(pdfBuffer.toString('base64'));
    expect(prepared.needsReview).toBe(false);
  });

  it('prepares images as inline multimodal data', async () => {
    const imgBuffer = Buffer.from('fake-image-bytes');
    const prepared = await prepareDocumentForGemini(imgBuffer, 'image/png', 'cv_foto.png');

    expect(prepared.type).toBe('inline_multimodal');
    expect(prepared.mimeType).toBe('image/png');
    expect(prepared.inlineData?.data).toBe(imgBuffer.toString('base64'));
  });

  it('flags empty documents with needsReview = true', async () => {
    const emptyBuffer = Buffer.alloc(0);
    const prepared = await prepareDocumentForGemini(emptyBuffer, 'application/pdf', 'empty.pdf');

    expect(prepared.needsReview).toBe(true);
    expect(prepared.notes).toContain('vacío');
  });

  it('extracts plain text from TXT files', async () => {
    const textContent = 'Juan Perez - Ingeniero de Software con 5 años de experiencia en desarrollo web y bases de datos relacionales.';
    const textBuffer = Buffer.from(textContent, 'utf-8');
    const prepared = await prepareDocumentForGemini(textBuffer, 'text/plain', 'cv.txt');

    expect(prepared.type).toBe('text');
    expect(prepared.text).toBe(textContent);
    expect(prepared.needsReview).toBe(false);
  });
});

describe('Database Storage & Fallback', () => {
  it('creates and lists jobs successfully using local store', async () => {
    const { createJob, listJobs, getJob, deleteJob } = await import('../lib/db');
    const job = await createJob({
      title: 'Fullstack Dev Test',
      raw_description: 'Job description for testing DB fallback',
    });

    expect(job).toBeDefined();
    expect(job.id).toBeDefined();
    expect(job.title).toBe('Fullstack Dev Test');

    const jobs = await listJobs();
    expect(jobs.some((j) => j.id === job.id)).toBe(true);

    const fetched = await getJob(job.id);
    expect(fetched?.title).toBe('Fullstack Dev Test');

    const deleted = await deleteJob(job.id);
    expect(deleted).toBe(true);

    const afterDelete = await getJob(job.id);
    expect(afterDelete).toBeNull();
  });
});

