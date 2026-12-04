import ExcelJS from 'exceljs';
import { describe, expect, it } from 'vitest';
import { generateCandidatesExcel } from '../lib/export/excel';
import type { CandidateAnalysisRecord, JobRecord } from '../lib/db/types';
import type { Applicant } from '../lib/preselection/types';

const analysis = {
  id: 'analysis', job_id: 'job', document_id: 'document', rank: 1, score: 80,
  relevant_experience: 3, must_have_coverage: 100, created_at: '2026-12-04T00:00:00Z',
  candidate_profile: {
    fullName: 'Muestra de Prueba', firstName: 'Muestra', lastName: 'de Prueba',
    email: null, phone: null, location: null, currentRole: 'Analista financiero',
    estimatedSeniority: null, totalExperienceYears: 3, relevantExperienceYears: 3,
    education: [], experience: [], technicalSkills: [], certifications: [], languages: [], projects: [],
  },
  criterion_evaluation: { criteria: [], strengths: [], gaps: [], notEvidenced: [] },
} as unknown as CandidateAnalysisRecord;

const applicant: Applicant = {
  id: 'applicant', sourceKey: 'key', sourceRow: 2, name: 'Muestra de Prueba',
  headline: null, currentRole: 'Analista financiero', company: null, currentRoleStart: null,
  degree: null, institution: null, appliedAt: '2026-11-01',
  linkedinUrl: 'https://cl.linkedin.com/in/muestra-prueba/?trk=original',
  salary: { raw: '1500000', minimum: 1500000, maximum: 1500000, currency: 'CLP', basis: 'net', period: 'monthly' },
  answers: [], documentId: 'document', evidence: [],
};

async function sheet(person?: Applicant) {
  const bytes = await generateCandidatesExcel({
    job: { id: 'job' } as JobRecord,
    candidates: [{ analysis, applicant: person }],
    budget: { maximum: 1600000, minimum: null, currency: 'CLP', basis: 'net', period: 'monthly' },
  });
  return (await new ExcelJS.Workbook().xlsx.load(new Uint8Array(bytes).buffer)).worksheets[0];
}

describe('Final candidate workbook', () => {
  it('retains linked Recruiter salary, source date and a validated clickable profile', async () => {
    const result = await sheet(applicant);
    expect(result.getCell('Q2').value).toBe(1500000);
    expect(result.getCell('N2').hyperlink).toBe('https://www.linkedin.com/in/muestra-prueba/');
    expect(result.getCell('O2').value).toBe('2026-11-01');
    expect(result.getCell('T2').text).toContain('CLP líquida mensual');
    expect(result.getCell('T2').text).toContain('Dentro del tope');
  });

  it('honors a salary confirmed by the analyst and preserves an out-of-budget range', async () => {
    const result = await sheet({ ...applicant, salaryOverride: {
      minimum: 1500000, maximum: 1700000, currency: 'CLP', basis: 'net', period: 'monthly',
    } });
    expect(result.getCell('Q2').value).toBe('1.500.000 - 1.700.000');
    expect(result.getCell('T2').text).toContain('Confirmada en la preselección');
    expect(result.getCell('T2').text).toContain('Rango cruza el tope');
  });

  it('does not invent a salary, application date, location or link for unlinked CVs', async () => {
    const result = await sheet();
    expect(result.getCell('Q2').value).toBe('No informada');
    expect(result.getCell('T2').text).toBe('Renta pendiente de confirmar con el postulante.');
    expect(result.getCell('N2').value).toBe('No informado');
    expect(result.getCell('N2').hyperlink).toBeUndefined();
    expect(result.getCell('O2').value).toBe('No informada');
    expect(result.getCell('G2').value).toBe('No informada');
    expect(result.getCell('U2').value).toBe('Información insuficiente para evaluar permanencia laboral.');
    expect(result.getCell('V2').value).toBe('Revisión pendiente de las evidencias y requisitos del cargo.');
  });

  it('keeps unparsed salaries as text and rejects an unsafe profile URL', async () => {
    const result = await sheet({ ...applicant, linkedinUrl: 'javascript:alert(1)', salary: {
      ...applicant.salary, raw: '=1+2', minimum: null, maximum: null,
    } });
    expect(result.getCell('Q2').value).toBe('=1+2');
    expect(result.getCell('Q2').formula).toBeUndefined();
    expect(result.getCell('N2').hyperlink).toBeUndefined();
    expect(result.getCell('T2').text).toContain('Por confirmar');
  });
});
