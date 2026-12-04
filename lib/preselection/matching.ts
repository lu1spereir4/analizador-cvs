import type { CandidateAnalysisRecord, DocumentRecord } from '@/lib/db/types';
import { compareSalary, effectiveApplicantSalary } from './evaluation';
import type { Applicant, PreselectionBatchDocument, PreselectionData } from './types';

const MIN_EXTRACTION_CONFIDENCE = 0.85;
const placeholder = /\b(?:desconocid[oa]|unknown|anonim[oa]|nombre completo|nombre por confirmar|nombre no identificado|nombre apellido|sin nombre|sin identificar|no disponible|not identified)\b/;

function normalizeFullName(value: string | null | undefined): string | null {
  if (!value || /\p{N}/u.test(value)) return null;
  const tokens = value.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().match(/\p{L}+/gu) ?? [];
  const name = tokens.join(' ');
  return tokens.filter((token) => token.length > 1).length >= 2 && !placeholder.test(name) ? name : null;
}

export function resolveBatchDocumentIds(jobId: string, requested: readonly string[], documents: readonly DocumentRecord[]) {
  const jobDocuments = documents.filter((document) => document.job_id === jobId);
  const byId = new Map(jobDocuments.map((document) => [document.id, document]));
  const originals = new Map<string, string>();
  for (const document of jobDocuments) {
    const hash = document.sha256.toLowerCase();
    if (document.status !== 'duplicate' && !originals.has(hash)) originals.set(hash, document.id);
  }
  const ids = new Set<string>();
  for (const id of requested) {
    const document = byId.get(id);
    if (!document) return null;
    const original = originals.get(document.sha256.toLowerCase());
    if (original) ids.add(original);
  }
  return [...ids];
}

export function planBatchMatches(
  jobId: string,
  data: PreselectionData,
  documents: readonly DocumentRecord[],
  analyses: readonly CandidateAnalysisRecord[],
  readyToMatch: boolean,
): { documents: PreselectionBatchDocument[]; links: ReadonlyMap<string, string> } {
  const batchIds = data.batch?.documentIds ?? [];
  const idSet = new Set(batchIds);
  const byDocument = new Map(documents.filter((document) => document.job_id === jobId && idSet.has(document.id))
    .map((document) => [document.id, document]));
  const analysesByDocument = new Map<string, CandidateAnalysisRecord>();
  for (const analysis of analyses) {
    if (analysis.job_id !== jobId || !idSet.has(analysis.document_id)) continue;
    const previous = analysesByDocument.get(analysis.document_id);
    if (!previous || new Date(analysis.updated_at).getTime() > new Date(previous.updated_at).getTime()) {
      analysesByDocument.set(analysis.document_id, analysis);
    }
  }

  const applicantsByName = new Map<string, Applicant[]>();
  const linksByDocument = new Map<string, Applicant>();
  for (const applicant of data.applicants) {
    const name = normalizeFullName(applicant.name);
    if (name) {
      const matches = applicantsByName.get(name) ?? [];
      matches.push(applicant);
      applicantsByName.set(name, matches);
    }
    if (applicant.documentId) linksByDocument.set(applicant.documentId, applicant);
  }
  const nameCounts = new Map<string, number>();
  for (const analysis of analysesByDocument.values()) {
    const name = normalizeFullName(analysis.candidate_profile?.fullName);
    if (name) nameCounts.set(name, (nameCounts.get(name) ?? 0) + 1);
  }

  const selected = new Set(data.selectedIds.slice(0, data.settings.topCount));
  const preventAutoLink = new Set(data.preventAutoLinkDocumentIds);
  const canLink = (applicant: Applicant) => selected.has(applicant.id) &&
    compareSalary(effectiveApplicantSalary(applicant), data.settings.budget) === 'compatible';
  const links = new Map<string, string>();

  const rows = batchIds.map((documentId): PreselectionBatchDocument => {
    const document = byDocument.get(documentId);
    const analysis = analysesByDocument.get(documentId);
    const rawName = analysis?.candidate_profile?.fullName;
    const name = normalizeFullName(rawName);
    const existing = linksByDocument.get(documentId);
    const base = {
      documentId, fileName: document?.original_filename ?? 'CV no disponible',
      extractedName: name ? rawName?.trim() ?? null : null,
      applicantId: existing?.id ?? null,
    };

    if (!document || document.status === 'failed' || document.status === 'duplicate') {
      return { ...base, status: 'failed', reason: 'El CV no está disponible o no terminó su análisis.' };
    }
    if (document.status === 'uploaded' || document.status === 'queued') {
      return { ...base, status: 'pending', reason: null };
    }
    if (document.status === 'processing' || document.status === 'retrying') {
      return { ...base, status: 'processing', reason: null };
    }
    if (existing) {
      return canLink(existing)
        ? { ...base, status: 'linked', reason: null }
        : { ...base, status: 'outside_top', reason: 'El CV pertenece a una postulación fuera del Top vigente.' };
    }
    if (preventAutoLink.has(documentId)) {
      return { ...base, status: 'needs_review', reason: 'La vinculación se retiró manualmente. Puedes asignar el CV a la postulación correcta.' };
    }
    if (!readyToMatch) return { ...base, status: 'processing', reason: 'Pendiente de comparar el lote completo.' };
    if (!name) return { ...base, status: 'needs_review', reason: 'El nombre completo no se pudo identificar en el CV.' };

    const documentMeta = analysis?.criterion_evaluation?.documentMeta;
    if (document.status === 'needs_review' || !documentMeta || documentMeta.needsManualReview ||
      !Number.isFinite(documentMeta.extractionConfidence) || documentMeta.extractionConfidence < MIN_EXTRACTION_CONFIDENCE) {
      return { ...base, status: 'needs_review', reason: 'El nombre extraído necesita confirmación antes de vincular.' };
    }
    const matches = applicantsByName.get(name) ?? [];
    if (matches.length === 0) {
      return { ...base, status: 'needs_review', reason: 'El nombre completo no coincide con el reporte de postulaciones.' };
    }
    if (matches.length > 1 || (nameCounts.get(name) ?? 0) > 1) {
      return { ...base, status: 'needs_review', reason: 'Hay más de una postulación o CV con el mismo nombre.' };
    }

    const [applicant] = matches;
    if (!canLink(applicant)) {
      return { ...base, status: 'outside_top', reason: 'El CV coincide con una postulación fuera del Top vigente.' };
    }
    if (applicant.documentId) {
      return { ...base, status: 'needs_review', reason: 'La postulación ya tiene otro CV vinculado.' };
    }

    links.set(applicant.id, documentId);
    return { ...base, status: 'linked', applicantId: applicant.id, reason: null };
  });

  return { documents: rows, links };
}
