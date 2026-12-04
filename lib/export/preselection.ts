import ExcelJS from 'exceljs';
import { normalizeLinkedInProfileUrl } from '../preselection/import';
import {
  ORIENTATION_LABELS,
  SALARY_COMPATIBILITY_LABELS,
  type ApplicantView,
  type PreselectionSettings,
  type Salary,
} from '../preselection/types';

const PALETTE = {
  title: 'FF15382F',
  accent: 'FF25624E',
  soft: 'FFEAF3EE',
  striped: 'FFF3F7F5',
  text: 'FF24332E',
  white: 'FFFFFFFF',
};
const moneyFormat = new Intl.NumberFormat('es-CL', { maximumFractionDigits: 2 });

const COLUMNS = [
  ['Ranking', 10],
  ['Nombre', 29],
  ['Ajuste / 10', 12],
  ['Cargo actual (exportación)', 31],
  ['Empresa (exportación)', 27],
  ['Inicio en cargo', 16],
  ['Justificación del ajuste', 45],
  ['Validar antes de entrevistar', 45],
  ['LinkedIn del postulante', 25],
  ['Evidencia adicional / alcance', 48],
  ['Fuente adicional', 46],
  ['Fila Excel original', 13],
  ['Referencia gerenta', 22],
  ['Tipo de perfil', 22],
  ['Renta declarada', 24],
  ['Renta desde', 17],
  ['Renta hasta', 17],
  ['Moneda, período y base', 34],
  ['Compatibilidad de renta', 23],
  ['CV vinculado', 27],
] as const;

function fill(color: string): ExcelJS.Fill {
  return { type: 'pattern', pattern: 'solid', fgColor: { argb: color } };
}

function writeBanner(sheet: ExcelJS.Worksheet, row: number, lastColumn: number, text: string, main = false): void {
  sheet.mergeCells(row, 1, row, lastColumn);
  const cell = sheet.getCell(row, 1);
  cell.value = text;
  cell.fill = fill(main ? PALETTE.title : PALETTE.soft);
  cell.font = { name: 'Calibri', size: main ? 16 : 11, bold: main, color: { argb: main ? PALETTE.white : PALETTE.title } };
  cell.alignment = { vertical: 'middle', indent: 1, wrapText: true };
  sheet.getRow(row).height = main ? 34 : 25;
}

function salaryContextLabel(salary: Omit<Salary, 'raw'>): string {
  const period = salary.period === 'monthly' ? 'mensual' : salary.period === 'annual' ? 'anual' : 'período por confirmar';
  const basis = salary.basis === 'net' ? 'líquida' : salary.basis === 'gross' ? 'bruta' : 'base por confirmar';
  return `${salary.currency || 'Moneda por confirmar'} · ${period} · ${basis}`;
}

function evidenceSourceLink(value: string | null): string | null {
  if (!value) return null;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.username && !url.password ? url.toString() : null;
  } catch {
    return null;
  }
}

export function preselectionWorkbookFilename(jobTitle: string, selectedCount: number): string {
  const cargo = jobTitle.normalize('NFD').replace(/\p{M}/gu, '')
    .replace(/[^a-z\d]+/gi, '_').replace(/^_+|_+$/g, '').slice(0, 100).replace(/_+$/g, '');
  return `Masisa_Ranking_${selectedCount}_${cargo || 'Vacante'}.xlsx`;
}

export async function buildPreselectionWorkbook(
  jobTitle: string,
  shortlist: ApplicantView[],
  settings: PreselectionSettings,
): Promise<Buffer> {
  const book = new ExcelJS.Workbook();
  book.creator = 'TalentRank AI';
  const ranking = book.addWorksheet(`Ranking Top ${shortlist.length}`, {
    views: [{ state: 'frozen', xSplit: 2, ySplit: 4, showGridLines: false }],
  });
  writeBanner(ranking, 1, COLUMNS.length, `MASISA  /  ${jobTitle.toUpperCase()}`, true);
  writeBanner(ranking, 2, COLUMNS.length, `Preselección · ${shortlist.length} postulaciones seleccionadas`);
  writeBanner(ranking, 3, COLUMNS.length, settings.budget
    ? `Banda de la vacante · ${moneyFormat.format(settings.budget.minimum)}–${moneyFormat.format(settings.budget.maximum)} · ${salaryContextLabel(settings.budget)}`
    : 'Banda de la vacante · Por definir');

  ranking.addTable({
    name: 'RankingMasisa',
    ref: 'A4',
    headerRow: true,
    style: { theme: 'TableStyleMedium2', showRowStripes: false },
    columns: COLUMNS.map(([name]) => ({ name, filterButton: true })),
    rows: shortlist.map((person, index) => {
      const link = normalizeLinkedInProfileUrl(person.linkedinUrl);
      const reviews = person.evidence;
      const singleSource = reviews.length === 1 ? evidenceSourceLink(reviews[0].sourceUrl) : null;
      const sourceLabels = reviews.map((review) => {
        const url = evidenceSourceLink(review.sourceUrl);
        return `${review.sourceTitle} · ${review.sourceDate}${url && !singleSource ? ` · ${url}` : ''}`;
      }).join('\n');
      const evidence = reviews.flatMap((review) => review.findings.map((finding) => `${finding.label} · ${finding.excerpt}`)).join('\n');
      return [
        index + 1,
        person.name,
        person.score === null ? null : person.score / 10,
        person.currentRole,
        person.company,
        person.currentRoleStart,
        person.reason,
        person.verify,
        link ? { text: 'Abrir LinkedIn', hyperlink: link } : null,
        evidence || null,
        singleSource ? { text: sourceLabels, hyperlink: singleSource } : sourceLabels || null,
        person.sourceRow,
        '',
        ORIENTATION_LABELS[person.orientation],
        person.salary.raw || 'Sin informar',
        person.effectiveSalary.minimum,
        person.effectiveSalary.maximum,
        salaryContextLabel(person.effectiveSalary),
        SALARY_COMPATIBILITY_LABELS[person.compatibility],
        person.documentName || 'Por cargar',
      ];
    }),
  });

  COLUMNS.forEach(([, width], index) => { ranking.getColumn(index + 1).width = width; });
  const header = ranking.getRow(4);
  header.height = 34;
  header.eachCell((cell) => {
    cell.fill = fill(PALETTE.accent);
    cell.font = { name: 'Calibri', size: 11, bold: true, color: { argb: PALETTE.white } };
    cell.alignment = { vertical: 'middle', wrapText: true };
  });
  for (let index = 0; index < shortlist.length; index++) {
    const row = ranking.getRow(index + 5);
    row.height = 60;
    row.eachCell({ includeEmpty: true }, (cell) => {
      if (index % 2 === 1) cell.fill = fill(PALETTE.striped);
      cell.font = {
        name: 'Calibri', size: 10,
        color: { argb: cell.hyperlink ? PALETTE.accent : PALETTE.text },
        underline: Boolean(cell.hyperlink),
      };
      cell.alignment = { vertical: 'middle', wrapText: true };
    });
    row.getCell(3).numFmt = '0.0';
    row.getCell(16).numFmt = '#,##0';
    row.getCell(17).numFmt = '#,##0';
  }

  const criteria = book.addWorksheet('Criterios y validación', {
    views: [{ state: 'frozen', ySplit: 3, showGridLines: false }],
  });
  criteria.getColumn(1).width = 28;
  criteria.getColumn(2).width = 95;
  writeBanner(criteria, 1, 2, 'CRITERIOS Y VALIDACIÓN  /  MASISA', true);
  writeBanner(criteria, 2, 2, jobTitle);
  criteria.addRow(['Criterio', 'Cómo leer el ranking']);
  criteria.addRows([
    ['Selección', 'Orden de la selección confirmada en TalentRank, disponible antes de descargar los CV.'],
    ['Ajuste / 10', 'Proporción ponderada de requisitos con señales en el reporte. Los requisitos obligatorios tienen peso doble.'],
    ['Tipo de perfil', 'Énfasis técnico, de gestión, gerencial, mixto o de evidencia insuficiente según el cargo actual y el titular.'],
    ['Renta declarada', 'Respuesta original del postulante en las preguntas de preselección.'],
    ['Renta desde y hasta', 'Montos numéricos acompañados de su moneda, período y base líquida o bruta. Los campos ambiguos quedan por confirmar.'],
    ['Compatibilidad de renta', 'Compara moneda y base equivalentes. Para comparar períodos distintos, lleva el monto mensual a valor anual.'],
    ['Fuentes', 'La fila original remite al reporte descargado de LinkedIn Recruiter. La columna Fuente adicional identifica la evidencia revisada y su fecha.'],
    ['Uso del ranking', 'Revisa las verificaciones pendientes al abrir el CV. La preselección orienta el orden de revisión y queda sujeta a confirmación humana.'],
  ]);
  criteria.getRow(3).height = 26;
  criteria.getRow(3).eachCell((cell) => {
    cell.font = { name: 'Calibri', bold: true, color: { argb: PALETTE.white } };
    cell.fill = fill(PALETTE.accent);
  });
  for (let index = 4; index <= criteria.rowCount; index++) {
    const row = criteria.getRow(index);
    row.height = 31;
    row.eachCell((cell) => {
      if (index % 2 === 0) cell.fill = fill(PALETTE.striped);
      cell.font = { name: 'Calibri', size: 11, color: { argb: PALETTE.text } };
      cell.alignment = { vertical: 'middle', wrapText: true };
    });
  }

  return Buffer.from(await book.xlsx.writeBuffer());
}
