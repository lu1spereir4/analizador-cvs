import { createHash } from 'node:crypto';
import ExcelJS from 'exceljs';
import { DEFAULT_SALARY_CONTEXT } from './types';
import type { ImportedApplicant, RecruiterImport, Salary } from './types';

export const MAX_RECRUITER_REPORT_BYTES = 4 * 1024 * 1024;
const MAX_UNPACKED_BYTES = 40 * 1024 * 1024;
const MAX_APPLICANTS = 10_000;

export class RecruiterImportError extends Error {}

const HEADERS = {
  name: ['nombre', 'first name', 'given name', 'full name', 'nombre completo', 'candidate name'],
  lastName: ['apellidos', 'apellido', 'last name', 'surname'],
  email: ['direccion de email', 'correo electronico', 'email', 'email address'],
  headline: ['titular', 'headline'],
  currentRole: ['cargo actual', 'current job title', 'current title', 'current position'],
  company: ['empresa actual', 'current company', 'current employer'],
  currentRoleStart: ['fecha de inicio en el puesto actual', 'current position start date', 'current job start date'],
  degree: ['titulacion', 'degree', 'education degree'],
  institution: ['institucion educativa', 'school', 'school name', 'educational institution'],
  appliedAt: ['fecha de la solicitud', 'application date', 'submission date', 'date applied'],
  linkedinUrl: ['url del perfil', 'profile url', 'linkedin profile url'],
  applicationId: ['id de la solicitud', 'id de la postulacion', 'application id', 'job application id'],
  jobId: ['id del empleo', 'job id', 'job posting id'],
  jobTitle: ['cargo laboral', 'job title', 'job posting title'],
  jobUrl: ['url del empleo', 'job url', 'job posting url'],
  questions: ['preguntas de preseleccion', 'screening questions', 'prescreening questions', 'pre-screening questions'],
} as const;

type Column = keyof typeof HEADERS;
type Columns = Partial<Record<Column, number>>;

function fold(value: string): string {
  return value.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().trim();
}

function cleanText(value: string, limit = 600): string | null {
  const normalized = value.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').trim();
  return !normalized || /^(?:[-—]+|n\/?a|s\/i|\(null\)|null|none|no informado)$/i.test(normalized)
    ? null
    : normalized.slice(0, limit);
}

function cellText(row: ExcelJS.Row, position?: number, limit = 600): string | null {
  if (!position) return null;
  const value = row.getCell(position).value;
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value.toISOString().slice(0, 10);
  if (value === null || value === undefined) return null;
  if (typeof value === 'object') {
    if ('richText' in value) return cleanText(value.richText.map((part) => part.text).join(''), limit);
    if ('hyperlink' in value) return cleanText(value.text, limit);
    return null;
  }
  return cleanText(String(value), limit);
}

function cellLink(row: ExcelJS.Row, position?: number): string | null {
  if (!position) return null;
  const cell = row.getCell(position);
  return cell.hyperlink ?? cellText(row, position, 2_000);
}

function parseLinkedInUrl(raw: string | null): URL | null {
  if (!raw || !/^https:\/\//i.test(raw)) return null;
  try {
    const url = new URL(raw);
    if (url.username || url.password || url.port || !/^(?:[a-z0-9-]+\.)?linkedin\.com$/i.test(url.hostname)) return null;
    return url;
  } catch {
    return null;
  }
}

export function normalizeLinkedInProfileUrl(raw: string | null): string | null {
  const match = parseLinkedInUrl(raw)?.pathname.match(/^\/in\/([^/]+)\/?$/i);
  if (!match) return null;
  try {
    const slug = decodeURIComponent(match[1]);
    return /^[\p{L}\p{N}][\p{L}\p{M}\p{N}_.-]{1,199}$/u.test(slug)
      ? `https://www.linkedin.com/in/${encodeURIComponent(slug)}/`
      : null;
  } catch {
    return null;
  }
}

function normalizeLinkedInJobUrl(raw: string | null): string | null {
  const jobId = parseLinkedInUrl(raw)?.pathname.match(/^\/jobs\/view\/(?:[^/]+-)?(\d+)\/?$/i)?.[1];
  return jobId ? `https://www.linkedin.com/jobs/view/${jobId}/` : null;
}

function findHeader(workbook: ExcelJS.Workbook): { sheet: ExcelJS.Worksheet; rowNumber: number; columns: Columns } {
  for (const sheet of workbook.worksheets) {
    if (sheet.state !== 'visible') continue;
    for (let rowNumber = 1; rowNumber <= Math.min(10, sheet.rowCount); rowNumber++) {
      const columns: Columns = {};
      const row = sheet.getRow(rowNumber);
      row.eachCell((_, position) => {
        const header = fold(cellText(row, position) ?? '');
        for (const [key, aliases] of Object.entries(HEADERS) as Array<[Column, readonly string[]]>) {
          if (aliases.includes(header)) columns[key] ??= position;
        }
      });
      if (columns.name && columns.linkedinUrl && (columns.questions || columns.currentRole || columns.headline)) {
        return { sheet, rowNumber, columns };
      }
    }
  }
  throw new RecruiterImportError('No se encontraron las columnas de postulaciones del reporte de LinkedIn Recruiter.');
}

function validateWorkbookArchive(buffer: Buffer): void {
  if (buffer.length > MAX_RECRUITER_REPORT_BYTES) {
    throw new RecruiterImportError('El reporte supera los 4 MB. Exporta una sola vacante de LinkedIn Recruiter.');
  }
  const signature = Buffer.from([0x50, 0x4b, 0x05, 0x06]);
  const end = buffer.lastIndexOf(signature, buffer.length - 22);
  if (buffer.length < 22 || end < 0 || end + 22 + buffer.readUInt16LE(end + 20) !== buffer.length) {
    throw new RecruiterImportError('Selecciona un archivo XLSX válido de LinkedIn Recruiter.');
  }
  const count = buffer.readUInt16LE(end + 10);
  const directorySize = buffer.readUInt32LE(end + 12);
  const directoryOffset = buffer.readUInt32LE(end + 16);
  if (count === 0 || count > 2_048 || directoryOffset + directorySize !== end) {
    throw new RecruiterImportError('El contenido del XLSX no es compatible con la importación.');
  }

  let offset = directoryOffset;
  let unpackedBytes = 0;
  for (let index = 0; index < count; index++) {
    if (offset + 46 > end || buffer.readUInt32LE(offset) !== 0x02014b50) {
      throw new RecruiterImportError('La estructura del XLSX está incompleta.');
    }
    unpackedBytes += buffer.readUInt32LE(offset + 24);
    if (unpackedBytes > MAX_UNPACKED_BYTES) {
      throw new RecruiterImportError('El tamaño interno del XLSX supera el límite de importación.');
    }
    offset += 46 + buffer.readUInt16LE(offset + 28) + buffer.readUInt16LE(offset + 30) + buffer.readUInt16LE(offset + 32);
  }
  if (offset !== end) throw new RecruiterImportError('La estructura del XLSX no es compatible con la importación.');
}

function redactContact(value: string): string {
  return value
    .replace(/\b[\w.%+-]+@[\w.-]+\.[a-z]{2,}\b/gi, '[correo omitido]')
    .replace(/\b\d{1,2}\.\d{3}\.\d{3}-[\dk]\b/gi, '[identificador omitido]')
    .replace(/\+\d{1,3}(?:[ ()-]*\d){8,12}\b/g, '[teléfono omitido]');
}

const SALARY_NOUNS = /\b(renta|salarios?|sueldos?|remuneracion|compensacion|salary|compensation)\b/;
const SALARY_EXPECTATION = /\b(pretension(?:es)?|expectativas?|esperad[oa]s?|aspiracion|desead[oa]s?|rango|expected|expectations?)\b/;
const CURRENT_SALARY = /\b(actual|anterior|historico|recibes|percibes|current|previous)\b/;
const JOB_RELATED_QUESTION = /\b(experiencia|gestion|herramientas?|competencias?|certificacion|licencias?|idiomas?|conocimientos?|formacion|estudios|software|disponibilidad|turnos?|modalidad|viajar|experience|skills?|certifications?|availability|language|tools?)\b/;
const PERSONAL_QUESTION = /\b(rut|dni|cedula|edad|nacimiento|civil|conyuge|sexo|genero|hijos?|familia|embarazo|salud|discapacidad|religion|raza|etnia|nacionalidad|direccion|domicilio|correo|email|telefono|afp|isapre|sindicato|age|address|phone|gender|health|citizenship|nationality)\b/;

function unpackQuestions(raw: string | null): Array<{ question: string; answer: string }> {
  if (!raw) return [];
  const labels = Array.from(raw.matchAll(/(?:^|[,;\r\n])\s*([^:,;\r\n]{2,220}?)\s*:\s*/g));
  return labels.flatMap((label, index) => {
    const start = label.index + label[0].length;
    const question = cleanText(redactContact(label[1]), 220);
    const answer = cleanText(redactContact(raw.slice(start, labels[index + 1]?.index ?? raw.length)), 500);
    return question && answer ? [{ question, answer }] : [];
  });
}

const MONEY_SUFFIX = /\s*(?:millones?|mill[oó]n|mm|m|mil|k)\s*$/i;

function parseAmount(part: string, sharedMultiplier = 1): number | null {
  const suffix = part.match(MONEY_SUFFIX)?.[0].trim();
  const multiplier = suffix ? (/^(?:mil|k)$/i.test(suffix) ? 1_000 : 1_000_000) : sharedMultiplier;
  const amount = part.replace(MONEY_SUFFIX, '').trim();
  const groupedThousands = /^\d{1,3}([. ,])\d{3}(?:\1\d{3})*$/.test(amount);
  if (multiplier === 1 && !groupedThousands && !/^\d+$/.test(amount)) return null;
  if (!groupedThousands && !/^\d+(?:[.,]\d{1,2})?$/.test(amount)) return null;
  const parsed = Number(groupedThousands ? amount.replace(/[. ,]/g, '') : amount.replace(',', '.')) * multiplier;
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null;
}

export function parseRecruiterSalary(raw: string | null, question = ''): Salary {
  const answer = cleanText(raw ?? '', 500);
  const descriptor = fold(`${question} ${answer ?? ''}`);
  const net = /\b(liquid[oa]s?|net[oa]s?|net)\b/.test(descriptor);
  const gross = /\b(brut[oa]s?|gross)\b/.test(descriptor);
  const basis = net && gross ? null : gross ? 'gross' : DEFAULT_SALARY_CONTEXT.basis;
  const monthly = /(?:\b(?:mensual(?:es)?|mensualmente|monthly|al mes|por mes)\b|\/mes\b)/.test(descriptor);
  const annual = /(?:\b(?:anual(?:es)?|anualmente|annual(?:ly)?|por ano|al ano)\b|\/ano\b)/.test(descriptor);
  const otherPeriod = /(?:\b(?:semanal(?:es)?|quincenal(?:es)?|diari[oa]s?|por hora|por dia|al dia|por semana|a la semana|hourly|weekly|daily)\b|\/(?:hora|dia|semana)\b)/.test(descriptor);
  const period = otherPeriod || (monthly && annual) ? null : annual ? 'annual' : DEFAULT_SALARY_CONTEXT.period;
  const currencies = [
    /\b(?:clp|pesos chilenos)\b/.test(descriptor) ? 'CLP' : null,
    /(?:\b(?:usd|dolares(?: estadounidenses)?)\b|\bus\$)/.test(descriptor) ? 'USD' : null,
    /\b(?:eur|euros?)\b|€/.test(descriptor) ? 'EUR' : null,
  ].filter((value): value is string => value !== null);
  const otherCurrency = /\b(?:uf|utm|ars|mxn|brl|pen|cop|gbp|cad|aud|pesos argentinos|pesos mexicanos|pesos colombianos|reales brasilenos|soles peruanos|libras esterlinas)\b|[£¥]/.test(descriptor);
  const currency = otherCurrency || currencies.length > 1 ? null : currencies[0] ?? DEFAULT_SALARY_CONTEXT.currency;
  const salary: Salary = { raw: answer, minimum: null, maximum: null, currency, period, basis };
  if (!answer || currency === null || period === null || basis === null) return salary;

  const cleaned = fold(answer)
    .replace(/\bus\$|[$€]/g, ' ')
    .replace(/\b(?:clp|usd|eur|pesos(?: chilenos)?|dolares(?: estadounidenses)?|euros?|mensual(?:es)?|mensualmente|anual(?:es)?|anualmente|monthly|annual(?:ly)?|liquid[oa]s?|net[oa]s?|brut[oa]s?|net|gross|negociable|aproximadamente|aprox)\b\.?/g, ' ')
    .replace(/\b(?:al|por) (?:mes|ano)\b|\/(?:mes|ano)\b/g, ' ')
    .replace(/^\s*(?:entre|de)\s+/g, '')
    .trim();
  const parts = cleaned.split(/\s*(?:[-–—]|\ba\b|\by\b|\bhasta\b)\s*/);
  if (parts.length > 2) return salary;

  const trailingSuffix = parts[1]?.match(MONEY_SUFFIX)?.[0].trim();
  // A shared unit on the last value applies to both ends of a shorthand range.
  const sharedMultiplier = trailingSuffix && /^\d{1,3}(?:[.,]\d{1,2})?$/.test(parts[0])
    ? /^(?:mil|k)$/i.test(trailingSuffix) ? 1_000 : 1_000_000
    : 1;
  const minimum = parseAmount(parts[0], sharedMultiplier);
  const maximum = parts[1] !== undefined ? parseAmount(parts[1]) : minimum;
  if (minimum === null || maximum === null || maximum < minimum) return salary;
  // Bare short numbers are commonly a shorthand for thousands or millions in these reports.
  if (!currencies.length && !monthly && !annual && !MONEY_SUFFIX.test(parts[0]) && sharedMultiplier === 1 && minimum < 10_000) return salary;
  return { ...salary, minimum, maximum };
}

function sourceKey(values: Array<string | null>): string {
  return createHash('sha256').update(JSON.stringify(values)).digest('hex');
}

export async function parseRecruiterApplications(buffer: Buffer): Promise<RecruiterImport> {
  validateWorkbookArchive(buffer);
  const workbook = new ExcelJS.Workbook();
  try {
    await workbook.xlsx.load(new Uint8Array(buffer).buffer);
  } catch {
    throw new RecruiterImportError('No se pudo leer el XLSX. Descarga nuevamente el reporte desde Recruiter.');
  }
  const { sheet, rowNumber, columns } = findHeader(workbook);
  if (sheet.rowCount - rowNumber > MAX_APPLICANTS) {
    throw new RecruiterImportError('El reporte supera el máximo de 10.000 filas de postulaciones.');
  }

  const applicants = new Map<string, ImportedApplicant>();
  const jobs = new Set<string>();
  const warnings: string[] = [];
  let sourceJobTitle: string | null = null;
  let sourceJobUrl: string | null = null;
  let missingLinks = 0;
  let missingAmounts = 0;
  let missingNames = 0;
  let duplicates = 0;

  for (let rowIndex = rowNumber + 1; rowIndex <= sheet.rowCount; rowIndex++) {
    const row = sheet.getRow(rowIndex);
    const reportedName = [cellText(row, columns.name, 180), cellText(row, columns.lastName, 180)].filter(Boolean).join(' ');
    const linkedinUrl = normalizeLinkedInProfileUrl(cellLink(row, columns.linkedinUrl));
    const applicationId = cellText(row, columns.applicationId);
    const email = cellText(row, columns.email)?.toLowerCase() ?? null;
    const appliedAt = cellText(row, columns.appliedAt);
    const currentRole = cellText(row, columns.currentRole);
    const headline = cellText(row, columns.headline);
    if (!reportedName && !linkedinUrl && !applicationId && !email && !appliedAt && !currentRole && !headline) continue;

    const jobUrl = normalizeLinkedInJobUrl(cellLink(row, columns.jobUrl));
    const jobId = cellText(row, columns.jobId) ?? jobUrl?.match(/\/view\/(\d+)\//)?.[1] ?? null;
    const jobTitle = cellText(row, columns.jobTitle);
    if (jobId) jobs.add(jobId);
    sourceJobTitle ??= jobTitle;
    sourceJobUrl ??= jobUrl;

    const company = cellText(row, columns.company);
    const scope = jobId ?? jobTitle;
    const key = linkedinUrl ? sourceKey(['linkedin', linkedinUrl.toLowerCase()])
      : applicationId ? sourceKey(['application', scope, applicationId])
        : email ? sourceKey(['email', scope, email])
          : sourceKey(['row', scope, String(rowIndex), fold(reportedName), currentRole, company, appliedAt]);
    if (applicants.has(key)) {
      duplicates++;
      continue;
    }

    const questions = unpackQuestions(cellText(row, columns.questions, 32_000));
    const salaryQuestion = questions.find(({ question }) => {
      const normalized = fold(question);
      return SALARY_NOUNS.test(normalized) && (SALARY_EXPECTATION.test(normalized) || !CURRENT_SALARY.test(normalized));
    });
    const answers = questions.filter(({ question }) => {
      const normalized = fold(question);
      return !SALARY_NOUNS.test(normalized) && !PERSONAL_QUESTION.test(normalized) && JOB_RELATED_QUESTION.test(normalized);
    }).slice(0, 12);
    const salary = parseRecruiterSalary(salaryQuestion?.answer ?? null, salaryQuestion?.question);
    if (!reportedName) missingNames++;
    if (!linkedinUrl) missingLinks++;
    if (salary.minimum === null) missingAmounts++;
    applicants.set(key, {
      sourceKey: key,
      sourceRow: rowIndex,
      name: reportedName || 'Nombre por confirmar',
      headline,
      currentRole,
      company,
      currentRoleStart: cellText(row, columns.currentRoleStart),
      degree: cellText(row, columns.degree),
      institution: cellText(row, columns.institution),
      appliedAt,
      linkedinUrl,
      salary,
      answers,
    });
  }

  if (jobs.size > 1) throw new RecruiterImportError('El reporte contiene varias vacantes. Exporta una sola vacante por archivo.');
  if (!applicants.size) throw new RecruiterImportError('El reporte no contiene filas de postulantes.');
  if (duplicates) warnings.push(duplicates === 1 ? 'Se omitió una postulación repetida.' : `Se omitieron ${duplicates} postulaciones repetidas.`);
  if (missingNames) warnings.push(`Nombre por confirmar en ${missingNames} ${missingNames === 1 ? 'postulación' : 'postulaciones'}.`);
  if (missingLinks) warnings.push(`Sin enlace directo de LinkedIn válido en ${missingLinks} ${missingLinks === 1 ? 'postulación' : 'postulaciones'}.`);
  if (missingAmounts) warnings.push(`Monto de renta por confirmar en ${missingAmounts} ${missingAmounts === 1 ? 'postulación' : 'postulaciones'}.`);
  return { sourceJobId: [...jobs][0] ?? null, sourceJobTitle, sourceJobUrl, applicants: [...applicants.values()], warnings };
}
