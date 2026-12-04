import type { DocumentRecord, JobRecord, StructuredJobProfile } from '@/lib/db/types';
import type {
  Applicant, ApplicantView, EvidenceFinding, PreselectionData, PreselectionSettings,
  ProfileOrientation, Salary, SalaryBand, SalaryCompatibility, SalaryContext,
} from './types';
import { DEFAULT_SALARY_CONTEXT, MAX_SHORTLIST } from './types';

const stopWords = new Set([
  'al', 'como', 'con', 'cual', 'de', 'del', 'desde', 'el', 'en', 'entre', 'es', 'este',
  'experiencia', 'hasta', 'la', 'las', 'lo', 'los', 'manejo', 'nivel', 'para', 'por',
  'que', 'se', 'sin', 'sobre', 'tienes', 'tiene', 'una', 'uso', 'y',
]);

function normalized(text: string): string {
  return text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}

function evidenceTokens(text: string): Set<string> {
  return new Set(normalized(text).split(' ').filter((word) => word.length > 1 && !stopWords.has(word)));
}

export function resolveSalary(salary: Salary, defaults: SalaryContext = DEFAULT_SALARY_CONTEXT): Salary {
  return {
    ...salary,
    currency: salary.currency ?? defaults.currency,
    period: salary.period ?? defaults.period,
    basis: salary.basis ?? defaults.basis,
  };
}

function isMonthlyNetCLP({ currency, period, basis }: SalaryContext): boolean {
  return currency === DEFAULT_SALARY_CONTEXT.currency && period === DEFAULT_SALARY_CONTEXT.period &&
    basis === DEFAULT_SALARY_CONTEXT.basis;
}

export function compareSalary(salary: Salary, budget: SalaryBand | null): SalaryCompatibility {
  if (!budget || !isMonthlyNetCLP(budget) || !Number.isFinite(budget.maximum) || budget.maximum <= 0 ||
    !isMonthlyNetCLP(salary) || salary.minimum === null || salary.maximum === null ||
    !Number.isFinite(salary.minimum) || !Number.isFinite(salary.maximum) || salary.minimum <= 0 || salary.maximum < salary.minimum) {
    return 'unknown';
  }

  if (salary.maximum <= budget.maximum) return 'compatible';
  if (salary.minimum > budget.maximum) return 'above';
  return 'overlaps';
}

export function effectiveApplicantSalary(applicant: Pick<Applicant, 'salary' | 'salaryOverride'>): Salary {
  return resolveSalary({ ...applicant.salary, ...applicant.salaryOverride });
}

export function suggestTopIds(
  applicants: readonly Pick<ApplicantView, 'id' | 'effectiveSalary' | 'eligibleForTop' | 'rank'>[],
  topCount: number,
  draftBudget?: SalaryBand | null,
): string[] {
  return applicants
    .filter((applicant) => draftBudget === undefined
      ? applicant.eligibleForTop
      : compareSalary(applicant.effectiveSalary, draftBudget) === 'compatible')
    .sort((a, b) => a.rank - b.rank)
    .slice(0, Math.max(0, Math.min(MAX_SHORTLIST, topCount)))
    .map(({ id }) => id);
}

const orientations: Array<{ kind: Exclude<ProfileOrientation, 'mixed' | 'unknown'>; cue: RegExp }> = [
  {
    kind: 'technical',
    cue: /\b(?:analist[ao]s?|analysts?|especialistas?|specialists?|ingenier[oa]s?|developers?|desarrollador(?:a|es)?|tecnic[oa]s?|tecnolog[oa]s?|programador(?:a|es)?|contador(?:a|es)?|cientific[oa]s?|arquitect[oa]s?|engineers?|accountants?|data scientist|financial modeling|modelamiento financiero|auditor(?:a|es)?)\b/,
  },
  {
    kind: 'management',
    cue: /\b(?:coordinador(?:a|es)?|coordinacion de (?:equipos?|procesos?|proyectos?)|liderazgo de equipos?|lider de (?:equipo|proyecto)|jef[ea]s?|jefatura|supervisor(?:a|es)?|supervision de equipos?|gestion de (?:procesos?|proyectos?|equipos?)|director(?:a)? de proyectos?|project (?:director|manag(?:er|ement))|product manag(?:er|ement)|scrum master|team lead(?:er)?|operations manager)\b/,
  },
  {
    kind: 'executive',
    cue: /\b(?:gerent[ea]s?|subgerent[ea]s?|director(?:es|as?)?|direccion ejecutiva|ceo|cfo|coo|cto|vp|chief (?:finance|financial|executive|operating|technology) officer|vicepresident[ea]s?|managing director|general manager|head of|direccion estrategica|responsable del presupuesto|responsabilidad presupuestaria)\b/,
  },
];

export function classifyOrientation(applicant: Pick<Applicant, 'headline' | 'currentRole'>): {
  orientation: ProfileOrientation;
  orientationEvidence: string[];
} {
  const fields = [applicant.currentRole, applicant.headline].filter((field): field is string => Boolean(field));
  const nonExecutiveScope = /\b(?:(?:asistente|secretari[oa]|apoyo|assistant) (?:de|del|para|to)|director(?:a)? de proyectos?|project director)\b/;
  const hits = orientations.map(({ kind, cue }) => ({ kind, evidence: fields.find((field) => {
    const role = normalized(field);
    return cue.test(role) && (kind !== 'executive' || !nonExecutiveScope.test(role));
  }) }))
    .filter((hit): hit is { kind: Exclude<ProfileOrientation, 'mixed' | 'unknown'>; evidence: string } => Boolean(hit.evidence));
  return {
    orientation: hits.length > 1 ? 'mixed' : hits[0]?.kind ?? 'unknown',
    orientationEvidence: [...new Set(hits.map((hit) => hit.evidence))],
  };
}

interface PreselectionCriterion {
  id: string;
  label: string;
  category: string;
  weight: number;
}

export function getPreselectionCriteria(profile: StructuredJobProfile | null): PreselectionCriterion[] {
  if (!profile) return [];

  const criteria = [
    ...profile.mustHave.map(({ id, label, category }) => ({ id, label, category, weight: 2 })),
    ...profile.niceToHave.map(({ id, label, category }) => ({ id, label, category, weight: 1 })),
    ...profile.educationRequirements.map((label, index) => ({ id: `education-${index}`, label, category: 'education', weight: 1 })),
  ];
  const labels = new Set<string>();
  return criteria.filter((criterion) => {
    const key = normalized(criterion.label);
    if (!key || labels.has(key)) return false;
    labels.add(key);
    return true;
  }).slice(0, 60);
}

function containsCriterion(source: string, criterion: string): boolean {
  const phrase = normalized(criterion);
  if (!phrase) return false;
  if (` ${normalized(source)} `.includes(` ${phrase} `)) return true;
  const wanted = [...evidenceTokens(criterion)];
  const found = evidenceTokens(source);
  const matches = wanted.filter((word) => found.has(word)).length;
  return wanted.length > 0 && matches === wanted.length;
}

function professionalEvidence(applicant: Applicant, includeDegree: boolean): string[] {
  const answers = applicant.answers.flatMap(({ question, answer }) => {
    const value = normalized(answer);
    if (!value || /^(?:no|false|0|n a|na|ningun[oa]?|sin experiencia|no aplica)\b/.test(value)) return [];
    return [/^(?:si|yes|true)$/.test(value) ? `${question} ${answer}` : answer];
  });
  const fields = [applicant.currentRole, applicant.headline, includeDegree ? applicant.degree : null, ...answers];
  return fields.filter((field): field is string => Boolean(field));
}

export function evaluateApplicant(applicant: Applicant, job: JobRecord, settings: PreselectionSettings) {
  const criteria = getPreselectionCriteria(job.structured_profile);
  const technicalFields = professionalEvidence(applicant, false);
  const educationFields = professionalEvidence(applicant, true);
  let matchedWeight = 0;
  const findings: EvidenceFinding[] = [];
  const unconfirmed: string[] = [];
  for (const criterion of criteria) {
    const fields = criterion.category === 'education' ? educationFields : technicalFields;
    const evidence = fields.find((field) => containsCriterion(field, criterion.label));
    if (evidence) {
      findings.push({ criterionId: criterion.id, label: criterion.label, excerpt: evidence.slice(0, 180) });
      matchedWeight += criterion.weight;
    } else {
      unconfirmed.push(criterion.label);
    }
  }

  const criteriaWeight = criteria.reduce((sum, criterion) => sum + criterion.weight, 0);
  const score = criteriaWeight ? Math.round((100 * matchedWeight) / criteriaWeight) : null;
  const effectiveSalary = effectiveApplicantSalary(applicant);
  const compatibility = compareSalary(effectiveSalary, settings.budget);
  const jobTitle = job.structured_profile?.jobTitle || job.title;
  const titleMatch = [applicant.currentRole, applicant.headline].some((field) => field && containsCriterion(field, jobTitle));
  return {
    effectiveSalary,
    compatibility,
    eligibleForTop: compatibility === 'compatible',
    ...classifyOrientation(applicant),
    score,
    criteriaMatched: findings.length,
    criteriaTotal: criteria.length,
    findings,
    titleMatch,
    reason: findings.length ? `Señales en el reporte para ${findings.slice(0, 3).map((item) => item.label).join(', ')}.`
      : titleMatch ? 'El cargo informado coincide con la vacante. Confirma los requisitos en el CV.'
        : criteria.length ? 'El reporte aporta evidencia limitada sobre los requisitos de esta vacante.'
          : 'Configura los requisitos de la vacante para calcular el ajuste.',
    verify: unconfirmed.length ? `Confirmar ${unconfirmed.slice(0, 3).join(', ')} en el CV.`
      : 'Confirmar funciones, alcance y fechas en el CV.',
  };
}

export function rankPreselection(data: PreselectionData, job: JobRecord, documents: DocumentRecord[]): ApplicantView[] {
  const byId = new Map(documents.map((document) => [document.id, document]));
  return data.applicants.map((original) => {
    const { sourceKey: _sourceKey, answers: _answers, ...applicant } = original;
    const document = applicant.documentId ? byId.get(applicant.documentId) : undefined;
    return {
      ...applicant,
      ...evaluateApplicant(original, job, data.settings),
      documentName: document?.original_filename ?? null,
      documentStatus: document?.status ?? null,
    };
  }).sort((left, right) => (right.score ?? -1) - (left.score ?? -1)
    || Number(right.titleMatch) - Number(left.titleMatch)
    || left.sourceRow - right.sourceRow || left.id.localeCompare(right.id))
    .map(({ titleMatch: _titleMatch, ...applicant }, index) => ({ ...applicant, rank: index + 1 }));
}

export function findEvidenceInText(text: string, profile: StructuredJobProfile | null): EvidenceFinding[] {
  const segments = text.split(/\r?\n|(?<=[.!?])\s+/).map((part) => part.trim()).filter(Boolean);
  return getPreselectionCriteria(profile).flatMap(({ id, label }) => {
    const excerpt = segments.find((segment) => containsCriterion(segment, label));
    return excerpt ? [{ criterionId: id, label, excerpt: excerpt.slice(0, 220) }] : [];
  }).slice(0, 12);
}
