import { CandidateProfile } from '../db/types';

/**
 * Detects whether a job vacancy represents an individual-contributor analyst position.
 * Returns false if the vacancy itself is a management or leadership position (e.g., "Jefe de Analistas").
 */
export function isAnalystJob(jobTitle?: string, rawDescription?: string): boolean {
  if (!jobTitle) return false;
  const title = jobTitle.trim().toLowerCase();

  // If the job vacancy itself is a manager/director/boss/lead position, it's NOT an individual contributor analyst
  const isManagerPosition =
    /\bjef[ea](?:tura)?\b/i.test(title) ||
    /\bgerent[ea]\b/i.test(title) ||
    /\bsub[- ]?gerent[ea]\b/i.test(title) ||
    /\bdirector(?:a)?\b/i.test(title) ||
    /\bhead of\b/i.test(title) ||
    /\bmanager\b/i.test(title) ||
    /\bsupervisor(?:a)?\b/i.test(title) ||
    /\bteam lead\b/i.test(title) ||
    /\bl[ií]der de analistas\b/i.test(title);

  if (isManagerPosition) {
    return false;
  }

  // Common analyst role keywords in Spanish and English
  const isAnalyst =
    /\banal[ií]stas?\b/i.test(title) ||
    /\banalysts?\b/i.test(title) ||
    /\banal[ií]tic[oa]s?\b/i.test(title) ||
    /\banalytics\b/i.test(title);

  return isAnalyst;
}

/**
 * Detects whether a candidate's profile represents a managerial, supervisory, or "Jefe" background.
 */
export function isManagerialCandidate(profile: {
  currentRole?: string | null;
  estimatedSeniority?: string | null;
  experience?: Array<{ role?: string; isCurrent?: boolean }>;
}): {
  isManager: boolean;
  detectedRole?: string;
  reason?: string;
} {
  const managerRegex =
    /\b(jef[ea](?:tura)?|gerent[ea]|sub[- ]?gerent[ea]|director(?:a)?|supervisor(?:a)?|head of|general manager|coo|ceo|cfo|cto|project manager|product manager|operations manager|team lead(?:er)?|l[ií]der de (?:equipo|área|departamento|grupo|unidad|planta|tienda|sucursal|operaciones))\b/i;

  // 1. Check current role
  if (profile.currentRole && managerRegex.test(profile.currentRole)) {
    return {
      isManager: true,
      detectedRole: profile.currentRole,
      reason: `Cargo actual o más reciente de jefatura/gestión: "${profile.currentRole}"`,
    };
  }

  // 2. Check current or most recent experience entries (first 2 entries)
  const experiences = profile.experience || [];
  for (let i = 0; i < Math.min(2, experiences.length); i++) {
    const role = experiences[i]?.role;
    if (role && managerRegex.test(role)) {
      return {
        isManager: true,
        detectedRole: role,
        reason: `Experiencia reciente de jefatura/supervisión: "${role}"`,
      };
    }
  }

  // 3. Check estimatedSeniority if classified as Director or Manager/Lead
  if (profile.estimatedSeniority) {
    const sen = profile.estimatedSeniority.toLowerCase();
    if (sen.includes('director') || sen.includes('manager') || sen.includes('gerente')) {
      return {
        isManager: true,
        detectedRole: profile.estimatedSeniority,
        reason: `Seniority evaluado en nivel de jefatura/dirección (${profile.estimatedSeniority})`,
      };
    }
  }

  return { isManager: false };
}
