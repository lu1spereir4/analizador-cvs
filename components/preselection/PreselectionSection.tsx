'use client';

import { useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  ArrowDown, ArrowUp, Check, Download, FileSpreadsheet, FileUp, FolderArchive,
  Loader2, Play, RefreshCw, Search,
} from 'lucide-react';
import {
  ORIENTATION_LABELS,
  SALARY_COMPATIBILITY_LABELS,
  type PreselectionSettings,
  type PreselectionView,
  type ProfileOrientation,
  type SalaryCompatibility,
  type SalaryContext,
} from '@/lib/preselection/types';
import ApplicantReviewDialog from './ApplicantReviewDialog';
import ApplicantTable from './ApplicantTable';
import { SalaryBandFields, SalaryContextFields } from './SalaryFields';
import { jsonRequest, preselectionRequest } from './client';
import {
  buttonClass, emptySalaryContext, inputClass, labelClass, panelClass, parseSalaryBand,
  primaryButtonClass, salaryBandDraft,
} from './presentation';

interface ReportPreview {
  sourceJobTitle: string | null;
  applicantCount: number;
  salaryCount: number;
  profileCount: number;
  warnings: string[];
}

interface Props {
  jobId: string;
  topCount: number;
  onOpenCvAnalysis: () => void;
}

type Action = 'loading' | 'preview' | 'import' | 'settings' | 'selection' | 'analysis' | 'profile';

const actionLabels: Record<Action, string> = {
  loading: 'Cargando preselección',
  preview: 'Leyendo reporte',
  import: 'Importando postulaciones',
  settings: 'Guardando renta',
  selection: 'Guardando Top',
  analysis: 'Iniciando análisis',
  profile: 'Estructurando requisitos',
};

function searchable(text: string) {
  return text.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase();
}

function validatedDefaults(value: SalaryContext): SalaryContext {
  const currency = value.currency?.trim().toUpperCase() || null;
  if (currency && !/^[A-Z]{3}$/.test(currency)) throw new Error('Usa un código de moneda de tres letras, como CLP.');
  return { ...value, currency };
}

export default function PreselectionSection({ jobId, topCount, onOpenCvAnalysis }: Props) {
  const base = `/api/jobs/${jobId}/preselection`;
  const [view, setView] = useState<PreselectionView | null>(null);
  const [busy, setBusy] = useState<Action | null>('loading');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [fileKey, setFileKey] = useState(0);
  const [preview, setPreview] = useState<ReportPreview | null>(null);
  const [salaryDefaults, setSalaryDefaults] = useState<SalaryContext>(emptySalaryContext);
  const [budget, setBudget] = useState(() => salaryBandDraft(null));
  const [target, setTarget] = useState(String(topCount));
  const [draftIds, setDraftIds] = useState<string[]>([]);
  const [query, setQuery] = useState('');
  const [orientation, setOrientation] = useState<ProfileOrientation | ''>('');
  const [compatibility, setCompatibility] = useState<SalaryCompatibility | ''>('');
  const [onlySelected, setOnlySelected] = useState(false);
  const [page, setPage] = useState(1);
  const [reviewId, setReviewId] = useState<string | null>(null);

  function loadState(result: PreselectionView) {
    setView(result);
    setBudget(salaryBandDraft(result.settings.budget));
    setSalaryDefaults(result.settings.salaryDefaults);
    setTarget(String(result.settings.topCount));
    setDraftIds(result.selectedIds);
    setOnlySelected(result.selectedIds.length > 0);
    setQuery('');
    setOrientation('');
    setCompatibility('');
    setPage(1);
  }

  useEffect(() => {
    const controller = new AbortController();
    preselectionRequest<PreselectionView>(base, { signal: controller.signal })
      .then((result) => { if (!controller.signal.aborted) loadState(result); })
      .catch((requestError: Error) => { if (!controller.signal.aborted) setError(requestError.message); })
      .finally(() => { if (!controller.signal.aborted) setBusy(null); });
    return () => controller.abort();
  }, [base]);

  async function run(action: Action, operation: () => Promise<void>, success?: string) {
    setBusy(action);
    setError('');
    setNotice('');
    try {
      await operation();
      if (success) setNotice(success);
    } catch (operationError) {
      setError(operationError instanceof Error ? operationError.message : 'No se pudo completar la operación.');
    } finally {
      setBusy(null);
    }
  }

  function refresh() {
    void run('loading', async () => loadState(await preselectionRequest<PreselectionView>(base)));
  }

  async function previewReport(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!file) return;
    await run('preview', async () => {
      const body = new FormData();
      body.append('file', file);
      body.append('preview', 'true');
      const result = await preselectionRequest<{ report: ReportPreview }>(`${base}/import`, { method: 'POST', body });
      setPreview(result.report);
    });
  }

  function salarySettings(): PreselectionSettings {
    if (!view) throw new Error('Carga la preselección para continuar.');
    return {
      ...view.settings,
      budget: parseSalaryBand(budget),
      salaryDefaults: validatedDefaults(salaryDefaults),
    };
  }

  async function importReport() {
    if (!file || !preview || !view) return;
    await run('import', async () => {
      const body = new FormData();
      body.append('file', file);
      body.append('preview', 'false');
      body.append('version', String(view.version));
      body.append('settings', JSON.stringify(salarySettings()));
      const result = await preselectionRequest<PreselectionView>(`${base}/import`, { method: 'POST', body });
      loadState(result);
      setFile(null);
      setFileKey((key) => key + 1);
      setPreview(null);
      setPage(1);
    }, 'Reporte importado. Revisa las postulaciones antes de aprobar tu Top.');
  }

  async function saveSalarySettings(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!view) return;
    await run('settings', async () => {
      setView(await preselectionRequest<PreselectionView>(
        base, jsonRequest('PATCH', { version: view.version, settings: salarySettings() }),
      ));
    }, 'Renta de la vacante actualizada.');
  }

  const targetCount = Number(target);
  const validTarget = Number.isInteger(targetCount) && targetCount >= 1 && targetCount <= 200;
  const approvedIds = useMemo(() => new Set(view?.selectedIds ?? []), [view?.selectedIds]);
  const positions = useMemo(() => new Map(draftIds.map((id, index) => [id, index + 1])), [draftIds]);
  const applicantsById = useMemo(() => new Map((view?.applicants ?? []).map((applicant) => [applicant.id, applicant])), [view?.applicants]);
  const attachedIds = useMemo(() => new Set((view?.applicants ?? []).flatMap((applicant) => applicant.documentId ? [applicant.documentId] : [])), [view?.applicants]);
  const approvedCvCount = [...approvedIds].filter((id) => applicantsById.get(id)?.documentId).length;
  const selectionChanged = !!view && (view.settings.topCount !== targetCount ||
    view.selectedIds.length !== draftIds.length || view.selectedIds.some((id, index) => id !== draftIds[index]));

  const filtered = useMemo(() => {
    const term = searchable(query.trim());
    return (view?.applicants ?? []).filter((applicant) =>
      (!orientation || applicant.orientation === orientation) &&
      (!compatibility || applicant.compatibility === compatibility) &&
      (!term || searchable([applicant.name, applicant.headline, applicant.currentRole, applicant.company]
        .filter(Boolean).join(' ')).includes(term)),
    );
  }, [view?.applicants, query, orientation, compatibility]);
  const visibleRows = onlySelected
    ? [...filtered.filter((applicant) => positions.has(applicant.id))]
      .sort((first, second) => (positions.get(first.id) ?? 0) - (positions.get(second.id) ?? 0))
    : filtered;

  function toggleSelection(id: string) {
    if (draftIds.includes(id)) {
      setDraftIds((current) => current.filter((selected) => selected !== id));
      setError('');
    } else if (validTarget && draftIds.length < targetCount) {
      setDraftIds((current) => [...current, id]);
      setError('');
    } else {
      setError('Aumenta el tamaño del Top o quita una persona de la selección.');
    }
  }

  function moveApplicant(index: number, delta: -1 | 1) {
    const nextPosition = index + delta;
    if (nextPosition < 0 || nextPosition >= draftIds.length) return;
    setDraftIds((current) => {
      const moved = [...current];
      [moved[index], moved[nextPosition]] = [moved[nextPosition], moved[index]];
      return moved;
    });
  }

  function suggestSelection() {
    if (!validTarget) return;
    setDraftIds(filtered.slice(0, targetCount).map((applicant) => applicant.id));
    setOnlySelected(true);
    setPage(1);
  }

  function approveSelection() {
    if (!view || !validTarget || draftIds.length > targetCount) return;
    void run('selection', async () => {
      const result = await preselectionRequest<PreselectionView>(base, jsonRequest('PATCH', {
        version: view.version,
        settings: { ...view.settings, topCount: targetCount },
        selectedIds: draftIds,
      }));
      setView(result);
      setDraftIds(result.selectedIds);
      setOnlySelected(result.selectedIds.length > 0);
      setQuery('');
      setOrientation('');
      setCompatibility('');
      setPage(1);
    }, draftIds.length > 0 ? 'Top aprobado. Descarga el Excel o vincula los CV de las personas seleccionadas.' : 'Selección vacía guardada.');
  }

  function startAnalysis() {
    void run('analysis', async () => {
      await preselectionRequest(`${base}/analyze`, { method: 'POST' });
      onOpenCvAnalysis();
    });
  }

  function structureProfile() {
    void run('profile', async () => {
      await preselectionRequest(`/api/jobs/${jobId}/parse-profile`, { method: 'POST' });
      setView(await preselectionRequest<PreselectionView>(base));
    }, 'Requisitos estructurados. El ajuste inicial se actualizó.');
  }

  const reviewApplicant = reviewId ? applicantsById.get(reviewId) : null;
  const exportReady = approvedIds.size > 0 && !selectionChanged && !busy;

  return (
    <div className="space-y-5">
      <section aria-labelledby="preselection-title" className={panelClass}>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 id="preselection-title" className="text-lg font-extrabold tracking-tight text-slate-950">
              Preselección de postulantes
            </h2>
            <p className="mt-1 text-sm text-slate-600">
              Importa el reporte de LinkedIn Recruiter para elegir qué CV descargar y revisar.
            </p>
          </div>
          {view?.source && (
            <div className="text-right text-xs text-slate-500">
              <span className="block font-bold text-slate-700 tabular-nums">{view.applicants.length} postulantes importados</span>
              {view.source.sourceJobTitle && <span className="break-words">{view.source.sourceJobTitle}</span>}
            </div>
          )}
        </div>
        {busy && <p role="status" className="mt-3 flex items-center gap-2 text-xs font-semibold text-slate-600">
          <Loader2 size={15} className="animate-spin" aria-hidden="true" /> {actionLabels[busy]}…
        </p>}
        {notice && <p role="status" className="mt-3 rounded-lg bg-emerald-50 p-3 text-sm text-emerald-900">{notice}</p>}
        {error && (
          <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-lg bg-rose-50 p-3 text-sm text-rose-900">
            <p role="alert">{error}</p>
            <button type="button" onClick={refresh} disabled={!!busy} className={buttonClass}>
              <RefreshCw size={14} strokeWidth={1.75} aria-hidden="true" /> Recargar datos
            </button>
          </div>
        )}
        {view && (
          <div className="mt-5 grid gap-5 border-t border-slate-200 pt-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.45fr)]">
            <div className="min-w-0">
              <form onSubmit={previewReport} className="space-y-2.5">
                <label className={labelClass}>
                  Reporte de postulantes (.xlsx)
                  <input
                    key={fileKey}
                    type="file"
                    accept=".xlsx"
                    disabled={!!busy}
                    onChange={(event) => {
                      setFile(event.target.files?.[0] ?? null);
                      setPreview(null);
                    }}
                    className="w-full rounded-lg border border-slate-300 bg-white text-xs text-slate-700 file:mr-2 file:cursor-pointer file:border-0 file:bg-slate-100 file:px-3 file:py-2 file:font-semibold file:text-slate-800 disabled:opacity-50"
                  />
                </label>
                <button type="submit" disabled={!file || !!busy} className={buttonClass}>
                  <FileSpreadsheet size={15} strokeWidth={1.75} aria-hidden="true" /> Ver vista previa
                </button>
              </form>
              {preview && (
                <div className="mt-3 space-y-2.5 rounded-lg border border-indigo-100 bg-indigo-50/60 p-3 text-sm text-slate-800">
                  <h3 className="break-words font-bold">{preview.sourceJobTitle || 'Vista previa del reporte'}</h3>
                  <p className="text-xs leading-relaxed tabular-nums">
                    {preview.applicantCount} postulantes · {preview.salaryCount} rentas interpretables · {preview.profileCount} perfiles de LinkedIn
                  </p>
                  {preview.warnings.length > 0 && <ul className="list-disc space-y-1 pl-4 text-xs">
                    {preview.warnings.map((warning, index) => <li key={index} className="break-words">{warning}</li>)}
                  </ul>}
                  <button type="button" disabled={!!busy || !preview.applicantCount} onClick={importReport} className={primaryButtonClass}>
                    <FileUp size={15} strokeWidth={1.75} aria-hidden="true" /> Importar postulaciones
                  </button>
                </div>
              )}
            </div>
            <form onSubmit={saveSalarySettings} className="min-w-0 space-y-3">
              <div>
                <h3 className="text-sm font-bold text-slate-900">Banda de renta de la vacante</h3>
                <p className="mt-0.5 text-xs text-slate-600">Compara montos con la misma moneda y base. Los períodos mensual y anual se normalizan.</p>
              </div>
              <fieldset disabled={!!busy} className="grid grid-cols-2 gap-2 sm:grid-cols-5">
                <SalaryBandFields value={budget} onChange={setBudget} />
              </fieldset>
              <details className="rounded-lg border border-slate-200 p-3">
                <summary className="cursor-pointer text-xs font-bold text-slate-700">Completar datos faltantes de renta en el reporte</summary>
                <p className="mt-2 text-xs text-slate-600">
                  Confirma estos datos si los conoces. Solo se aplican a respuestas que omiten esa información.
                </p>
                <fieldset disabled={!!busy} className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-3">
                  <SalaryContextFields value={salaryDefaults} onChange={setSalaryDefaults} emptyLabel="Dejar sin confirmar" />
                </fieldset>
              </details>
              <button type="submit" disabled={!!busy} className={buttonClass}>Guardar configuración de renta</button>
            </form>
          </div>
        )}
      </section>

      {view && view.applicants.length > 0 && (
        <section aria-labelledby="preselection-review-title" className={`${panelClass} space-y-4`}>
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h3 id="preselection-review-title" className="text-base font-extrabold text-slate-950">Elegir a quién revisar</h3>
              <p className="mt-1 text-xs text-slate-600 tabular-nums">
                {approvedIds.size} aprobados · {approvedCvCount} CV vinculados
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              {exportReady && (
                <>
                  <a href={`${base}/export/xlsx`} className={buttonClass}>
                    <Download size={15} strokeWidth={1.75} aria-hidden="true" /> Excel estilo Masisa
                  </a>
                  {approvedCvCount > 0 && (
                    <a href={`${base}/export/zip`} className={buttonClass}>
                      <FolderArchive size={15} strokeWidth={1.75} aria-hidden="true" /> ZIP de CV vinculados
                    </a>
                  )}
                </>
              )}
              {approvedCvCount > 0 && (
                <button type="button" onClick={startAnalysis} disabled={!exportReady || !view.hasStructuredProfile} className={primaryButtonClass}>
                  <Play size={15} strokeWidth={1.75} aria-hidden="true" /> Analizar CV del Top
                </button>
              )}
            </div>
          </div>

          {!view.hasStructuredProfile && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-amber-50 p-3 text-xs text-amber-900">
              <p>Estructura los requisitos de la vacante para calcular el ajuste y analizar los CV.</p>
              <button type="button" onClick={structureProfile} disabled={!!busy} className={buttonClass}>Estructurar requisitos</button>
            </div>
          )}

          <div className="grid gap-2 sm:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)_minmax(0,1fr)]">
            <label className={labelClass}>
              Buscar
              <div className="relative">
                <Search size={15} strokeWidth={1.75} aria-hidden="true" className="absolute left-3 top-2.5 text-slate-500" />
                <input type="search" value={query} className={`${inputClass} pl-9`}
                  placeholder="Nombre, cargo o empresa" onChange={(event) => { setQuery(event.target.value); setPage(1); }} />
              </div>
            </label>
            <label className={labelClass}>
              Tipo de perfil
              <select value={orientation} className={inputClass}
                onChange={(event) => { setOrientation(event.target.value as ProfileOrientation | ''); setPage(1); }}>
                <option value="">Todos</option>
                {Object.entries(ORIENTATION_LABELS).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
              </select>
            </label>
            <label className={labelClass}>
              Compatibilidad salarial
              <select value={compatibility} className={inputClass}
                onChange={(event) => { setCompatibility(event.target.value as SalaryCompatibility | ''); setPage(1); }}>
                <option value="">Todas</option>
                {Object.entries(SALARY_COMPATIBILITY_LABELS).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
              </select>
            </label>
          </div>

          <div className="space-y-3 rounded-xl border border-slate-200 bg-slate-50 p-3">
            <div className="flex flex-wrap items-end gap-2">
              <label className={`${labelClass} w-24`}>
                Tamaño del Top
                <input type="number" min={1} max={200} step={1} value={target} className={`${inputClass} tabular-nums`}
                  disabled={!!busy} onChange={(event) => setTarget(event.target.value)} />
              </label>
              <button type="button" onClick={suggestSelection} disabled={!!busy || !validTarget || filtered.length === 0}
                className={buttonClass}>Proponer Top{validTarget ? ` ${targetCount}` : ''}</button>
              <button type="button" onClick={approveSelection} disabled={!!busy || !selectionChanged || !validTarget || draftIds.length > targetCount}
                className={primaryButtonClass}>
                <Check size={15} strokeWidth={1.75} aria-hidden="true" /> {draftIds.length > 0 ? 'Aprobar selección' : 'Guardar selección'}
              </button>
              <span className="self-center px-1 text-xs text-slate-600 tabular-nums">{draftIds.length} en la selección actual</span>
              <label className="ml-auto flex cursor-pointer items-center gap-2 self-center text-xs font-semibold text-slate-700">
                <input type="checkbox" checked={onlySelected} className="size-4 accent-indigo-600"
                  onChange={(event) => { setOnlySelected(event.target.checked); setPage(1); }} /> Solo selección
              </label>
            </div>
            {selectionChanged && <p className="text-xs text-slate-600">Aprueba los cambios para actualizar el Excel, el ZIP y el conjunto de CV que se analizará.</p>}
            {validTarget && draftIds.length > targetCount && (
              <p className="text-xs font-semibold text-amber-900">La selección supera el tamaño del Top. Quita postulantes o propón un nuevo Top.</p>
            )}
            {draftIds.length > 0 && (
              <details>
                <summary className="cursor-pointer text-xs font-bold text-indigo-800">Ordenar selección</summary>
                <ol className="mt-2 max-h-52 divide-y divide-slate-200 overflow-y-auto rounded-lg border border-slate-200 bg-white">
                  {draftIds.map((id, index) => {
                    const applicant = applicantsById.get(id);
                    if (!applicant) return null;
                    return (
                      <li key={id} className="flex items-center gap-2 px-2 py-1.5 text-xs">
                        <span className="w-6 shrink-0 font-bold text-indigo-800 tabular-nums">{index + 1}</span>
                        <button type="button" onClick={() => setReviewId(id)} className="flex-1 break-words text-left font-semibold hover:underline">
                          {applicant.name}
                        </button>
                        <button type="button" onClick={() => moveApplicant(index, -1)} disabled={!!busy || index === 0}
                          aria-label={`Subir a ${applicant.name}`} className={`${buttonClass} min-h-7 px-2 py-1`}>
                          <ArrowUp size={13} strokeWidth={1.75} aria-hidden="true" />
                        </button>
                        <button type="button" onClick={() => moveApplicant(index, 1)} disabled={!!busy || index === draftIds.length - 1}
                          aria-label={`Bajar a ${applicant.name}`} className={`${buttonClass} min-h-7 px-2 py-1`}>
                          <ArrowDown size={13} strokeWidth={1.75} aria-hidden="true" />
                        </button>
                      </li>
                    );
                  })}
                </ol>
              </details>
            )}
          </div>

          {approvedIds.size > 0 && (
            <p className="text-xs text-slate-600">Descarga individualmente los CV del Top en Recruiter. Usa «Revisar» en cada fila para vincular su archivo o profundizar la evidencia.</p>
          )}
          <ApplicantTable
            rows={visibleRows}
            positions={positions}
            approvedIds={approvedIds}
            busy={!!busy}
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
          approved={approvedIds.has(reviewApplicant.id)}
          canAnalyzeEvidence={view.hasStructuredProfile}
          attachedDocumentIds={attachedIds}
          onUpdate={setView}
          onClose={() => setReviewId(null)}
        />
      )}
    </div>
  );
}
