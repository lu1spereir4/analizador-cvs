const MAX_RETRIES = parseInt(process.env.GEMINI_MAX_RETRIES || '5', 10);
const RETRY_BASE_MS = parseInt(process.env.GEMINI_RETRY_BASE_MS || '1000', 10);

function toSafeString(val: unknown, fallback = ''): string {
  if (val === null || val === undefined) return fallback;
  if (typeof val === 'string') return val.trim();
  if (typeof val === 'number' || typeof val === 'boolean') return String(val);
  if (typeof val === 'object') {
    const obj = val as Record<string, unknown>;
    const candidate = obj.name ?? obj.label ?? obj.title ?? obj.text ?? obj.value ?? obj.description;
    if (typeof candidate === 'string') return candidate.trim();
  }
  return fallback;
}

function toOptionalString(val: unknown): string | undefined {
  const str = toSafeString(val, '');
  return str.length > 0 ? str : undefined;
}

function toOptionalNumber(val: unknown): number | undefined {
  if (val === null || val === undefined || val === '') return undefined;
  if (typeof val === 'number') {
    return Number.isFinite(val) ? val : undefined;
  }
  if (typeof val === 'string') {
    const cleaned = val.trim().replace(',', '.');
    const match = cleaned.match(/-?\d+(?:\.\d+)?/);
    if (!match) return undefined;
    const parsed = Number(match[0]);
    return Number.isFinite(parsed) ? parsed : undefined;
  }
  return undefined;
}

function toOptionalBoolean(val: unknown): boolean | undefined {
  if (typeof val === 'boolean') return val;
  if (typeof val === 'string') {
    const lower = val.trim().toLowerCase();
    if (lower === 'true' || lower === 'yes' || lower === 'si' || lower === 'sí') return true;
    if (lower === 'false' || lower === 'no') return false;
  }
  return undefined;
}

function toStringArray(val: unknown): string[] {
  if (!val) return [];
  if (Array.isArray(val)) {
    return val
      .map((item) => toSafeString(item, ''))
      .filter((item) => item.length > 0);
  }
  if (typeof val === 'string') {
    return val
      .split(/[,;\n]+/)
      .map((item) => item.trim())
      .filter((item) => item.length > 0);
  }
  return [];
}

function clampConfidence(val: unknown, fallback = 0.8): number {
  const num = toOptionalNumber(val);
  if (num === undefined) return fallback;
  const normalized = num > 1 && num <= 100 ? num / 100 : num;
  return Math.max(0, Math.min(1, normalized));
}

/**
 * Clean JSON output from potential markdown fences (```json ... ```)
 */
export function cleanJsonString(raw: string): string {
  if (!raw || typeof raw !== 'string') return '';
  let cleaned = raw.trim();
  const match = cleaned.match(/```(?:json)?\s*([\s\S]*?)\s*```/);
  if (match) {
    cleaned = match[1].trim();
  } else if (cleaned.startsWith('```json')) {
    cleaned = cleaned.substring(7);
  } else if (cleaned.startsWith('```')) {
    cleaned = cleaned.substring(3);
  }
  if (cleaned.endsWith('```')) {
    cleaned = cleaned.substring(0, cleaned.length - 3);
  }
  return cleaned.trim();
}

/**
 * Robust JSON parser that handles markdown fences, unescaped characters, trailing commas and repairs truncation
 */
export function parseJsonSafely(raw: string): any {
  if (!raw || typeof raw !== 'string' || raw.trim().length === 0) {
    throw new Error('La respuesta recibida de la IA está vacía.');
  }

  const cleaned = cleanJsonString(raw);
  if (!cleaned) {
    throw new Error('La respuesta de la IA no contiene contenido JSON.');
  }

  try {
    return JSON.parse(cleaned);
  } catch (err) {
    // Attempt 1: fix trailing commas in objects and arrays
    const fixedCommas = cleaned.replace(/,\s*([}\]])/g, '$1');
    try {
      return JSON.parse(fixedCommas);
    } catch {
      // Attempt 2: auto-repair unclosed strings, dangling colons/commas, and unclosed braces/brackets via stack
      let repaired = fixedCommas.trim();
      let inString = false;
      let escaped = false;
      const stack: string[] = [];

      for (let i = 0; i < repaired.length; i++) {
        const char = repaired[i];
        if (escaped) {
          escaped = false;
          continue;
        }
        if (char === '\\') {
          escaped = true;
          continue;
        }
        if (char === '"') {
          inString = !inString;
          continue;
        }
        if (!inString) {
          if (char === '{') {
            stack.push('}');
          } else if (char === '[') {
            stack.push(']');
          } else if (char === '}' || char === ']') {
            if (stack.length > 0 && stack[stack.length - 1] === char) {
              stack.pop();
            }
          }
        }
      }

      if (inString) {
        repaired += '"';
      }

      // If cut off right after a key colon e.g. "key":
      if (/:\s*$/.test(repaired)) {
        repaired += 'null';
      }

      // Remove any dangling comma before closing
      repaired = repaired.replace(/,\s*$/, '');

      // Close all remaining open containers in LIFO order
      while (stack.length > 0) {
        repaired += stack.pop();
      }

      try {
        return JSON.parse(repaired);
      } catch {
        throw new Error(
          `Error al procesar JSON de la IA (${(err as Error).message}). Respuesta: ${raw.slice(0, 150)}...`
        );
      }
    }
  }
}

/**
 * Normalizes arbitrary LLM JSON output into a valid StructuredJobProfile shape
 */
export function normalizeJobProfile(data: any): any {
  if (!data || typeof data !== 'object') return data;
  const root = data.jobProfile || data.profile || data.data || data;

  const jobTitle = root.jobTitle || root.job_title || root.title || 'Cargo sin título';

  const normalizeCriteriaList = (list: any, defaultCategory: 'must_have' | 'nice_to_have') => {
    if (!Array.isArray(list)) return [];
    return list
      .filter((item: any) => item !== null && item !== undefined)
      .map((item: any, index: number) => {
        if (typeof item === 'string') {
          const text = item.trim();
          return {
            id: `${defaultCategory}_${index + 1}`,
            label: text || 'Requisito',
            description: text || 'Requisito',
            category: defaultCategory,
          };
        }
        const label = toSafeString(item.label ?? item.name ?? item.title, 'Requisito');
        return {
          id: toSafeString(item.id, `${defaultCategory}_${index + 1}`),
          label,
          description: toSafeString(item.description ?? item.desc, label),
          category: (item.category === 'must_have' || item.category === 'nice_to_have') ? item.category : defaultCategory,
          weight: toOptionalNumber(item.weight),
        };
      });
  };

  const mustHave = normalizeCriteriaList(root.mustHave || root.must_have, 'must_have');
  const niceToHave = normalizeCriteriaList(root.niceToHave || root.nice_to_have, 'nice_to_have');

  const exp = root.experienceRequirements || root.experience_requirements || {};
  const parsedMinYears = toOptionalNumber(exp.minYears ?? exp.min_years);
  const experienceRequirements = {
    minYears: parsedMinYears !== undefined ? Math.max(0, parsedMinYears) : 0,
    description: toSafeString(exp.description ?? exp.focus_area ?? exp.area, ''),
  };

  const rawEdu = root.educationRequirements || root.education_requirements;
  const educationRequirements = Array.isArray(rawEdu)
    ? rawEdu.map((e) => toSafeString(e, '')).filter(Boolean)
    : (rawEdu ? [toSafeString(rawEdu, '')].filter(Boolean) : []);

  const rawLanguages = root.languageRequirements || root.language_requirements || [];
  const languageRequirements = Array.isArray(rawLanguages)
    ? rawLanguages
        .map((l: any) => {
          if (!l) return null;
          if (typeof l === 'string') {
            const parts = l.split(/[:\-–(]/).map((s) => s.trim()).filter(Boolean);
            return parts[0] ? { language: parts[0], minLevel: (parts[1] || '').replace(/\)$/, '').trim() } : null;
          }
          const language = toSafeString(l.language ?? l.idioma ?? l.name, '');
          if (!language) return null;
          return {
            language,
            minLevel: toSafeString(l.minLevel ?? l.min_level ?? l.level ?? l.nivel, ''),
          };
        })
        .filter(Boolean)
    : [];

  const rawResp = root.responsibilities || root.main_responsibilities;
  const responsibilities = Array.isArray(rawResp)
    ? rawResp.map((r) => toSafeString(r, '')).filter(Boolean)
    : (rawResp ? [toSafeString(rawResp, '')].filter(Boolean) : []);

  const rawCtx = root.contextualRequirements || root.contextual_requirements;
  const contextualRequirements = Array.isArray(rawCtx)
    ? rawCtx.map((c) => toSafeString(c, '')).filter(Boolean)
    : [];

  return {
    jobTitle,
    mustHave,
    niceToHave,
    experienceRequirements,
    educationRequirements,
    languageRequirements,
    responsibilities,
    contextualRequirements,
  };
}

/**
 * Normalizes candidate analysis LLM output into a valid CandidateAnalysisResponse shape
 */
export function normalizeCandidateAnalysisResponse(raw: any): any {
  if (!raw || typeof raw !== 'object') return raw;

  const root =
    !raw.candidate && !raw.evaluation && (raw.analysis || raw.result || raw.data) && typeof (raw.analysis || raw.result || raw.data) === 'object'
      ? (raw.analysis || raw.result || raw.data)
      : raw;

  let candidate = root.candidate || {};
  let evaluation = root.evaluation || {};
  let documentMeta = root.document || {};

  // If model flattened response into root
  if (!root.candidate && (root.candidateName || root.fullName || root.name)) {
    candidate = {
      fullName: root.candidateName || root.fullName || root.name || '',
      firstName: root.firstName || '',
      lastName: root.lastName || '',
      email: root.email || null,
      phone: root.phone || null,
      location: root.location || null,
      currentRole: root.currentRole || root.role || null,
      estimatedSeniority: root.estimatedSeniority || null,
      totalExperienceYears: root.totalExperienceYears ?? null,
      relevantExperienceYears: root.relevantExperienceYears ?? null,
      education: root.education || [],
      experience: root.experience || [],
      technicalSkills: root.technicalSkills || root.skills || [],
      certifications: root.certifications || [],
      languages: root.languages || [],
      projects: root.projects || [],
    };
  }

  if (!root.evaluation && (root.criteria || root.strengths || root.gaps)) {
    evaluation = {
      criteria: root.criteria || [],
      strengths: root.strengths || [],
      gaps: root.gaps || [],
      notEvidenced: root.notEvidenced || root.not_evidenced || [],
    };
  }

  const validStatuses = ['VERIFIED_MATCH', 'PARTIAL_MATCH', 'RELATED_MATCH', 'NOT_EVIDENCED', 'CONTRADICTED'];
  const rawCriteria = Array.isArray(evaluation.criteria) ? evaluation.criteria : [];
  const criteria = rawCriteria
    .filter((c: any) => c && typeof c === 'object')
    .map((c: any) => {
      let status = toSafeString(c.status, 'NOT_EVIDENCED').toUpperCase();
      if (!validStatuses.includes(status)) status = 'NOT_EVIDENCED';
      return {
        criterionId: toSafeString(c.criterionId ?? c.criterion_id ?? c.id, ''),
        status,
        confidence: clampConfidence(c.confidence, 0.8),
        evidence: toStringArray(c.evidence),
        notes: toSafeString(c.notes, ''),
      };
    })
    .filter((c: any) => c.criterionId.length > 0);

  const rawEducation = Array.isArray(candidate.education) ? candidate.education : [];
  const education = rawEducation
    .map((item: any) => {
      if (!item) return null;
      if (typeof item === 'string') {
        const text = item.trim();
        return text ? { institution: '', degree: text } : null;
      }
      if (typeof item !== 'object') return null;
      const institution = toSafeString(item.institution ?? item.school ?? item.university ?? item.institucion, '');
      const degree = toSafeString(item.degree ?? item.title ?? item.titulo ?? item.program ?? item.career, '');
      const field = toOptionalString(item.field ?? item.major ?? item.area ?? item.especialidad);
      const startYear = toOptionalNumber(item.startYear ?? item.start_year);
      const endYear = toOptionalNumber(item.endYear ?? item.end_year ?? item.year ?? item.graduationYear);
      if (!institution && !degree && !field) return null;
      return {
        institution,
        degree,
        ...(field !== undefined ? { field } : {}),
        ...(startYear !== undefined ? { startYear: Math.round(startYear) } : {}),
        ...(endYear !== undefined ? { endYear: Math.round(endYear) } : {}),
      };
    })
    .filter(Boolean);

  const rawExperience = Array.isArray(candidate.experience) ? candidate.experience : [];
  const experience = rawExperience
    .map((item: any) => {
      if (!item) return null;
      if (typeof item === 'string') {
        const text = item.trim();
        return text ? { company: '', role: text, technologies: [] } : null;
      }
      if (typeof item !== 'object') return null;
      const company = toSafeString(item.company ?? item.organization ?? item.employer ?? item.empresa, '');
      const role = toSafeString(item.role ?? item.title ?? item.position ?? item.cargo, '');
      const startDate = toOptionalString(item.startDate ?? item.start_date ?? item.from);
      const endDate = toOptionalString(item.endDate ?? item.end_date ?? item.to);
      const isCurrentRaw = toOptionalBoolean(item.isCurrent ?? item.is_current ?? item.current);
      const isCurrent =
        isCurrentRaw !== undefined
          ? isCurrentRaw
          : endDate
          ? /\b(actual|actualidad|present|presente|hoy|vigente|en curso|current|a la fecha)\b/i.test(endDate)
          : undefined;
      const description = toOptionalString(item.description ?? item.summary ?? item.responsibilities ?? item.descripcion);
      const technologies = toStringArray(item.technologies ?? item.skills ?? item.tools ?? item.tecnologias);
      if (!company && !role && !description) return null;
      return {
        company,
        role,
        ...(startDate !== undefined ? { startDate } : {}),
        ...(endDate !== undefined ? { endDate } : {}),
        ...(isCurrent !== undefined ? { isCurrent } : {}),
        ...(description !== undefined ? { description } : {}),
        technologies,
      };
    })
    .filter(Boolean);

  const rawLanguages = Array.isArray(candidate.languages) ? candidate.languages : [];
  const languages = rawLanguages
    .map((item: any) => {
      if (!item) return null;
      if (typeof item === 'string') {
        const parts = item.split(/[:\-–(]/).map((s) => s.trim()).filter(Boolean);
        if (!parts[0]) return null;
        return { language: parts[0], level: (parts[1] || '').replace(/\)$/, '').trim() };
      }
      if (typeof item !== 'object') return null;
      const language = toSafeString(item.language ?? item.idioma ?? item.name, '');
      const level = toSafeString(item.level ?? item.nivel ?? item.proficiency, '');
      if (!language) return null;
      return { language, level };
    })
    .filter(Boolean);

  const rawProjects = Array.isArray(candidate.projects) ? candidate.projects : [];
  const projects = rawProjects
    .map((item: any) => {
      if (!item) return null;
      if (typeof item === 'string') {
        const text = item.trim();
        return text ? { name: text, description: '' } : null;
      }
      if (typeof item !== 'object') return null;
      const name = toSafeString(item.name ?? item.title ?? item.project ?? item.proyecto, '');
      const description = toSafeString(item.description ?? item.desc ?? item.summary ?? item.detail ?? item.descripcion, '');
      if (!name && !description) return null;
      return { name: name || description.slice(0, 80), description };
    })
    .filter(Boolean);

  const totalExpNum = toOptionalNumber(candidate.totalExperienceYears ?? candidate.total_experience_years);
  const relevantExpNum = toOptionalNumber(candidate.relevantExperienceYears ?? candidate.relevant_experience_years);

  return {
    candidate: {
      fullName: toSafeString(candidate.fullName ?? candidate.full_name ?? candidate.name, 'Candidato'),
      firstName: toSafeString(candidate.firstName ?? candidate.first_name, ''),
      lastName: toSafeString(candidate.lastName ?? candidate.last_name, ''),
      email: toOptionalString(candidate.email) ?? null,
      phone: toOptionalString(candidate.phone) ?? null,
      location: toOptionalString(candidate.location) ?? null,
      currentRole: toOptionalString(candidate.currentRole ?? candidate.current_role) ?? null,
      estimatedSeniority: toOptionalString(candidate.estimatedSeniority ?? candidate.estimated_seniority) ?? null,
      totalExperienceYears: totalExpNum !== undefined ? Math.max(0, totalExpNum) : null,
      relevantExperienceYears: relevantExpNum !== undefined ? Math.max(0, relevantExpNum) : null,
      education,
      experience,
      technicalSkills: toStringArray(candidate.technicalSkills ?? candidate.technical_skills ?? candidate.skills),
      certifications: toStringArray(candidate.certifications),
      languages,
      projects,
    },
    evaluation: {
      criteria,
      strengths: toStringArray(evaluation.strengths),
      gaps: toStringArray(evaluation.gaps),
      notEvidenced: toStringArray(evaluation.notEvidenced ?? evaluation.not_evidenced),
    },
    document: {
      extractionConfidence: clampConfidence(documentMeta.extractionConfidence ?? documentMeta.extraction_confidence, 0.9),
      needsManualReview: Boolean(documentMeta.needsManualReview ?? documentMeta.needs_manual_review),
      notes: toSafeString(documentMeta.notes, ''),
    },
  };
}

/**
 * Exponential backoff with jitter for handling rate limits (429) and temporary failures
 */
export async function retryWithBackoff<T>(
  fn: () => Promise<T>,
  retries?: number,
  baseMs?: number
): Promise<T> {
  const effectiveRetries =
    retries ?? (parseInt(process.env.GEMINI_MAX_RETRIES || String(MAX_RETRIES), 10) || 5);
  const effectiveBaseMs =
    baseMs ?? (parseInt(process.env.GEMINI_RETRY_BASE_MS || String(RETRY_BASE_MS), 10) || 1000);
  let attempt = 0;
  while (attempt < effectiveRetries) {
    try {
      return await fn();
    } catch (err: unknown) {
      attempt++;
      const errorMessage = (err as Error)?.message || '';
      const statusCode = typeof (err as { status?: unknown })?.status === 'number'
        ? (err as { status: number }).status
        : undefined;
      const isRateLimit =
        statusCode === 429 ||
        /\b429\b/.test(errorMessage) ||
        errorMessage.includes('RESOURCE_EXHAUSTED') ||
        errorMessage.includes('quota') ||
        errorMessage.includes('Too Many Requests');
      const isTransient =
        (statusCode !== undefined && (statusCode === 408 || (statusCode >= 500 && statusCode < 600))) ||
        /\b(408|500|502|503|504|520|521|522|523|524|529)\b/.test(errorMessage) ||
        errorMessage.includes('UNAVAILABLE') ||
        errorMessage.includes('INTERNAL') ||
        errorMessage.includes('OVERLOADED') ||
        errorMessage.includes('Provider returned error') ||
        errorMessage.includes('Bad Gateway') ||
        errorMessage.includes('Gateway Timeout') ||
        errorMessage.includes('fetch failed') ||
        errorMessage.includes('ECONNRESET') ||
        errorMessage.includes('ETIMEDOUT') ||
        errorMessage.includes('ECONNREFUSED') ||
        errorMessage.includes('socket hang up') ||
        errorMessage.includes('Tiempo límite excedido') ||
        errorMessage.includes('JSON') ||
        errorMessage.includes('SyntaxError') ||
        errorMessage.includes('Unexpected end') ||
        errorMessage.includes('Unterminated string') ||
        errorMessage.includes('vacía');

      if ((isRateLimit || isTransient) && attempt < effectiveRetries) {
        // Exponential backoff: baseMs * 2^(attempt) + proportional random jitter
        const jitterMax = Math.max(10, Math.min(400, effectiveBaseMs));
        const backoff = effectiveBaseMs * Math.pow(2, attempt) + Math.floor(Math.random() * jitterMax + Math.min(100, effectiveBaseMs));
        console.warn(
          `[AI Retry] Intento ${attempt}/${effectiveRetries} falló (${isRateLimit ? '429 Rate Limit' : 'Error transitorio'}). Reintentando en ${backoff}ms...`
        );
        await new Promise((resolve) => setTimeout(resolve, backoff));
      } else {
        throw err;
      }
    }
  }
  throw new Error(`Excedido el número máximo de reintentos (${effectiveRetries})`);
}

/**
 * Bounded timeout guard to prevent serverless function hard-kills (HTTP 504)
 */
export async function withTimeout<T>(
  promiseFactory: (signal: AbortSignal) => Promise<T>,
  timeoutMs: number,
  operationLabel: string = 'Operación IA'
): Promise<T> {
  if (!timeoutMs || timeoutMs <= 0) {
    const controller = new AbortController();
    return promiseFactory(controller.signal);
  }

  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | null = null;

  const timeoutPromise = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      reject(
        new Error(
          `Tiempo límite excedido (${Math.round(timeoutMs / 1000)}s) en ${operationLabel}. El archivo es extenso; puedes reintentar de forma segura.`
        )
      );
    }, timeoutMs);
  });

  try {
    return await Promise.race([promiseFactory(controller.signal), timeoutPromise]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}
