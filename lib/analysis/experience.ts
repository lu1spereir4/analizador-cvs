interface DateRange {
  start: Date;
  end: Date;
}

/**
 * Parses flexible date strings such as "2020-01", "01/2020", "Enero 2020", "Jan 2020", "2020"
 */
export function parseFlexibleDate(dateStr?: string | null, isEndDate: boolean = false): Date | null {
  if (!dateStr || typeof dateStr !== 'string') return null;
  const trimmed = dateStr.trim().toLowerCase();

  if (
    /\b(present|presente|actual|actualidad|hoy|vigente|current|en curso|a la fecha)\b/i.test(
      trimmed
    )
  ) {
    return new Date();
  }

  // Check 4-digit year: e.g. "2021"
  const yearMatch = trimmed.match(/\b(19\d\d|20\d\d)\b/);
  if (!yearMatch) return null;
  const year = parseInt(yearMatch[1], 10);

  // Month mapping
  const monthMap: Record<string, number> = {
    jan: 0, ene: 0, enero: 0, january: 0,
    feb: 1, febrero: 1, february: 1,
    mar: 2, marzo: 2, march: 2,
    apr: 3, abr: 3, abril: 3, april: 3,
    may: 4, mayo: 4,
    jun: 5, junio: 5, june: 5,
    jul: 6, julio: 6, july: 6,
    aug: 7, ago: 7, agosto: 7, august: 7,
    sep: 8, sept: 8, septiembre: 8, september: 8,
    oct: 9, octubre: 9, october: 9,
    nov: 10, noviembre: 10, november: 10,
    dec: 11, dic: 11, diciembre: 11, december: 11,
  };

  let month = isEndDate ? 11 : 0;
  for (const [mName, mIdx] of Object.entries(monthMap)) {
    if (trimmed.includes(mName)) {
      month = mIdx;
      break;
    }
  }

  // Match MM/YYYY or YYYY-MM
  const numMatch = trimmed.match(/(\d{1,2})[-/](\d{4})/) || trimmed.match(/(\d{4})[-/](\d{1,2})/);
  if (numMatch) {
    if (numMatch[1].length === 4) {
      // YYYY-MM
      month = Math.max(0, Math.min(11, parseInt(numMatch[2], 10) - 1));
    } else {
      // MM-YYYY
      month = Math.max(0, Math.min(11, parseInt(numMatch[1], 10) - 1));
    }
  }

  return new Date(year, month, isEndDate ? 28 : 1);
}

/**
 * Merges overlapping date intervals to prevent double-counting of simultaneous jobs
 */
export function mergeDateIntervals(intervals: DateRange[]): DateRange[] {
  if (intervals.length === 0) return [];

  // Sort intervals by start date
  const sorted = [...intervals].sort((a, b) => a.start.getTime() - b.start.getTime());
  const merged: DateRange[] = [sorted[0]];

  for (let i = 1; i < sorted.length; i++) {
    const current = sorted[i];
    const prev = merged[merged.length - 1];

    if (current.start.getTime() <= prev.end.getTime()) {
      // Overlapping or contiguous interval: extend the end date if needed
      if (current.end.getTime() > prev.end.getTime()) {
        prev.end = current.end;
      }
    } else {
      merged.push(current);
    }
  }

  return merged;
}

/**
 * Calculates total non-overlapping years from experience list
 */
export function calculateNonOverlappingYears(
  experiences: Array<{ startDate?: string; endDate?: string; isCurrent?: boolean }>
): number {
  const intervals: DateRange[] = [];

  for (const exp of experiences) {
    const start = parseFlexibleDate(exp.startDate, false);
    const end = exp.isCurrent ? new Date() : parseFlexibleDate(exp.endDate, true);

    if (start && end && end >= start) {
      intervals.push({ start, end });
    } else if (start && !end) {
      // If only start date is provided, assume minimum 6 months
      const estimatedEnd = new Date(start);
      estimatedEnd.setMonth(estimatedEnd.getMonth() + 6);
      intervals.push({ start, end: estimatedEnd });
    }
  }

  const merged = mergeDateIntervals(intervals);
  let totalMonths = 0;

  for (const range of merged) {
    const diffMonths =
      (range.end.getFullYear() - range.start.getFullYear()) * 12 +
      (range.end.getMonth() - range.start.getMonth()) + 1;
    totalMonths += Math.max(0, diffMonths);
  }

  const years = totalMonths / 12;
  return Math.round(years * 10) / 10; // 1 decimal precision
}

export { type CareerStabilityAnalysis } from '../db/types';
import { CareerStabilityAnalysis } from '../db/types';

const INTERNSHIP_OR_ACADEMIC_REGEX =
  /\b(pr[aá]ctica(?:\s+profesional|\s+social|\s+laboral|\s+t[eé]cnica|\s+i+|\s+ii+)?|alumno\s+en\s+pr[aá]ctica|practicante|pasant[ií]a|pasante|intern(?:ship)?|becari[oa]|memoria\s+de\s+t[ií]tulo|tesista|voluntari[oa]|ex\s+bombero|bombero\s+voluntario)\b/i;

function isInternshipOrAcademicRole(role?: string): boolean {
  if (!role) return false;
  return INTERNSHIP_OR_ACADEMIC_REGEX.test(role);
}

function normalizeCompanyKey(company?: string): string {
  if (!company) return '';
  return company
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\b(s\.?a\.?|s\.?p\.?a\.?|ltda\.?|limitada|s\.?r\.?l\.?|inc\.?|corp\.?|llc|cia\.?|compania)\b/g, ' ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

/**
 * Deterministically analyzes career stability, tenure per company, and job hopping / saltos.
 * Accounts for internal promotions at the same company, excludes internships/prácticas from
 * job-hopping penalties, and avoids penalizing brief concurrent freelance stints or brand-new current roles.
 */
export function analyzeCareerStability(
  experiences: Array<{
    company?: string;
    role?: string;
    startDate?: string;
    endDate?: string;
    isCurrent?: boolean;
  }>,
  totalYearsFallback?: number | null
): CareerStabilityAnalysis {
  if (!experiences || experiences.length === 0) {
    const fallbackYears = totalYearsFallback && totalYearsFallback > 0 ? totalYearsFallback : 0;
    if (fallbackYears >= 3) {
      return {
        score: 85,
        level: 'Alta Estabilidad',
        averageTenureYears: fallbackYears,
        shortTenureCount: 0,
        totalRoles: 1,
        longestTenureYears: fallbackYears,
        summary: `Trayectoria informada de ${fallbackYears} años sin rotación identificada.`,
        tenureBreakdown: [],
      };
    }
    return {
      score: 70,
      level: 'Estabilidad Media',
      averageTenureYears: fallbackYears,
      shortTenureCount: 0,
      totalRoles: 0,
      longestTenureYears: 0,
      summary: 'Sin historial de fechas detallado para calcular permanencia.',
      tenureBreakdown: [],
    };
  }

  const hasAnyDates = experiences.some((e) => e.startDate || e.endDate);
  const fallbackMonthsPerRole =
    !hasAnyDates && totalYearsFallback && totalYearsFallback > 0
      ? Math.max(1, Math.round((totalYearsFallback * 12) / experiences.length))
      : 12;

  interface ParsedRole {
    company: string;
    companyKey: string;
    role: string;
    start: Date | null;
    end: Date | null;
    startStr: string;
    endStr: string;
    months: number;
    years: number;
    isCurrent: boolean;
    isInternship: boolean;
  }

  const parsedRoles: ParsedRole[] = experiences.map((exp) => {
    const isCurrent = Boolean(
      exp.isCurrent ||
        (exp.endDate &&
          /\b(actual|actualidad|present|presente|hoy|vigente|current|en curso|a la fecha)\b/i.test(
            exp.endDate
          ))
    );
    const start = parseFlexibleDate(exp.startDate, false);
    const end = isCurrent ? new Date() : parseFlexibleDate(exp.endDate, true);

    let months = fallbackMonthsPerRole;
    if (start && end && end >= start) {
      const diff =
        (end.getFullYear() - start.getFullYear()) * 12 +
        (end.getMonth() - start.getMonth()) +
        1;
      months = Math.max(1, diff);
    } else if (start && !end) {
      months = fallbackMonthsPerRole;
    }

    const years = Math.round((months / 12) * 10) / 10;
    const startStr = exp.startDate || 'S/F';
    const endStr = isCurrent ? 'Presente' : exp.endDate || 'S/F';

    return {
      company: exp.company || 'Empresa confidencial',
      companyKey: normalizeCompanyKey(exp.company),
      role: exp.role || 'Cargo no especificado',
      start,
      end,
      startStr,
      endStr,
      months,
      years,
      isCurrent,
      isInternship: isInternshipOrAcademicRole(exp.role),
    };
  });

  // Group consecutive/overlapping non-internship roles at the same company (internal promotions)
  interface CompanyStint {
    companyKey: string;
    start: Date | null;
    end: Date | null;
    months: number;
    isCurrent: boolean;
    roleIndices: number[];
  }

  const nonInternshipIndices = parsedRoles
    .map((r, idx) => ({ r, idx }))
    .filter(({ r }) => !r.isInternship);

  const companyStints: CompanyStint[] = [];
  const usedIndices = new Set<number>();

  // Sort by start date ascending to merge contiguous/overlapping promotions cleanly
  const sortedCareerRoles = [...nonInternshipIndices].sort((a, b) => {
    const ta = a.r.start ? a.r.start.getTime() : Number.MAX_SAFE_INTEGER;
    const tb = b.r.start ? b.r.start.getTime() : Number.MAX_SAFE_INTEGER;
    return ta - tb;
  });

  const THREE_MONTHS_MS = 100 * 24 * 60 * 60 * 1000;

  for (const { r, idx } of sortedCareerRoles) {
    if (usedIndices.has(idx)) continue;
    usedIndices.add(idx);

    const existing = r.companyKey
      ? companyStints.find(
          (stint) =>
            stint.companyKey === r.companyKey &&
            stint.start &&
            stint.end &&
            r.start &&
            r.end &&
            r.start.getTime() <= stint.end.getTime() + THREE_MONTHS_MS &&
            r.end.getTime() >= stint.start.getTime() - THREE_MONTHS_MS
        )
      : undefined;

    if (existing && existing.start && existing.end && r.start && r.end) {
      if (r.start.getTime() < existing.start.getTime()) existing.start = r.start;
      if (r.end.getTime() > existing.end.getTime()) existing.end = r.end;
      existing.isCurrent = existing.isCurrent || r.isCurrent;
      existing.roleIndices.push(idx);
      const diff =
        (existing.end.getFullYear() - existing.start.getFullYear()) * 12 +
        (existing.end.getMonth() - existing.start.getMonth()) +
        1;
      existing.months = Math.max(1, diff);
    } else {
      companyStints.push({
        companyKey: r.companyKey,
        start: r.start,
        end: r.end,
        months: r.months,
        isCurrent: r.isCurrent,
        roleIndices: [idx],
      });
    }
  }

  // Long-term anchor stints (>= 18 months) used to avoid penalizing brief concurrent freelance/consulting gigs
  const longAnchorStints = companyStints.filter((s) => s.months >= 18 && s.start && s.end);

  const isShortStintCompany = (stint: CompanyStint): boolean => {
    if (stint.isCurrent || stint.months >= 12) return false;
    // If this brief stint happened completely during a long-term anchor job elsewhere, it's a concurrent side role, not a job hop
    if (stint.start && stint.end) {
      const coveredByAnchor = longAnchorStints.some(
        (anchor) =>
          anchor !== stint &&
          anchor.start &&
          anchor.end &&
          stint.start!.getTime() >= anchor.start.getTime() &&
          stint.end!.getTime() <= anchor.end.getTime()
      );
      if (coveredByAnchor) return false;
    }
    return true;
  };

  const shortStintRoleIndices = new Set<number>();
  let shortTenureCount = 0;

  for (const stint of companyStints) {
    if (isShortStintCompany(stint)) {
      shortTenureCount++;
      for (const idx of stint.roleIndices) {
        shortStintRoleIndices.add(idx);
      }
    }
  }

  const breakdown: CareerStabilityAnalysis['tenureBreakdown'] = parsedRoles.map((r, idx) => ({
    company: r.company,
    role: r.role,
    period: `${r.startStr} – ${r.endStr}`,
    months: r.months,
    years: r.years,
    isCurrent: r.isCurrent,
    isShortStint: shortStintRoleIndices.has(idx),
  }));

  // If candidate only listed internships, fall back to neutral baseline
  if (companyStints.length === 0) {
    const totalRoles = breakdown.length;
    const avg =
      totalRoles > 0
        ? Math.round((breakdown.reduce((sum, b) => sum + b.months, 0) / totalRoles / 12) * 10) / 10
        : 0;
    return {
      score: 70,
      level: 'Estabilidad Media',
      averageTenureYears: avg,
      shortTenureCount: 0,
      totalRoles,
      longestTenureYears: breakdown.reduce((max, item) => Math.max(max, item.years), 0),
      summary: 'Trayectoria inicial compuesta principalmente por prácticas o experiencias académicas.',
      tenureBreakdown: breakdown,
    };
  }

  const completedStints = companyStints.filter((s) => !s.isCurrent);
  // Don't let a brand-new current role (< 12 months) drag down historical average tenure when prior completed stints exist
  const stintsForAverage =
    completedStints.length > 0
      ? companyStints.filter((s) => !s.isCurrent || s.months >= 12)
      : companyStints;

  const avgMonths =
    stintsForAverage.reduce((sum, s) => sum + s.months, 0) / Math.max(1, stintsForAverage.length);
  const averageTenureYears = Math.round((avgMonths / 12) * 10) / 10;
  const longestTenureYears =
    Math.round((companyStints.reduce((max, s) => Math.max(max, s.months), 0) / 12) * 10) / 10;
  const totalRoles = breakdown.length;

  // 1. Base Score from Average Tenure per Company
  let baseScore = 70;
  if (averageTenureYears >= 3.5) {
    baseScore = 95;
  } else if (averageTenureYears >= 2.5) {
    baseScore = 85;
  } else if (averageTenureYears >= 1.8) {
    baseScore = 75;
  } else if (averageTenureYears >= 1.2) {
    baseScore = 60;
  } else if (averageTenureYears >= 0.8) {
    baseScore = 45;
  } else {
    baseScore = 30;
  }

  // 2. Anchor Bonus (long tenure >= 4 years in at least one company)
  let bonus = 0;
  if (longestTenureYears >= 4.0) {
    bonus += 5;
  }

  // 3. Short Stints Penalty (< 1 year at distinct company while not current/internship/concurrent)
  let penalty = shortTenureCount * 12;

  // 4. Job Hopper Alert: requires at least 2 short stints AND >= 40% of completed companies
  if (
    shortTenureCount >= 2 &&
    completedStints.length >= 2 &&
    shortTenureCount / completedStints.length >= 0.4
  ) {
    penalty += 15;
  }

  const rawScore = baseScore + bonus - penalty;
  const score = Math.max(10, Math.min(100, Math.round(rawScore)));

  let level: CareerStabilityAnalysis['level'] = 'Estabilidad Media';
  if (score >= 75) {
    level = 'Alta Estabilidad';
  } else if (score < 55) {
    level = 'Saltos Frecuentes';
  }

  let summary = '';
  if (level === 'Alta Estabilidad') {
    summary = `Trayectoria consolidada: promedio de ${averageTenureYears} años por empresa. Permanencia más extensa: ${longestTenureYears} años.`;
  } else if (level === 'Saltos Frecuentes') {
    summary = `Alerta de saltos frecuentes: promedio de ${averageTenureYears} años por empresa con ${shortTenureCount} cambio(s) en menos de 1 año.`;
  } else {
    summary = `Estabilidad laboral moderada (~${averageTenureYears} años/empresa). ${
      shortTenureCount > 0 ? `${shortTenureCount} cambio(s) menor(es) a 1 año.` : 'Sin saltos bruscos detectados.'
    }`;
  }

  return {
    score,
    level,
    averageTenureYears,
    shortTenureCount,
    totalRoles,
    longestTenureYears,
    summary,
    tenureBreakdown: breakdown,
  };
}
