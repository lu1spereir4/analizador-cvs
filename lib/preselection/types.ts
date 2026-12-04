export type SalaryPeriod = 'monthly' | 'annual';
export type SalaryBasis = 'net' | 'gross';

export interface SalaryContext {
  currency: string | null;
  period: SalaryPeriod | null;
  basis: SalaryBasis | null;
}

export const DEFAULT_SALARY_CONTEXT = { currency: 'CLP', period: 'monthly', basis: 'net' } as const satisfies SalaryContext;
export const MAX_SHORTLIST = 200;

export interface Salary extends SalaryContext {
  raw: string | null;
  minimum: number | null;
  maximum: number | null;
}

export interface SalaryBand {
  currency: string;
  period: SalaryPeriod;
  basis: SalaryBasis;
  minimum: number | null;
  maximum: number;
}

export interface PreselectionSettings {
  budget: SalaryBand | null;
  salaryDefaults: SalaryContext;
  topCount: number;
}

export interface ImportedApplicant {
  sourceKey: string;
  sourceRow: number;
  name: string;
  headline: string | null;
  currentRole: string | null;
  company: string | null;
  currentRoleStart: string | null;
  degree: string | null;
  institution: string | null;
  appliedAt: string | null;
  linkedinUrl: string | null;
  salary: Salary;
  answers: Array<{ question: string; answer: string }>;
}

export interface RecruiterImport {
  sourceJobId: string | null;
  sourceJobTitle: string | null;
  sourceJobUrl: string | null;
  applicants: ImportedApplicant[];
  warnings: string[];
}

export interface PreselectionSource extends Omit<RecruiterImport, 'applicants'> {
  importedAt: string;
}

export type EvidenceSourceType = 'candidate' | 'recruiter' | 'authorized_web';

export interface EvidenceFinding {
  criterionId: string;
  label: string;
  excerpt: string;
}

export interface EvidenceReview {
  id: string;
  sourceType: EvidenceSourceType;
  sourceTitle: string;
  sourceUrl: string | null;
  sourceDate: string;
  analyzedAt: string;
  findings: EvidenceFinding[];
  questions: string[];
  mode: 'ai' | 'deterministic';
}

export interface Applicant extends ImportedApplicant {
  id: string;
  documentId: string | null;
  salaryOverride?: SalaryBand | null;
  evidence: EvidenceReview[];
}

export interface PreselectionData {
  source: PreselectionSource | null;
  settings: PreselectionSettings;
  applicants: Applicant[];
  selectedIds: string[];
  batch?: { id: string; documentIds: string[] };
  preventAutoLinkDocumentIds?: string[];
}

export interface PreselectionBatchDocument {
  documentId: string;
  fileName: string;
  extractedName: string | null;
  applicantId: string | null;
  status: 'pending' | 'processing' | 'linked' | 'outside_top' | 'needs_review' | 'failed';
  reason: string | null;
}

export interface PreselectionBatchResponse {
  version: number;
  batch: {
    id: string;
    status: 'processing' | 'completed' | 'partial_failure' | 'interrupted';
    totalDocuments: number;
    processedDocuments: number;
    linkedDocuments: number;
    reviewDocuments: number;
    documents: PreselectionBatchDocument[];
  } | null;
}

export type ProfileOrientation = 'technical' | 'management' | 'executive' | 'mixed' | 'unknown';
export type SalaryCompatibility = 'compatible' | 'overlaps' | 'above' | 'below' | 'unknown';

export interface ApplicantView extends Omit<Applicant, 'sourceKey' | 'answers'> {
  effectiveSalary: Salary;
  compatibility: SalaryCompatibility;
  eligibleForTop: boolean;
  orientation: ProfileOrientation;
  orientationEvidence: string[];
  score: number | null;
  criteriaMatched: number;
  criteriaTotal: number;
  findings: EvidenceFinding[];
  reason: string;
  verify: string;
  documentName: string | null;
  documentStatus: import('../db/types').DocumentStatus | null;
  rank: number;
}

export interface PreselectionView {
  version: number;
  source: PreselectionSource | null;
  settings: PreselectionSettings;
  applicants: ApplicantView[];
  selectedIds: string[];
  suggestedIds: string[];
  hasStructuredProfile: boolean;
}

export const ORIENTATION_LABELS = {
  technical: 'Técnica',
  management: 'De gestión',
  executive: 'Gerencial',
  mixed: 'Mixta',
  unknown: 'Evidencia insuficiente',
} satisfies Record<ProfileOrientation, string>;

export const SALARY_COMPATIBILITY_LABELS = {
  compatible: 'Dentro del tope',
  overlaps: 'Rango cruza el tope',
  above: 'Sobre el tope',
  below: 'Bajo la banda',
  unknown: 'Por confirmar',
} satisfies Record<SalaryCompatibility, string>;
