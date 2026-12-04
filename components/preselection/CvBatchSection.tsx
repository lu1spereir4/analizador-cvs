'use client';

import { useCallback, useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { ArrowRight, ExternalLink, FileCheck2, FileUp, Loader2, RefreshCw } from 'lucide-react';
import { expandCvBatchFiles } from '@/lib/storage/cvBatchFiles';
import type { PreselectionBatchResponse, PreselectionView } from '@/lib/preselection/types';
import { jsonRequest, preselectionRequest } from './client';
import LinkedInProfileLink from './LinkedInProfileLink';
import { buttonClass, inputClass, labelClass, pillClass, primaryButtonClass } from './presentation';
import { uploadCvBatch, type CvUploadItem } from './uploadCvBatch';

type Batch = NonNullable<PreselectionBatchResponse['batch']>;
type Operation = 'preparing' | 'uploading' | 'starting' | 'linking';

const uploadLabels: Record<CvUploadItem['phase'], string> = {
  queued: 'En cola', uploading: 'Cargando', uploaded: 'Cargado', duplicate: 'Archivo ya disponible', failed: 'Carga fallida',
};

const matchLabels: Record<Batch['documents'][number]['status'], string> = {
  pending: 'En cola',
  processing: 'En análisis',
  linked: 'Vinculado al Top',
  outside_top: 'Fuera del Top',
  needs_review: 'Revisar coincidencia',
  failed: 'Análisis fallido',
};

const matchTone: Record<Batch['documents'][number]['status'], string> = {
  pending: 'border-slate-200 bg-slate-50 text-slate-600',
  processing: 'border-pink-200 bg-pink-50 text-pink-800',
  linked: 'border-emerald-200 bg-emerald-50 text-emerald-800',
  outside_top: 'border-slate-200 bg-slate-50 text-slate-700',
  needs_review: 'border-amber-200 bg-amber-50 text-amber-900',
  failed: 'border-rose-200 bg-rose-50 text-rose-900',
};

interface Props {
  jobId: string;
  view: PreselectionView;
  disabled: boolean;
  onActivityChange: (active: boolean) => void;
  onViewUpdated: (view: PreselectionView) => void;
  onOpenCvAnalysis: () => void;
}

function pendingFromSession(key: string): string[] {
  try {
    const parsed: unknown = JSON.parse(window.sessionStorage.getItem(key) ?? '[]');
    return Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === 'string' &&
      /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(item)).slice(0, 200) : [];
  } catch {
    return [];
  }
}

function sameTop(before: PreselectionView, latest: PreselectionView) {
  return before.source?.importedAt === latest.source?.importedAt &&
    before.settings.budget?.maximum === latest.settings.budget?.maximum &&
    before.settings.topCount === latest.settings.topCount &&
    before.selectedIds.length === latest.selectedIds.length &&
    before.selectedIds.every((id, index) => id === latest.selectedIds[index]);
}

export default function CvBatchSection({
  jobId, view, disabled, onActivityChange, onViewUpdated, onOpenCvAnalysis,
}: Props) {
  const base = '/api/jobs/' + jobId + '/preselection';
  const pendingKey = 'talentrank:cv-batch-pending:' + jobId;
  const inputId = useId();
  const [items, setItems] = useState<CvUploadItem[]>([]);
  const [batch, setBatch] = useState<Batch | null>(null);
  const [operation, setOperation] = useState<Operation | null>(null);
  const [pollKey, setPollKey] = useState(0);
  const [loading, setLoading] = useState(true);
  const [pendingCount, setPendingCount] = useState(0);
  const [dragging, setDragging] = useState(false);
  const [warnings, setWarnings] = useState<string[]>([]);
  const [error, setError] = useState('');
  const [pollError, setPollError] = useState('');
  const [reviewId, setReviewId] = useState<string | null>(null);
  const [reviewApplicantId, setReviewApplicantId] = useState('');
  const operationLock = useRef(false);
  const dragDepth = useRef(0);
  const pending = useRef(new Set<string>());
  const refreshedBatch = useRef('');
  const onViewUpdatedRef = useRef(onViewUpdated);

  useEffect(() => { onViewUpdatedRef.current = onViewUpdated; }, [onViewUpdated]);

  useEffect(() => {
    pending.current = new Set(pendingFromSession(pendingKey));
    setPendingCount(pending.current.size);
  }, [pendingKey]);

  const savePending = useCallback(() => {
    setPendingCount(pending.current.size);
    try {
      window.sessionStorage.setItem(pendingKey, JSON.stringify([...pending.current]));
    } catch {
      // Registered documents remain in the vacancy even when session storage is blocked.
    }
  }, [pendingKey]);

  const processing = batch?.status === 'processing';
  const isActive = Boolean(operation || processing);
  useEffect(() => {
    onActivityChange(isActive);
    return () => onActivityChange(false);
  }, [isActive, onActivityChange]);

  useEffect(() => {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;

    async function refresh() {
      try {
        const result = await preselectionRequest<PreselectionBatchResponse>(base + '/batch', { signal: controller.signal });
        if (controller.signal.aborted) return;
        setBatch(result.batch);
        setLoading(false);
        setPollError('');
        if (result.batch) {
          const previousPendingCount = pending.current.size;
          for (const { documentId } of result.batch.documents) pending.current.delete(documentId);
          if (previousPendingCount !== pending.current.size) savePending();
          const batchState = result.batch.id + ':' + result.version;
          if (refreshedBatch.current !== batchState) {
            const next = await preselectionRequest<PreselectionView>(base, { signal: controller.signal });
            if (!controller.signal.aborted) {
              refreshedBatch.current = batchState;
              onViewUpdatedRef.current(next);
            }
          }
          if (result.batch.status === 'processing') timer = setTimeout(refresh, 2200);
        }
      } catch {
        if (controller.signal.aborted) return;
        setLoading(false);
        setPollError('El estado del lote no está disponible. Se volverá a consultar.');
        timer = setTimeout(refresh, 5000);
      }
    }

    void refresh();
    return () => { controller.abort(); clearTimeout(timer); };
  }, [base, pollKey, savePending]);

  async function run(action: Operation, work: () => Promise<void>) {
    if (operationLock.current) return;
    operationLock.current = true;
    setError('');
    setOperation(action);
    try {
      await work();
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : 'No se pudo completar la operación.');
    } finally {
      operationLock.current = false;
      setOperation(null);
    }
  }

  async function startBatch(usePending: boolean) {
    const ids = [...pending.current];
    if (usePending && !ids.length) return;
    setOperation('starting');
    let latest = await preselectionRequest<PreselectionView>(base);
    if (sameTop(view, latest) && !latest.hasStructuredProfile) {
      await preselectionRequest('/api/jobs/' + jobId + '/parse-profile', { method: 'POST' });
      latest = await preselectionRequest<PreselectionView>(base);
    }
    if (!sameTop(view, latest)) {
      throw new Error('El Top cambió durante la carga. Recarga los datos o vuelve al Top para confirmar la selección antes de analizar los archivos cargados.');
    }
    if (latest.version !== view.version || latest.hasStructuredProfile !== view.hasStructuredProfile) {
      onViewUpdatedRef.current(latest);
    }
    try {
      const result = await preselectionRequest<PreselectionBatchResponse>(
        base + '/batch',
        jsonRequest('POST', usePending ? { version: latest.version, documentIds: ids } : { version: latest.version }),
      );
      if (usePending) {
        for (const id of ids) pending.current.delete(id);
        savePending();
      }
      setBatch(result.batch);
    } finally {
      setPollKey((value) => value + 1);
    }
  }

  async function upload(queue: CvUploadItem[]) {
    if (!queue.length) return;
    setOperation('uploading');
    await uploadCvBatch(
      jobId,
      queue,
      (id, change) => setItems((current) => current.map((item) => item.id === id ? { ...item, ...change } : item)),
      (id) => { pending.current.add(id); savePending(); },
    );
    await startBatch(true);
  }

  function receiveFiles(files: FileList | File[]) {
    if (loading || disabled || processing || !view.selectedIds.length || !files.length) return;
    const incoming = Array.from(files);
    void run('preparing', async () => {
      setWarnings([]);
      const expanded = await expandCvBatchFiles(incoming);
      setWarnings(expanded.warnings);
      const queue: CvUploadItem[] = expanded.files.map((file) => ({ id: crypto.randomUUID(), file, phase: 'queued' }));
      if (pending.current.size > 0 && pending.current.size + queue.length > 200) {
        throw new Error('Inicia el análisis de los archivos ya cargados antes de añadir otro lote.');
      }
      setItems((current) => [...current.filter((item) => item.phase === 'failed'), ...queue]);
      await upload(queue);
    });
  }

  function linkDocument(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!reviewId || !reviewApplicantId) return;
    void run('linking', async () => {
      const result = await preselectionRequest<{ view: PreselectionView }>(
        base + '/attachment',
        jsonRequest('POST', { applicantId: reviewApplicantId, documentId: reviewId }),
      );
      onViewUpdated(result.view);
      setReviewId(null);
      setReviewApplicantId('');
      setPollKey((value) => value + 1);
    });
  }

  const uploadedCount = items.filter(({ phase }) => phase === 'uploaded' || phase === 'duplicate').length;
  const failed = items.filter(({ phase }) => phase === 'failed');
  const canDrop = !loading && !disabled && !isActive && view.selectedIds.length > 0;
  const selected = new Set(view.selectedIds);
  const awaitingCv = view.applicants.filter((person) => selected.has(person.id) && !person.documentId);
  const selectedNames = new Map(view.applicants.map((person) => [person.id, person.name]));
  const reviewingApplicant = awaitingCv.find((person) => person.id === reviewApplicantId);
  const canRetryBatch = batch?.status === 'interrupted' ||
    (batch?.status === 'partial_failure' && batch.documents.some((document) => document.status === 'failed'));

  return (
    <div className="space-y-4">
      <div
        className={'rounded-2xl border-2 border-dashed p-5 text-center transition sm:p-7 ' +
          (dragging ? 'border-pink-500 bg-pink-100' : 'border-pink-200 bg-pink-50/60') +
          (!canDrop ? ' opacity-75' : '')}
        onDragOver={(event) => {
          event.preventDefault();
          event.dataTransfer.dropEffect = canDrop ? 'copy' : 'none';
        }}
        onDragEnter={(event) => {
          event.preventDefault();
          dragDepth.current++;
          if (canDrop) setDragging(true);
        }}
        onDragLeave={(event) => {
          event.preventDefault();
          dragDepth.current = Math.max(0, dragDepth.current - 1);
          if (!dragDepth.current) setDragging(false);
        }}
        onDrop={(event) => {
          event.preventDefault();
          dragDepth.current = 0;
          setDragging(false);
          receiveFiles(event.dataTransfer.files);
        }}
      >
        <span className="mx-auto mb-2 flex size-10 items-center justify-center rounded-xl bg-white text-pink-700">
          <FileUp size={22} strokeWidth={1.75} aria-hidden="true" />
        </span>
        <h4 className="font-extrabold text-slate-950">Arrastra todos los CV o el ZIP de Recruiter</h4>
        <p className="mx-auto mt-1 max-w-lg text-sm text-slate-600">
          El análisis comienza tras la carga. La app vincula cada archivo al Top cuando identifica una coincidencia por el nombre en el documento.
        </p>
        <label htmlFor={inputId}
          className={primaryButtonClass + ' mt-3 focus-within:outline focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-pink-600 ' +
            (canDrop ? 'cursor-pointer' : 'cursor-not-allowed opacity-50')}>
          Seleccionar archivos
          <input
            id={inputId}
            type="file"
            multiple
            accept=".zip,.pdf,.docx,.doc,.txt,.rtf,.png,.jpg,.jpeg,.webp"
            disabled={!canDrop}
            className="sr-only"
            onChange={(event) => {
              if (event.target.files) receiveFiles(event.target.files);
              event.target.value = '';
            }}
          />
        </label>
      </div>

      {operation && (
        <p role="status" className="flex items-center gap-2 text-sm font-semibold text-pink-900">
          <Loader2 size={16} className="animate-spin" aria-hidden="true" />
          {operation === 'preparing' ? 'Preparando archivos' : operation === 'uploading' ? 'Cargando archivos' :
            operation === 'starting' ? 'Iniciando análisis' : 'Vinculando documento'}…
        </p>
      )}
      {(error || pollError) && (
        <p role="alert" className="rounded-lg bg-rose-50 p-3 text-sm text-rose-900">{error || pollError}</p>
      )}
      {warnings.length > 0 && (
        <ul className="max-h-40 list-disc space-y-1 overflow-y-auto rounded-lg bg-amber-50 p-3 pl-7 text-xs text-amber-950">
          {warnings.map((message, index) => <li key={index} className="break-words">{message}</li>)}
        </ul>
      )}

      {items.length > 0 && (
        <details open={isActive || failed.length > 0} className="rounded-xl border border-slate-200 p-3">
          <summary className="cursor-pointer text-sm font-semibold text-slate-800 tabular-nums">
            Carga · {uploadedCount} de {items.length} archivos disponibles{failed.length ? ' · ' + failed.length + ' con error' : ''}
          </summary>
          <ul className="mt-2 max-h-48 divide-y divide-slate-100 overflow-y-auto">
            {items.map((item) => (
              <li key={item.id} className="flex flex-wrap items-start justify-between gap-1 py-1.5 text-xs">
                <span className="min-w-0 flex-1 break-all text-slate-700">{item.file.name}</span>
                <span className={'font-semibold ' + (item.phase === 'failed' ? 'text-rose-800' : 'text-slate-600')}>
                  {uploadLabels[item.phase]}{item.error ? ' · ' + item.error : ''}
                </span>
              </li>
            ))}
          </ul>
          {failed.length > 0 && (
            <button type="button" className={buttonClass + ' mt-2'} disabled={isActive || disabled}
              onClick={() => void run('uploading', async () => { await upload(failed); })}>
              <RefreshCw size={14} strokeWidth={1.75} aria-hidden="true" /> Reintentar cargas fallidas
            </button>
          )}
        </details>
      )}

      {pendingCount > 0 && !isActive && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-pink-200 bg-pink-50 p-3">
          <p className="text-sm text-pink-950 tabular-nums">
            {pendingCount} archivos listos para analizar.
          </p>
          <button type="button" disabled={disabled} className={primaryButtonClass}
            onClick={() => void run('starting', async () => { await startBatch(true); })}>
            Iniciar análisis
          </button>
        </div>
      )}

      {batch && (
        <section aria-label="Resultado del análisis por lote" className="space-y-3 rounded-xl border border-pink-200 p-3 sm:p-4">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div>
              <h4 className="font-bold text-slate-950">Análisis del lote</h4>
              <p role="status" className="mt-1 text-xs text-slate-600 tabular-nums">
                {batch.processedDocuments} de {batch.totalDocuments} analizados · {batch.linkedDocuments} vinculados · {batch.reviewDocuments} por revisar
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              {canRetryBatch && <button type="button" disabled={isActive || disabled} className={buttonClass}
                onClick={() => void run('starting', async () => { await startBatch(false); })}>
                <RefreshCw size={14} strokeWidth={1.75} aria-hidden="true" /> Reintentar análisis
              </button>}
              {!processing && (
                <button type="button" onClick={onOpenCvAnalysis} disabled={isActive || disabled} className={primaryButtonClass}>
                  Ver ranking de CV <ArrowRight size={15} strokeWidth={1.75} aria-hidden="true" />
                </button>
              )}
            </div>
          </div>
          {processing && <progress value={batch.processedDocuments} max={Math.max(1, batch.totalDocuments)}
            aria-label="Progreso del análisis" className="h-2 w-full accent-pink-600" />}
          {batch.status === 'interrupted' && <p className="text-sm text-amber-900">El análisis se interrumpió. Puedes continuar con los archivos ya cargados.</p>}
          <ul className="max-h-80 divide-y divide-slate-100 overflow-y-auto rounded-lg border border-slate-200">
            {batch.documents.map((document) => (
              <li key={document.documentId} className="space-y-2 p-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="min-w-0 flex-1">
                    <p className="break-words text-sm font-semibold text-slate-900">{document.fileName}</p>
                    {(document.extractedName || document.applicantId) && (
                      <p className="text-xs text-slate-600">
                        {document.status === 'linked' && document.applicantId
                          ? selectedNames.get(document.applicantId) ?? document.extractedName
                          : document.extractedName}
                      </p>
                    )}
                  </div>
                  <span className={pillClass + ' ' + matchTone[document.status]}>
                    {document.status === 'linked' && <FileCheck2 size={13} className="mr-1" aria-hidden="true" />}
                    {matchLabels[document.status]}
                  </span>
                  {document.status === 'needs_review' && !processing && awaitingCv.length > 0 && (
                    <button type="button" disabled={disabled || !!operation} className={buttonClass}
                      onClick={() => { setReviewId(document.documentId); setReviewApplicantId(''); }}>
                      Revisar vínculo
                    </button>
                  )}
                </div>
                {document.reason && <p className="break-words text-xs text-slate-600">{document.reason}</p>}
                {reviewId === document.documentId && (
                  <form onSubmit={linkDocument} className="space-y-2 rounded-lg bg-pink-50 p-2.5">
                    <div className="flex flex-wrap gap-3">
                      <a href={'/api/upload/file?documentId=' + encodeURIComponent(document.documentId)}
                        target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1.5 text-xs font-semibold text-pink-800 underline">
                        Abrir CV <ExternalLink size={13} strokeWidth={1.75} aria-hidden="true" />
                      </a>
                      {reviewingApplicant?.linkedinUrl && <LinkedInProfileLink href={reviewingApplicant.linkedinUrl} />}
                    </div>
                    <div className="flex flex-wrap items-end gap-2">
                      <label className={labelClass + ' min-w-0 basis-full sm:flex-1'}>
                        Postulante del Top
                        <select required value={reviewApplicantId} disabled={isActive || disabled} className={inputClass}
                          onChange={(event) => setReviewApplicantId(event.target.value)}>
                          <option value="">Selecciona a la persona que corresponde</option>
                          {awaitingCv.map((person) => (
                            <option key={person.id} value={person.id}>
                              {[person.name, person.currentRole || person.headline, person.company, 'Fila ' + person.sourceRow].filter(Boolean).join(' · ')}
                            </option>
                          ))}
                        </select>
                      </label>
                      <button type="submit" disabled={isActive || disabled || !reviewApplicantId} className={primaryButtonClass}>
                        Confirmar vínculo
                      </button>
                      <button type="button" disabled={isActive} onClick={() => setReviewId(null)} className={buttonClass}>
                        Cancelar
                      </button>
                    </div>
                  </form>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
