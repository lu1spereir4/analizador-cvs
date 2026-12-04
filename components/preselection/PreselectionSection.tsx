'use client';

import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import {
  ArrowLeft, ArrowRight, Check, ChevronDown, ChevronUp, Download, ExternalLink, FileSpreadsheet,
  FolderArchive, Loader2, Play, RefreshCw, Search,
} from 'lucide-react';
import { suggestTopIds } from '@/lib/preselection/evaluation';
import {
  ORIENTATION_LABELS,
  type PreselectionSettings,
  type PreselectionView,
  type ProfileOrientation,
} from '@/lib/preselection/types';
import ApplicantReviewDialog from './ApplicantReviewDialog';
import ApplicantTable from './ApplicantTable';
import CvBatchSection from './CvBatchSection';
import { jsonRequest, preselectionRequest } from './client';
import {
  buttonClass, formatClpAmount, inputClass, labelClass, monthlyNetClp, panelClass,
  parseClpAmount, primaryButtonClass,
} from './presentation';

interface Props {
  jobId: string;
  topCount: number;
  onOpenCvAnalysis: () => void;
}

type Step = 1 | 2 | 3;
type Action = 'loading' | 'import' | 'selection' | 'download' | 'analysis' | 'profile';
type Draft = { version: number; topCount: number; ids: string[]; step: 2 | 3 };

const steps = ['Importar reporte', 'Elegir Top', 'Descargar y analizar CV'] as const;
const actionLabels: Record<Action, string> = {
  loading: 'Cargando preselección',
  import: 'Preparando postulaciones',
  selection: 'Guardando selección',
  download: 'Preparando Excel',
  analysis: 'Iniciando análisis',
  profile: 'Preparando criterios del cargo',
};

function validTopCount(value: number) {
  return Number.isInteger(value) && value >= 1 && value <= 200;
}

function savedCap(settings: PreselectionSettings): number | null {
  const budget = settings.budget;
  return budget?.currency === 'CLP' && budget.basis === 'net' && budget.period === 'monthly'
    ? budget.maximum
    : null;
}

function eligibleIds(view: PreselectionView, ids: string[]) {
  const eligible = new Set(view.applicants.filter((applicant) => applicant.eligibleForTop).map(({ id }) => id));
  return ids.filter((id) => eligible.has(id));
}

function getDraft(key: string, view: PreselectionView): Draft | null {
  try {
    const value = window.sessionStorage.getItem(key);
    if (!value) return null;
    const draft = JSON.parse(value) as Partial<Draft>;
    const count = draft.topCount;
    if (count === undefined || !validTopCount(count) || !Array.isArray(draft.ids) ||
      draft.ids.length > count || new Set(draft.ids).size !== draft.ids.length ||
      eligibleIds(view, draft.ids).length !== draft.ids.length) return null;
    const restoresSavedTop = draft.step === 3 && count === view.settings.topCount &&
      draft.ids.length === view.selectedIds.length && draft.ids.every((id, index) => id === view.selectedIds[index]);
    if (draft.version !== view.version && !restoresSavedTop) return null;
    return { version: view.version, topCount: count, ids: draft.ids, step: draft.step === 3 ? 3 : 2 };
  } catch {
    return null;
  }
}

function searchable(value: string) {
  return value.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase();
}

function recruiterJobUrl(value: string | null | undefined) {
  if (!value) return null;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.username && !url.password && !url.port &&
      /^(?:[a-z0-9-]+\.)?linkedin\.com$/i.test(url.hostname) &&
      /^\/(?:jobs\/view\/[^/]+|talent\/[^/]+)/i.test(url.pathname) ? url.href : null;
  } catch {
    return null;
  }
}

export default function PreselectionSection({ jobId, topCount, onOpenCvAnalysis }: Props) {
  const base = '/api/jobs/' + jobId + '/preselection';
  const draftKey = 'talentrank:preselection:' + jobId;
  const busyRef = useRef(false);
  const [view, setView] = useState<PreselectionView | null>(null);
  const [step, setStep] = useState<Step>(1);
  const [busy, setBusy] = useState<Action | null>('loading');
  const [batchBusy, setBatchBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [maximum, setMaximum] = useState('');
  const [target, setTarget] = useState(String(topCount));
  const [draftIds, setDraftIds] = useState<string[]>([]);
  const [query, setQuery] = useState('');
  const [orientation, setOrientation] = useState<ProfileOrientation | ''>('');
  const [onlySelected, setOnlySelected] = useState(true);
  const [page, setPage] = useState(1);
  const [reviewId, setReviewId] = useState<string | null>(null);

  function clearFilters() {
    setQuery('');
    setOrientation('');
    setPage(1);
  }

  function loadState(result: PreselectionView, key: string, refreshSuggestions = false) {
    setView(result);
    const cap = savedCap(result.settings);
    setMaximum(cap ? formatClpAmount(cap) : '');
    const draft = refreshSuggestions ? null : getDraft(key, result);
    const nextTop = draft?.topCount ?? result.settings.topCount;
    setTarget(String(nextTop));
    const savedSelection = eligibleIds(result, result.selectedIds);
    setDraftIds(draft?.ids ?? (!refreshSuggestions && savedSelection.length
      ? savedSelection
      : suggestTopIds(result.applicants, nextTop)));
    setOnlySelected(true);
    clearFilters();
    const canRestoreCvStep = draft?.step === 3 && draft.ids.length === result.selectedIds.length &&
      draft.ids.every((id, index) => id === result.selectedIds[index]);
    setStep(result.source && cap ? (canRestoreCvStep ? 3 : 2) : 1);
  }

  useEffect(() => {
    const controller = new AbortController();
    preselectionRequest<PreselectionView>(base, { signal: controller.signal })
      .then((result) => { if (!controller.signal.aborted) loadState(result, draftKey); })
      .catch((requestError: Error) => { if (!controller.signal.aborted) setError(requestError.message); })
      .finally(() => { if (!controller.signal.aborted) setBusy(null); });
    return () => controller.abort();
  }, [base, draftKey]);

  const targetCount = Number(target);
  const validTarget = validTopCount(targetCount);

  useEffect(() => {
    if (!view || !validTarget || step === 1) return;
    try {
      const draft: Draft = { version: view.version, topCount: targetCount, ids: draftIds, step };
      window.sessionStorage.setItem(draftKey, JSON.stringify(draft));
    } catch {
      // A blocked session store does not affect remote persistence on continuation or export.
    }
  }, [view, validTarget, step, targetCount, draftIds, draftKey]);

  async function run(action: Action, operation: () => Promise<void>, success?: string) {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(action);
    setError('');
    setNotice('');
    try {
      await operation();
      if (success) setNotice(success);
    } catch (operationError) {
      setError(operationError instanceof Error ? operationError.message : 'No se pudo completar la operación.');
    } finally {
      busyRef.current = false;
      setBusy(null);
    }
  }

  async function continueImport(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!view || (!file && !view.source)) return;
    await run('import', async () => {
      const amount = parseClpAmount(maximum);
      const settings: PreselectionSettings = {
        ...view.settings,
        budget: { ...monthlyNetClp, minimum: null, maximum: amount },
        salaryDefaults: monthlyNetClp,
        topCount: validTarget ? targetCount : view.settings.topCount,
      };
      const changedCap = savedCap(view.settings) !== amount;
      let next = view;
      if (file) {
        const body = new FormData();
        body.append('file', file);
        body.append('preview', 'false');
        body.append('version', String(view.version));
        body.append('settings', JSON.stringify(settings));
        next = await preselectionRequest<PreselectionView>(base + '/import', { method: 'POST', body });
      } else if (changedCap) {
        next = await preselectionRequest<PreselectionView>(
          base, jsonRequest('PATCH', { version: view.version, settings }),
        );
      }
      loadState(next, draftKey, Boolean(file) || changedCap);
      setFile(null);
    });
  }

  function updateTop(value: string) {
    setTarget(value);
    const count = Number(value);
    setDraftIds(view && validTopCount(count) ? suggestTopIds(view.applicants, count) : []);
    setOnlySelected(true);
    clearFilters();
    setError('');
  }

  const selectedIds = useMemo(() => new Set(draftIds), [draftIds]);
  const positions = useMemo(() => new Map(draftIds.map((id, index) => [id, index + 1])), [draftIds]);
  const applicantsById = useMemo(
    () => new Map((view?.applicants ?? []).map((applicant) => [applicant.id, applicant])), [view?.applicants],
  );
  const attachedIds = useMemo(
    () => new Set((view?.applicants ?? []).flatMap((applicant) => applicant.documentId ? [applicant.documentId] : [])),
    [view?.applicants],
  );
  const cvCount = draftIds.filter((id) => applicantsById.get(id)?.documentId).length;
  const pendingCvCount = draftIds.filter((id) => {
    const applicant = applicantsById.get(id);
    return applicant?.documentId && ['uploaded', 'queued', 'failed', 'retrying'].includes(applicant.documentStatus ?? '');
  }).length;
  const eligibleCount = view?.applicants.filter((applicant) => applicant.eligibleForTop).length ?? 0;
  const cap = view ? savedCap(view.settings) : null;
  const canContinue = validTarget && draftIds.length > 0 && draftIds.length <= targetCount;
  const versionSuffix = view ? '?version=' + view.version : '';
  const reviewApplicant = reviewId ? applicantsById.get(reviewId) : null;
  const linkedInJob = recruiterJobUrl(view?.source?.sourceJobUrl);

  const visibleRows = useMemo(() => {
    const source = step === 3 || onlySelected
      ? draftIds.flatMap((id) => applicantsById.get(id) ?? [])
      : view?.applicants ?? [];
    if (step === 3) return source;
    const term = searchable(query.trim());
    return source.filter((applicant) => (!orientation || applicant.orientation === orientation) &&
      (!term || searchable([applicant.name, applicant.headline, applicant.currentRole, applicant.company]
        .filter(Boolean).join(' ')).includes(term)));
  }, [step, onlySelected, draftIds, applicantsById, view?.applicants, query, orientation]);

  function toggleSelection(id: string) {
    if (!applicantsById.get(id)?.eligibleForTop) return;
    if (selectedIds.has(id)) {
      setDraftIds((current) => current.filter((selected) => selected !== id));
      setError('');
    } else if (validTarget && draftIds.length < targetCount) {
      setDraftIds((current) => [...current, id]);
      setError('');
    } else {
      setError('Quita una persona del Top o aumenta la cantidad.');
    }
  }

  function moveApplicant(index: number, delta: -1 | 1) {
    const position = index + delta;
    if (position < 0 || position >= draftIds.length) return;
    setDraftIds((current) => {
      const moved = [...current];
      [moved[index], moved[position]] = [moved[position], moved[index]];
      return moved;
    });
  }

  function onReviewUpdated(next: PreselectionView) {
    setView(next);
    setDraftIds((current) => {
      if (step === 3) return next.selectedIds;
      const previousSuggestion = view && validTarget ? suggestTopIds(view.applicants, targetCount) : [];
      const wasAutomatic = previousSuggestion.length === current.length &&
        previousSuggestion.every((id, index) => id === current[index]);
      return wasAutomatic && validTarget
        ? suggestTopIds(next.applicants, targetCount)
        : eligibleIds(next, current);
    });
  }

  async function persistSelection(): Promise<PreselectionView> {
    if (!view || !canContinue) throw new Error('Selecciona al menos una persona que cumpla el tope de renta.');
    if (view.settings.topCount === targetCount && view.selectedIds.length === draftIds.length &&
      view.selectedIds.every((id, index) => id === draftIds[index])) return view;

    const result = await preselectionRequest<PreselectionView>(base, jsonRequest('PATCH', {
      version: view.version,
      settings: { ...view.settings, topCount: targetCount },
      selectedIds: draftIds,
    }));
    setView(result);
    setDraftIds(result.selectedIds);
    return result;
  }

  function continueToCv() {
    void run('selection', async () => {
      await persistSelection();
      setPage(1);
      setStep(3);
    });
  }

  function downloadRanking() {
    void run('download', async () => {
      const result = await persistSelection();
      const response = await fetch(base + '/export/xlsx?version=' + result.version, { cache: 'no-store' });
      if (response.status === 401) window.location.assign('/login');
      if (!response.ok) {
        const failure = await response.json().catch(() => null);
        throw new Error(failure?.error || 'No se pudo descargar el Excel de la selección.');
      }
      const header = response.headers.get('Content-Disposition') ?? '';
      const encodedName = header.match(/filename\*=UTF-8''([^;]+)/i)?.[1];
      const fallback = header.match(/filename="?([^";]+)"?/i)?.[1] ?? 'Masisa_Ranking_' + result.selectedIds.length + '.xlsx';
      const filename = encodedName ? decodeURIComponent(encodedName) : fallback;
      const download = document.createElement('a');
      const url = URL.createObjectURL(await response.blob());
      download.href = url;
      download.download = filename;
      document.body.appendChild(download);
      try {
        download.click();
      } finally {
        download.remove();
        window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      }
    });
  }

  function startAnalysis() {
    void run('analysis', async () => {
      await preselectionRequest(base + '/analyze' + versionSuffix, { method: 'POST' });
      onOpenCvAnalysis();
    });
  }

  function structureProfile() {
    void run('profile', async () => {
      await preselectionRequest('/api/jobs/' + jobId + '/parse-profile', { method: 'POST' });
      onReviewUpdated(await preselectionRequest<PreselectionView>(base));
    }, 'Los criterios del cargo están listos.');
  }

  return (
    <div className="space-y-4">
      <section aria-labelledby="preselection-title" className={panelClass}>
        <h2 id="preselection-title" className="text-lg font-extrabold tracking-tight text-slate-950">Preselección de postulantes</h2>
        <ol aria-label="Pasos de preselección" className="mt-4 grid grid-cols-1 gap-2 sm:grid-cols-3">
          {steps.map((label, index) => (
            <li key={label} aria-current={index + 1 === step ? 'step' : undefined}
              className={'flex items-center gap-2 rounded-lg border px-3 py-2.5 text-xs font-semibold ' +
                (index + 1 === step ? 'border-pink-200 bg-pink-50 text-pink-900' : 'border-slate-200 text-slate-600')}>
              <span className="flex size-6 shrink-0 items-center justify-center rounded-md bg-white font-bold tabular-nums">
                {index + 1 < step ? <Check size={14} strokeWidth={2} aria-hidden="true" /> : index + 1}
              </span>
              {label}
            </li>
          ))}
        </ol>

        {busy && <p role="status" className="mt-4 flex items-center gap-2 text-xs font-semibold text-slate-600">
          <Loader2 size={15} className="animate-spin" aria-hidden="true" /> {actionLabels[busy]}…
        </p>}
        {notice && <p role="status" className="mt-4 rounded-lg bg-emerald-50 p-3 text-sm text-emerald-900">{notice}</p>}
        {error && (
          <div className="mt-4 flex flex-wrap items-center justify-between gap-2 rounded-lg bg-rose-50 p-3 text-sm text-rose-900">
            <p role="alert">{error}</p>
            <button type="button" onClick={() => void run('loading', async () => {
              loadState(await preselectionRequest<PreselectionView>(base), draftKey);
            })} disabled={!!busy || batchBusy} className={buttonClass}>
              <RefreshCw size={14} strokeWidth={1.75} aria-hidden="true" /> Recargar datos
            </button>
          </div>
        )}

        {view && step === 1 && (
          <form onSubmit={continueImport} className="mt-5 space-y-4 border-t border-slate-200 pt-5">
            <div className="grid items-start gap-4 md:grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)]">
              <div>
                <label className={labelClass}>
                  Reporte de LinkedIn Recruiter (.xlsx)
                  <input
                    type="file"
                    accept=".xlsx"
                    disabled={!!busy}
                    required={!view.source}
                    onChange={(event) => setFile(event.target.files?.[0] ?? null)}
                    className="w-full rounded-lg border border-slate-300 bg-white text-xs text-slate-700 file:mr-2 file:cursor-pointer file:border-0 file:bg-slate-100 file:px-3 file:py-2.5 file:font-semibold file:text-slate-800 disabled:opacity-50"
                  />
                </label>
                {view.source && (
                  <p className="mt-2 break-words text-xs text-slate-600 tabular-nums">
                    {view.applicants.length} postulantes importados{view.source.sourceJobTitle ? ' · ' + view.source.sourceJobTitle : ''}
                  </p>
                )}
              </div>
              <label className={labelClass}>
                Renta máxima líquida mensual (CLP)
                <input
                  type="text"
                  inputMode="numeric"
                  required
                  maxLength={20}
                  disabled={!!busy}
                  value={maximum}
                  placeholder="Ej. 1.500.000"
                  className={inputClass + ' tabular-nums'}
                  onChange={(event) => setMaximum(event.target.value)}
                />
              </label>
            </div>
            <div className="flex justify-end">
              <button type="submit" disabled={!!busy || (!file && !view.source)} className={primaryButtonClass}>
                Continuar <ArrowRight size={15} strokeWidth={1.75} aria-hidden="true" />
              </button>
            </div>
          </form>
        )}
      </section>

      {view && step === 2 && (
        <section aria-labelledby="shortlist-title" className={panelClass + ' space-y-4'}>
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h3 id="shortlist-title" className="text-base font-extrabold text-slate-950">Elegir Top de postulantes</h3>
              <p className="mt-1 text-xs text-slate-600 tabular-nums">
                {eligibleCount} de {view.applicants.length} cumplen el tope
                {cap ? ' de $' + formatClpAmount(cap) + ' líquidos al mes' : ''}
              </p>
            </div>
            <button type="button" onClick={() => setStep(1)} disabled={!!busy} className={buttonClass}>
              <ArrowLeft size={15} strokeWidth={1.75} aria-hidden="true" /> Cambiar reporte o tope
            </button>
          </div>

          {!view.hasStructuredProfile && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-amber-50 p-3 text-xs text-amber-900">
              <p>Prepara los criterios del cargo para ordenar el Top por ajuste.</p>
              <button type="button" onClick={structureProfile} disabled={!!busy} className={buttonClass}>Preparar criterios del cargo</button>
            </div>
          )}

          <div className="flex flex-wrap items-end gap-x-4 gap-y-3 rounded-xl border border-slate-200 bg-slate-50 p-3">
            <label className={labelClass + ' w-28'}>
              Tamaño del Top
              <input type="number" min={1} max={200} step={1} value={target} className={inputClass + ' tabular-nums'}
                disabled={!!busy} onChange={(event) => updateTop(event.target.value)} />
            </label>
            <div className="self-center">
              <p role="status" className="text-sm font-bold text-pink-900 tabular-nums">
                {draftIds.length} seleccionados{validTarget ? ' de ' + targetCount : ''}
              </p>
              {!validTarget && <p className="mt-1 text-xs text-slate-600">Elige una cantidad entre 1 y 200.</p>}
              {validTarget && eligibleCount < targetCount && (
                <p className="mt-1 text-xs text-slate-600">Solo {eligibleCount} postulantes tienen renta comparable dentro del tope.</p>
              )}
            </div>
          </div>

          {view.applicants.length > 0 && (
            <>
              <div className="flex flex-wrap items-end gap-3">
                <div className="flex flex-wrap gap-1">
                  {[true, false].map((selected) => (
                    <button key={String(selected)} type="button" aria-pressed={onlySelected === selected}
                      className={(onlySelected === selected ? primaryButtonClass : buttonClass) + ' tabular-nums'}
                      onClick={() => { setOnlySelected(selected); clearFilters(); }}>
                      {selected ? 'Top seleccionado (' + draftIds.length + ')' : 'Todos (' + view.applicants.length + ')'}
                    </button>
                  ))}
                </div>
                <label className={labelClass + ' min-w-40 flex-1'}>
                  Buscar postulante
                  <div className="relative">
                    <Search size={15} strokeWidth={1.75} aria-hidden="true" className="absolute left-3 top-2.5 text-slate-500" />
                    <input type="search" value={query} className={inputClass + ' pl-9'}
                      onChange={(event) => { setQuery(event.target.value); setPage(1); }} />
                  </div>
                </label>
                <label className={labelClass + ' min-w-40'}>
                  Tipo de perfil
                  <select value={orientation} className={inputClass}
                    onChange={(event) => { setOrientation(event.target.value as ProfileOrientation | ''); setPage(1); }}>
                    <option value="">Todos</option>
                    {Object.entries(ORIENTATION_LABELS).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
                  </select>
                </label>
              </div>

              <ApplicantTable
                rows={visibleRows}
                positions={positions}
                showSelectionActions
                emptyMessage={onlySelected && !draftIds.length ? 'El Top está vacío. Revisa las rentas o aumenta el tope.' : undefined}
                busy={!!busy}
                page={page}
                onPage={setPage}
                onToggle={toggleSelection}
                onReview={setReviewId}
              />

              {draftIds.length > 1 && (
                <details>
                  <summary className="cursor-pointer text-xs font-semibold text-pink-800">Cambiar el orden del Top</summary>
                  <ol className="mt-2 max-h-52 divide-y divide-slate-200 overflow-y-auto rounded-lg border border-slate-200 bg-white">
                    {draftIds.map((id, index) => {
                      const applicant = applicantsById.get(id);
                      if (!applicant) return null;
                      return (
                        <li key={id} className="flex items-center gap-2 px-2 py-1.5 text-xs">
                          <span className="w-7 shrink-0 font-bold text-pink-800 tabular-nums">{index + 1}</span>
                          <span className="flex-1 break-words font-semibold">{applicant.name}</span>
                          <button type="button" onClick={() => moveApplicant(index, -1)} disabled={!!busy || index === 0}
                            aria-label={'Subir a ' + applicant.name} className={buttonClass + ' min-h-7 px-2 py-1'}>
                            <ChevronUp size={14} strokeWidth={1.75} aria-hidden="true" />
                          </button>
                          <button type="button" onClick={() => moveApplicant(index, 1)} disabled={!!busy || index === draftIds.length - 1}
                            aria-label={'Bajar a ' + applicant.name} className={buttonClass + ' min-h-7 px-2 py-1'}>
                            <ChevronDown size={14} strokeWidth={1.75} aria-hidden="true" />
                          </button>
                        </li>
                      );
                    })}
                  </ol>
                </details>
              )}
            </>
          )}

          <div className="relative flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-white p-3 sm:sticky sm:bottom-3 sm:z-20">
            <p className="text-xs font-semibold text-slate-700 tabular-nums">
              {draftIds.length} en el Top · se guarda al continuar o descargar
            </p>
            <div className="flex flex-wrap gap-2">
              <button type="button" onClick={downloadRanking} disabled={!canContinue || !!busy} className={buttonClass}>
                <Download size={15} strokeWidth={1.75} aria-hidden="true" /> Descargar Excel Masisa
              </button>
              <button type="button" onClick={continueToCv} disabled={!canContinue || !!busy} className={primaryButtonClass}>
                Continuar a los CV <ArrowRight size={15} strokeWidth={1.75} aria-hidden="true" />
              </button>
            </div>
          </div>
        </section>
      )}

      {view && step === 3 && (
        <section aria-labelledby="selected-cv-title" className={panelClass + ' space-y-4'}>
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h3 id="selected-cv-title" className="text-base font-extrabold text-slate-950">CV de la selección</h3>
              <p className="mt-1 text-xs text-slate-600 tabular-nums">{cvCount} de {draftIds.length} CV vinculados</p>
            </div>
            <div className="flex flex-wrap gap-2">
              <button type="button" onClick={() => { setStep(2); clearFilters(); setOnlySelected(true); }} disabled={!!busy || batchBusy} className={buttonClass}>
                <ArrowLeft size={15} strokeWidth={1.75} aria-hidden="true" /> Volver al Top
              </button>
              <button type="button" onClick={downloadRanking} disabled={!canContinue || !!busy || batchBusy} className={buttonClass}>
                <FileSpreadsheet size={15} strokeWidth={1.75} aria-hidden="true" /> Descargar Excel Masisa
              </button>
              {cvCount > 0 && <a href={base + '/export/zip' + versionSuffix} className={buttonClass}>
                <FolderArchive size={15} strokeWidth={1.75} aria-hidden="true" /> Descargar CV del Top ({cvCount}, ZIP)
              </a>}
            </div>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 p-3">
            <div>
              <h4 className="text-sm font-bold text-slate-950">Descargar desde Recruiter</h4>
              <p className="mt-1 text-xs leading-relaxed text-slate-600">
                Marca a las personas del Top en Recruiter, elige «Guardar en PDF» y arrastra el ZIP que recibas.
                Esa opción exporta los perfiles de LinkedIn. Los CV adjuntos se descargan desde cada ficha.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {linkedInJob && <a href={linkedInJob} target="_blank" rel="noopener noreferrer" className={buttonClass}>
                Abrir vacante en LinkedIn <ExternalLink size={13} strokeWidth={1.75} aria-hidden="true" />
              </a>}
              <a href="https://www.linkedin.com/help/recruiter/answer/a7459505" target="_blank"
                rel="noopener noreferrer" className="text-xs font-semibold text-pink-800 underline underline-offset-2">
                Ayuda de Recruiter
              </a>
            </div>
          </div>
          <CvBatchSection
            jobId={jobId}
            view={view}
            disabled={!!busy || !!reviewId}
            onActivityChange={setBatchBusy}
            onViewUpdated={onReviewUpdated}
            onOpenCvAnalysis={onOpenCvAnalysis}
          />

          {cvCount > 0 && (
            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 pt-4">
              <h4 className="text-sm font-bold text-slate-950">Postulantes del Top</h4>
              {pendingCvCount > 0 && <button type="button" onClick={startAnalysis} disabled={!view.hasStructuredProfile || !!busy || batchBusy}
                className={buttonClass}>
                <Play size={15} strokeWidth={1.75} aria-hidden="true" /> Analizar CV pendientes ({pendingCvCount})
              </button>}
            </div>
          )}
          <ApplicantTable
            rows={visibleRows}
            positions={positions}
            showSelectionActions={false}
            emptyMessage="La selección quedó vacía. Vuelve al Top para elegir postulantes."
            busy={!!busy || batchBusy}
            page={page}
            onPage={setPage}
            onToggle={toggleSelection}
            onReview={setReviewId}
          />
        </section>
      )}

      {view && reviewApplicant && (
        <ApplicantReviewDialog
          key={reviewApplicant.id}
          jobId={jobId}
          version={view.version}
          applicant={reviewApplicant}
          approved={step === 3 && selectedIds.has(reviewApplicant.id)}
          canAnalyzeEvidence={view.hasStructuredProfile}
          attachedDocumentIds={attachedIds}
          onUpdate={onReviewUpdated}
          onClose={() => setReviewId(null)}
        />
      )}
    </div>
  );
}
