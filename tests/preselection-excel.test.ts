import ExcelJS from 'exceljs';
import { describe, expect, it } from 'vitest';
import { buildPreselectionWorkbook, preselectionWorkbookFilename } from '../lib/export/preselection';
import { normalizeLinkedInProfileUrl, parseRecruiterApplications, parseRecruiterSalary, RecruiterImportError } from '../lib/preselection/import';
import { DEFAULT_SALARY_CONTEXT, SALARY_COMPATIBILITY_LABELS, type ApplicantView, type PreselectionSettings } from '../lib/preselection/types';

const headers = [
  'Nombre', 'Apellidos', 'Dirección de email', 'Cargo actual', 'URL del perfil', 'ID del empleo',
  'Cargo laboral', 'URL del empleo', 'Sueldo mínimo', 'Sueldo máximo', 'Preguntas de preselección',
];

async function recruiterXlsx(secondJobId = 100, duplicate = false): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook();
  workbook.addWorksheet('Resumen').addRow(['Reporte de solicitudes']);
  const sheet = workbook.addWorksheet('Solicitudes de empleo');
  sheet.addRow(headers);
  const row = [
    'Muestra', 'Uno', 'persona@example.com', 'Analista financiero',
    { text: 'Abrir perfil', hyperlink: 'https://cl.linkedin.com/in/perfil-ejemplo/?trk=origen' },
    100, 'Analista Financiero', 'https://www.linkedin.com/jobs/view/100/', 0, 0,
    '¿Cuáles son tus expectativas de renta líquidas? : 1.500.000, ¿Tienes experiencia en gestión comercial? : Sí, ¿Tienes experiencia en cierres? : SI, ¿Tienes experiencia en auditoría? : S/I, ¿Cuál es tu edad? : 44',
  ];
  sheet.addRow(row);
  sheet.addRow([
    'Muestra', 'Uno', 'otra-persona@example.com', 'Gerente', 'https://linkedin.example/in/invalido',
    secondJobId, 'Analista Financiero', `https://www.linkedin.com/jobs/view/${secondJobId}/`, 1_200_000, 1_800_000,
    '¿Cuál es tu pretensión de renta? : 1.5',
  ]);
  if (duplicate) sheet.addRow(row);
  return Buffer.from(await workbook.xlsx.writeBuffer());
}

function applicant(name: string, rank: number, sourceRow: number, linkedinUrl: string | null): ApplicantView {
  const salary = { raw: '1.500.000', minimum: 1_500_000, maximum: 1_500_000, currency: 'CLP', period: 'monthly', basis: 'net' } as const;
  return {
    id: String(sourceRow), sourceRow, name, headline: null, currentRole: 'Analista', company: null,
    currentRoleStart: null, degree: null, institution: null, appliedAt: null, linkedinUrl,
    salary, documentId: null, evidence: [], effectiveSalary: salary, compatibility: 'compatible', eligibleForTop: true,
    orientation: 'technical', orientationEvidence: ['Analista'], score: 96, criteriaMatched: 3,
    criteriaTotal: 4, findings: [], reason: 'Señales de reportería.', verify: 'Confirmar alcance.',
    documentName: null, documentStatus: null, rank,
  };
}

describe('LinkedIn Recruiter workbook import', () => {
  it('imports the salary answer and hiring signals while saving only validated links and opaque keys', async () => {
    const bytes = await recruiterXlsx(100, true);
    const parsed = await parseRecruiterApplications(bytes);
    expect(parsed.sourceJobId).toBe('100');
    expect(parsed.sourceJobUrl).toBe('https://www.linkedin.com/jobs/view/100/');
    expect(parsed.applicants).toHaveLength(2);
    expect(parsed.applicants[0]).toMatchObject({
      sourceKey: expect.stringMatching(/^[a-f0-9]{64}$/),
      sourceRow: 2,
      linkedinUrl: 'https://www.linkedin.com/in/perfil-ejemplo/',
      salary: { raw: '1.500.000', minimum: 1_500_000, maximum: 1_500_000, ...DEFAULT_SALARY_CONTEXT },
      answers: [
        { question: '¿Tienes experiencia en gestión comercial?', answer: 'Sí' },
        { question: '¿Tienes experiencia en cierres?', answer: 'SI' },
      ],
    });
    expect(parsed.applicants[1]).toMatchObject({
      linkedinUrl: null,
      salary: { raw: '1.5', minimum: null, maximum: null, ...DEFAULT_SALARY_CONTEXT },
    });
    expect(parsed.applicants[0].sourceKey).not.toBe(parsed.applicants[1].sourceKey);
    expect(new Set(parsed.applicants.map((person) => person.sourceKey)))
      .toEqual(new Set((await parseRecruiterApplications(bytes)).applicants.map((person) => person.sourceKey)));
    expect(JSON.stringify(parsed)).not.toContain('@example.com');
    expect(parsed.warnings).toHaveLength(3);
  });

  it('asks for a separate export when a workbook mixes vacancies', async () => {
    await expect(parseRecruiterApplications(await recruiterXlsx(200))).rejects.toThrow(/varias vacantes/);
    await expect(parseRecruiterApplications(Buffer.from('reporte'))).rejects.toBeInstanceOf(RecruiterImportError);
  });

  it('preserves an applicant with a valid profile and an absent name', async () => {
    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet('Solicitudes de empleo');
    sheet.addRow(headers);
    sheet.addRow(['N/A', 'N/A', '', 'Analista', 'https://www.linkedin.com/in/perfil-sin-nombre/', 100]);
    const parsed = await parseRecruiterApplications(Buffer.from(await workbook.xlsx.writeBuffer()));
    expect(parsed.applicants).toHaveLength(1);
    expect(parsed.applicants[0]).toMatchObject({ name: 'Nombre por confirmar', sourceRow: 2 });
  });

  it('keeps ambiguous bare salaries unresolved and parses explicit Chilean shorthand and ranges', () => {
    expect(parseRecruiterSalary('1,5')).toMatchObject({ raw: '1,5', minimum: null, maximum: null });
    expect(parseRecruiterSalary('150')).toMatchObject({ minimum: null });
    expect(parseRecruiterSalary('CLP 1.500.000–1.800.000 brutos mensuales')).toMatchObject({
      minimum: 1_500_000, maximum: 1_800_000, currency: 'CLP', period: 'monthly', basis: 'gross',
    });
    expect(parseRecruiterSalary('entre 1,5 y 1,8 millones líquidos')).toMatchObject({
      minimum: 1_500_000, maximum: 1_800_000, basis: 'net',
    });
    expect(parseRecruiterSalary('1.500.000 bruto', 'Renta líquida')).toMatchObject({ minimum: null, basis: null });
  });

  it('defaults to monthly net CLP without reinterpreting declarations in another context', () => {
    expect(parseRecruiterSalary('1.500.000')).toMatchObject({ minimum: 1_500_000, ...DEFAULT_SALARY_CONTEXT });
    expect(parseRecruiterSalary('USD 1.500 anuales')).toMatchObject({ currency: 'USD', period: 'annual', minimum: 1_500 });
    expect(parseRecruiterSalary('2.500.000', 'Renta bruta mensual')).toMatchObject({ basis: 'gross', minimum: 2_500_000 });
    expect(parseRecruiterSalary('10.000', '¿Cuál es tu pretensión de renta por hora?')).toMatchObject({ period: null, minimum: null });
    expect(parseRecruiterSalary('15.000', '¿Cuál es tu pretensión de renta en UF?')).toMatchObject({ currency: null, minimum: null });
  });

  it('accepts a direct profile permalink and excludes other LinkedIn routes', () => {
    expect(normalizeLinkedInProfileUrl('https://cl.linkedin.com/in/persona-ejemplo/?trk=origen')).toBe('https://www.linkedin.com/in/persona-ejemplo/');
    expect(normalizeLinkedInProfileUrl('https://www.linkedin.com/jobs/view/100/')).toBeNull();
    expect(normalizeLinkedInProfileUrl('https://tienda.example/in/persona-ejemplo/')).toBeNull();
  });
});

describe('Masisa preselection export', () => {
  it('exports the approved order, numeric salaries and active LinkedIn hyperlinks', async () => {
    const selected = [
      applicant('=Muestra', 19, 30, 'https://www.linkedin.com/in/perfil-ejemplo/'),
      applicant('Segunda muestra', 5, 17, 'https://example.com/in/no-es-linkedin/'),
    ];
    const settings: PreselectionSettings = {
      budget: { ...DEFAULT_SALARY_CONTEXT, minimum: null, maximum: 1_900_000 },
      salaryDefaults: DEFAULT_SALARY_CONTEXT,
      topCount: 30,
    };
    const bytes = await buildPreselectionWorkbook('Analista Financiero', selected, settings);
    const workbook = await new ExcelJS.Workbook().xlsx.load(new Uint8Array(bytes).buffer);
    const ranking = workbook.getWorksheet('Ranking Top 2')!;
    expect(workbook.worksheets.map((sheet) => sheet.name)).toEqual(['Ranking Top 2', 'Criterios y validación']);
    expect(ranking.getCell('A3').value).toBe('Renta máxima de la vacante · $1.900.000 CLP líquidos mensuales');
    expect(ranking.getCell('A5').value).toBe(1);
    expect(ranking.getCell('A6').value).toBe(2);
    expect(ranking.getCell('B5').value).toBe('=Muestra');
    expect(ranking.getCell('B5').formula).toBeUndefined();
    expect(ranking.getCell('B6').value).toBe('Segunda muestra');
    expect(ranking.getCell('I5').hyperlink).toBe('https://www.linkedin.com/in/perfil-ejemplo/');
    expect(ranking.getCell('I6').hyperlink).toBeUndefined();
    expect(ranking.getCell('P5').value).toBe(1_500_000);
    expect(ranking.getCell('Q5').value).toBe(1_500_000);
    expect(ranking.getCell('R5').value).toBe(SALARY_COMPATIBILITY_LABELS.compatible);
    expect(preselectionWorkbookFilename('Analista Financiero (reemplazo)', 2)).toBe('Masisa_Ranking_2_Analista_Financiero_reemplazo.xlsx');
  });
});
