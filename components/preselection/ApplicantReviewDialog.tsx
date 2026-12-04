'use client';

import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { ExternalLink, FileUp, Link2, Loader2, X } from 'lucide-react';
import type { DocumentRecord } from '@/lib/db/types';
import {
  ORIENTATION_LABELS,
  SALARY_COMPATIBILITY_LABELS,
  type ApplicantView,
  type EvidenceSourceType,
  type PreselectionView,
} from '@/lib/preselection/types';
import { computeFileSha256, uploadCandidateFile } from '@/lib/storage/uploadClient';
import LinkedInProfileLink from './LinkedInProfileLink';
import { jsonRequest, preselectionRequest } from './client';
import {
  bandTone, buttonClass, formatClpAmount, formatSalaryAmount, formatSalaryContext, inputClass, labelClass,
  monthlyNetClp, orientationTone, parseClpAmount, pillClass, primaryButtonClass,
} from './presentation';

const sourceLabels: Record<EvidenceSourceType, string> = {
  candidate: 'Aportada por el postulante',
  recruiter: 'Revisada por el reclutador',
  authorized_web: 'Fuente web autorizada',
};

function evidenceHref(value: string | null) {
  if (!value) return null;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.username && !url.password ? url.href : null;
  } catch {
    return null;
  }
}

function correctionInput(applicant: ApplicantView) {
  const { effectiveSalary } = applicant;
  if (effectiveSalary.currency !== 'CLP' || effectiveSalary.period !== 'monthly' ||
    effectiveSalary.basis !== 'net' || effectiveSalary.minimum === null ||
    effectiveSalary.minimum !== effectiveSalary.maximum) return '';
  return formatClpAmount(effectiveSalary.minimum);
}

interface Props {
  jobId: string;
  version: number;
  applicant: ApplicantView;
  approved: boolean;
  canAnalyzeEvidence: boolean;
  attachedDocumentIds: Set<string>;
  onUpdate: (view: PreselectionView) => void;
  onClose: () => void;
}

export default function ApplicantReviewDialog({
  jobId, version, applicant, approved, canAnalyzeEvidence, attachedDocumentIds, onUpdate, onClose,
}: Props) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const headingId = useId();
  const [tab, setTab] = useState<'profile' | 'evidence'>('profile');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [salaryDraft, setSalaryDraft] = useState(() => correctionInput(applicant));
  const [documents, setDocuments] = useState<DocumentRecord[] | null>(null);
  const [documentId, setDocumentId] = useState('');
  const [evidence, setEvidence] = useState({
    sourceType: 'candidate' as EvidenceSourceType,
    sourceTitle: '',
    sourceUrl: '',
    sourceDate: '',
    text: '',
    authorized: false,
  });
  const base = `/api/jobs/${jobId}/preselection`;

  useEffect(() => {
    const dialog = dialogRef.current;
    if (dialog && !dialog.open) dialog.showModal();
  }, []);

  async function run(operation: () => Promise<void>, success?: string) {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await operation();
      if (success) setNotice(success);
    } catch (operationError) {
      setError(operationError instanceof Error ? operationError.message : 'No se pudo completar la operación.');
    } finally {
      setBusy(false);
    }
  }

  async function saveSalary(reset = false) {
    await run(async () => {
      const amount = reset ? null : parseClpAmount(salaryDraft);
      const salary = amount === null ? null : { ...monthlyNetClp, minimum: amount, maximum: amount };
      const view = await preselectionRequest<PreselectionView>(base, jsonRequest('PATCH', {
        version, salaryCorrection: { applicantId: applicant.id, salary },
      }));
      onUpdate(view);
      const updated = view.applicants.find((item) => item.id === applicant.id);
      if (updated) setSalaryDraft(correctionInput(updated));
    }, reset ? 'Se restauró la renta importada.' : 'Renta actualizada.');
  }

  async function uploadCv(file: File) {
    await run(async () => {
      const sha256 = await computeFileSha256(file);
      const blobPath = await uploadCandidateFile(jobId, file, 'cvs');
      const result = await preselectionRequest<{ view: PreselectionView }>(
        `${base}/attachment`,
        jsonRequest('POST', { applicantId: applicant.id, original_filename: file.name, blob_path: blobPath, sha256 }),
      );
      onUpdate(result.view);
    }, 'El CV quedó vinculado a esta postulación.');
  }

  async function loadExistingDocuments() {
    await run(async () => {
      const result = await preselectionRequest<{ documents: DocumentRecord[] }>(`/api/jobs/${jobId}/documents`);
      setDocuments(result.documents.filter((doc) => doc.status !== 'duplicate' && !attachedDocumentIds.has(doc.id)));
    });
  }

  async function linkExistingDocument(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    await run(async () => {
      const result = await preselectionRequest<{ view: PreselectionView }>(
        `${base}/attachment`, jsonRequest('POST', { applicantId: applicant.id, documentId }),
      );
      onUpdate(result.view);
      setDocuments(null);
      setDocumentId('');
    }, 'El CV quedó vinculado a esta postulación.');
  }

  function unlinkCv() {
    void run(async () => {
      const view = await preselectionRequest<PreselectionView>(base, jsonRequest('PATCH', {
        version, unlinkApplicantId: applicant.id,
      }));
      onUpdate(view);
      setDocuments(null);
      setDocumentId('');
    }, 'Vínculo retirado. El archivo está disponible entre los CV de la vacante.');
  }

  async function analyzeEvidence(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    await run(async () => {
      const view = await preselectionRequest<PreselectionView>(
        `${base}/evidence`,
        jsonRequest('POST', {
          applicantId: applicant.id,
          version,
          ...evidence,
          sourceUrl: evidence.sourceUrl.trim() || null,
        }),
      );
      onUpdate(view);
      setEvidence((previous) => ({
        ...previous, sourceTitle: '', sourceUrl: '', sourceDate: '', text: '', authorized: false,
      }));
    }, 'Revisión de evidencia guardada.');
  }

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={headingId}
      onClose={onClose}
      onCancel={(event) => { if (busy) event.preventDefault(); }}
      className="m-auto max-h-[90vh] w-[min(94vw,48rem)] overflow-y-auto rounded-2xl border border-slate-200 bg-white p-0 text-slate-900 shadow-xl backdrop:bg-slate-950/55"
    >
      <header className="flex items-start justify-between gap-3 border-b border-slate-200 px-5 py-4 sm:px-6">
        <div className="min-w-0">
          <h2 id={headingId} className="break-words text-xl font-extrabold tracking-tight">{applicant.name}</h2>
          <p className="mt-1 break-words text-sm text-slate-600">
            {[applicant.currentRole || applicant.headline, applicant.company].filter(Boolean).join(' · ')}
          </p>
          <LinkedInProfileLink href={applicant.linkedinUrl} className="mt-2" />
        </div>
        <button
          type="button"
          aria-label="Cerrar revisión"
          disabled={busy}
          onClick={() => dialogRef.current?.close()}
          className={buttonClass}
        >
          <X size={17} strokeWidth={1.75} aria-hidden="true" />
        </button>
      </header>

      <div className="flex flex-wrap gap-2 border-b border-slate-200 px-5 py-2 sm:px-6">
        {(['profile', 'evidence'] as const).map((option) => (
          <button
            key={option}
            type="button"
            aria-pressed={tab === option}
            onClick={() => setTab(option)}
            className={`rounded-md px-3 py-2 text-xs font-semibold focus-visible:outline focus-visible:outline-indigo-600 ${tab === option ? 'bg-indigo-50 text-indigo-800' : 'text-slate-600 hover:bg-slate-100'}`}
          >
            {option === 'profile' ? 'Perfil y CV' : 'Evidencia adicional'}
          </button>
        ))}
      </div>

      <div className="space-y-5 px-5 py-4 sm:px-6">
        {error && <p role="alert" className="rounded-lg bg-rose-50 p-3 text-sm text-rose-800">{error}</p>}
        {notice && <p role="status" className="rounded-lg bg-emerald-50 p-3 text-sm text-emerald-800">{notice}</p>}
        {busy && <p role="status" className="inline-flex items-center gap-2 text-xs text-slate-600">
          <Loader2 size={15} className="animate-spin" aria-hidden="true" /> Procesando…
        </p>}

        {tab === 'profile' ? (
          <>
            <section className="space-y-2.5">
              <div className="flex flex-wrap gap-2">
                <span className={`${pillClass} ${orientationTone[applicant.orientation]}`}>{ORIENTATION_LABELS[applicant.orientation]}</span>
                <span className={`${pillClass} ${bandTone[applicant.compatibility]}`}>{SALARY_COMPATIBILITY_LABELS[applicant.compatibility]}</span>
                <span className="text-xs text-slate-600 tabular-nums">Fila {applicant.sourceRow} del reporte</span>
              </div>
              {[applicant.degree, applicant.institution, applicant.currentRoleStart].some(Boolean) && (
                <p className="break-words text-xs text-slate-600">
                  {[applicant.degree, applicant.institution, applicant.currentRoleStart && `Inicio en el cargo ${applicant.currentRoleStart}`]
                    .filter(Boolean).join(' · ')}
                </p>
              )}
              <p className="break-words text-sm text-slate-700">{applicant.reason}</p>
              <p className="break-words text-sm text-slate-700"><strong>Por validar</strong> {applicant.verify}</p>
              {applicant.orientationEvidence.length > 0 && (
                <ul className="space-y-1 text-sm text-slate-600">
                  {applicant.orientationEvidence.map((signal) => <li key={signal} className="break-words">{signal}</li>)}
                </ul>
              )}
              {applicant.findings.length > 0 && (
                <ul className="divide-y divide-slate-200 rounded-lg border border-slate-200 text-sm text-slate-700">
                  {applicant.findings.map((finding, index) => (
                    <li key={`${finding.criterionId}-${index}`} className="break-words px-3 py-2">
                      <strong>{finding.label}</strong>
                      <p className="text-xs text-slate-600">{finding.excerpt}</p>
                    </li>
                  ))}
                </ul>
              )}
            </section>

            <section className="space-y-2.5 border-t border-slate-200 pt-4">
              <h3 className="text-sm font-bold">Renta declarada</h3>
              <p className="break-words text-sm text-slate-700">
                <strong className="tabular-nums">{formatSalaryAmount(applicant.effectiveSalary) || 'Monto por confirmar'}</strong>
                {formatSalaryContext(applicant.effectiveSalary) && ` · ${formatSalaryContext(applicant.effectiveSalary)}`}
              </p>
              {applicant.salary.raw && <p className="break-words text-xs text-slate-600">Respuesta original · {applicant.salary.raw}</p>}
              <details>
                <summary className="cursor-pointer text-xs font-bold text-indigo-700">Confirmar o corregir renta</summary>
                <form onSubmit={(event) => { event.preventDefault(); void saveSalary(); }} className="mt-3 space-y-3">
                  <label className={labelClass + ' max-w-xs'}>
                    Renta confirmada líquida mensual (CLP)
                    <input type="text" inputMode="numeric" required maxLength={20} disabled={busy}
                      value={salaryDraft} onChange={(event) => setSalaryDraft(event.target.value)}
                      placeholder="Ej. 1.500.000" className={inputClass + ' tabular-nums'} />
                  </label>
                  <div className="flex flex-wrap gap-2">
                    <button type="submit" disabled={busy} className={primaryButtonClass}>Guardar renta</button>
                    {applicant.salaryOverride && (
                      <button type="button" disabled={busy} onClick={() => void saveSalary(true)} className={buttonClass}>
                        Restaurar renta importada
                      </button>
                    )}
                  </div>
                </form>
              </details>
            </section>

            <section className="space-y-2.5 border-t border-slate-200 pt-4">
              <h3 className="text-sm font-bold">Currículum</h3>
              {applicant.documentName ? (
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="min-w-0 break-words text-sm text-emerald-800"><strong>CV vinculado</strong> · {applicant.documentName}</p>
                  <button type="button" onClick={unlinkCv} disabled={busy} className={buttonClass}>
                    Desvincular CV
                  </button>
                </div>
              ) : approved ? (
                <>
                  <div className="flex flex-wrap items-center gap-2">
                    <label className={`${primaryButtonClass} ${busy ? 'pointer-events-none opacity-45' : 'cursor-pointer'} focus-within:outline focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-indigo-600`}>
                      <FileUp size={15} strokeWidth={1.75} aria-hidden="true" />
                      Cargar CV de {applicant.name}
                      <input
                        type="file"
                        accept=".pdf,.docx,.doc,.txt,.rtf,.png,.jpg,.jpeg,.webp"
                        disabled={busy}
                        className="sr-only"
                        onChange={(event) => {
                          const file = event.target.files?.[0];
                          event.target.value = '';
                          if (file) void uploadCv(file);
                        }}
                      />
                    </label>
                    {documents === null && (
                      <button type="button" disabled={busy} onClick={loadExistingDocuments} className={buttonClass}>
                        <Link2 size={15} strokeWidth={1.75} aria-hidden="true" /> Vincular CV ya cargado
                      </button>
                    )}
                  </div>
                  {documents && (documents.length ? (
                    <form onSubmit={linkExistingDocument} className="flex flex-wrap items-end gap-2">
                      <label className={`${labelClass} min-w-48 flex-1`}>
                        Documento de esta vacante
                        <select value={documentId} onChange={(event) => setDocumentId(event.target.value)} className={inputClass}>
                          <option value="">Seleccionar documento</option>
                          {documents.map((doc) => <option key={doc.id} value={doc.id}>{doc.original_filename}</option>)}
                        </select>
                      </label>
                      <button type="submit" className={buttonClass} disabled={busy || !documentId}>Vincular</button>
                    </form>
                  ) : <p className="text-xs text-slate-500">No hay CV cargados disponibles para vincular.</p>)}
                </>
              ) : <p className="text-sm text-slate-600">Continúa a los CV con esta persona en el Top para vincular su archivo.</p>}
            </section>
          </>
        ) : (
          <>
            <form onSubmit={analyzeEvidence} className="space-y-3">
              {!canAnalyzeEvidence && <p className="text-sm text-slate-600">Estructura primero los requisitos de la vacante.</p>}
              <fieldset disabled={busy || !canAnalyzeEvidence} className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <label className={labelClass}>
                  Tipo de fuente
                  <select
                    className={inputClass}
                    value={evidence.sourceType}
                    onChange={(event) => setEvidence({ ...evidence, sourceType: event.target.value as EvidenceSourceType })}
                  >
                    {Object.entries(sourceLabels).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
                  </select>
                </label>
                <label className={labelClass}>
                  Título de la fuente
                  <input required minLength={3} maxLength={120} className={inputClass} value={evidence.sourceTitle}
                    onChange={(event) => setEvidence({ ...evidence, sourceTitle: event.target.value })} />
                </label>
                <label className={labelClass}>
                  URL de origen {evidence.sourceType === 'authorized_web' ? '' : '(opcional)'}
                  <input type="url" pattern="https://.+" maxLength={500} required={evidence.sourceType === 'authorized_web'} className={inputClass}
                    value={evidence.sourceUrl} onChange={(event) => setEvidence({ ...evidence, sourceUrl: event.target.value })} />
                </label>
                <label className={labelClass}>
                  Fecha de la evidencia
                  <input type="date" required className={inputClass} value={evidence.sourceDate}
                    onChange={(event) => setEvidence({ ...evidence, sourceDate: event.target.value })} />
                </label>
                <label className={`${labelClass} sm:col-span-2`}>
                  Extracto profesional relacionado con el cargo
                  <textarea rows={5} required minLength={20} maxLength={10000} className={inputClass} value={evidence.text}
                    onChange={(event) => setEvidence({ ...evidence, text: event.target.value })} />
                </label>
                <label className="flex items-start gap-2 text-sm text-slate-700 sm:col-span-2">
                  <input type="checkbox" required checked={evidence.authorized} className="mt-0.5 accent-indigo-600"
                    onChange={(event) => setEvidence({ ...evidence, authorized: event.target.checked })} />
                  Tengo autorización para usar este contenido en la revisión de la postulación.
                </label>
              </fieldset>
              <button type="submit" disabled={busy || !canAnalyzeEvidence || !evidence.authorized} className={primaryButtonClass}>
                Analizar evidencia
              </button>
            </form>

            {applicant.evidence.length > 0 && (
              <div className="space-y-3 border-t border-slate-200 pt-4">
                <h3 className="text-sm font-bold">Revisiones guardadas</h3>
                {applicant.evidence.map((review) => {
                  const href = evidenceHref(review.sourceUrl);
                  return (
                    <article key={review.id} className="space-y-2 rounded-lg border border-slate-200 p-3">
                      <h4 className="break-words text-sm font-bold">{review.sourceTitle}</h4>
                      <p className="text-xs text-slate-600 tabular-nums">
                        {sourceLabels[review.sourceType]} · {review.sourceDate} · {review.mode === 'ai' ? 'Asistencia IA' : 'Cruce por criterios'}
                      </p>
                      {href && <a href={href} target="_blank" rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 text-xs font-semibold text-indigo-700 hover:underline">
                        Abrir fuente <ExternalLink size={12} strokeWidth={1.75} aria-hidden="true" />
                      </a>}
                      {review.findings.length > 0 && <ul className="space-y-1 text-sm text-slate-700">
                        {review.findings.map((finding, index) => (
                          <li key={`${finding.criterionId}-${index}`} className="break-words">
                            <strong>{finding.label}</strong> · {finding.excerpt}
                          </li>
                        ))}
                      </ul>}
                      {review.questions.length > 0 && <>
                        <h5 className="text-xs font-bold">Preguntas sugeridas para la entrevista</h5>
                        <ul className="list-disc space-y-1 pl-5 text-sm text-slate-700">
                          {review.questions.map((question, index) => <li key={index} className="break-words">{question}</li>)}
                        </ul>
                      </>}
                    </article>
                  );
                })}
              </div>
            )}
          </>
        )}
      </div>
    </dialog>
  );
}
