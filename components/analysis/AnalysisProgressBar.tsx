'use client';

import React, { useEffect, useState, useRef } from 'react';
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  Clock,
  FileWarning,
  Loader2,
  RefreshCw,
} from 'lucide-react';

interface FailedDocumentItem {
  id: string;
  original_filename: string;
  error: string | null;
  retry_count: number;
  updated_at: string;
}

interface AnalysisStatusData {
  runId: string | null;
  status: string;
  activelyRunning: boolean;
  totalDocuments: number;
  processedDocuments: number;
  completedDocuments: number;
  processingDocuments: number;
  pendingDocuments: number;
  retryingDocuments: number;
  failedDocuments: number;
  duplicateDocuments: number;
  failedDocumentItems?: FailedDocumentItem[];
  elapsedSeconds: number;
  completedAt: string | null;
}

function summarizeDocumentError(rawError?: string | null): string {
  if (!rawError) return 'Error desconocido durante el procesamiento';
  const trimmed = rawError.trim();
  if (trimmed.startsWith('[')) {
    try {
      const issues = JSON.parse(trimmed);
      if (Array.isArray(issues) && issues.length > 0) {
        const first = issues[0];
        const path = Array.isArray(first.path) ? first.path.join('.') : '';
        return `Error de formato en respuesta IA${path ? ` (${path})` : ''}: ${first.message || 'esquema inválido'}`;
      }
    } catch {
      // Fall through to plain message
    }
  }
  if (trimmed.includes('OpenRouter Error 520') || trimmed.includes('Provider returned error')) {
    return 'Error temporal del proveedor IA (520). Reintenta para procesar con respaldo automático.';
  }
  return trimmed.length > 160 ? `${trimmed.slice(0, 160)}...` : trimmed;
}

interface AnalysisProgressBarProps {
  jobId: string;
  refreshKey?: number;
  onAnalysisCompleted: () => void;
}

export default function AnalysisProgressBar({
  jobId,
  refreshKey = 0,
  onAnalysisCompleted,
}: AnalysisProgressBarProps) {
  const [statusData, setStatusData] = useState<AnalysisStatusData | null>(null);
  const [retryingDocId, setRetryingDocId] = useState<string | null>(null);
  const [retryingAll, setRetryingAll] = useState(false);
  const [localRefresh, setLocalRefresh] = useState(0);
  const completedRef = useRef(false);
  const onCompletedRef = useRef(onAnalysisCompleted);

  useEffect(() => {
    onCompletedRef.current = onAnalysisCompleted;
  }, [onAnalysisCompleted]);

  useEffect(() => {
    let isMounted = true;
    let timer: NodeJS.Timeout | null = null;
    const controller = new AbortController();

    const fetchStatus = async () => {
      try {
        const res = await fetch(`/api/jobs/${jobId}/status`, {
          signal: controller.signal,
        });
        if (!isMounted) return;
        if (res.status === 401) return;
        if (!res.ok) {
          timer = setTimeout(fetchStatus, 5000);
          return;
        }
        const data: AnalysisStatusData = await res.json();
        if (!isMounted) return;
        setStatusData(data);

        if (data.status === 'completed' || data.status === 'partial_failure') {
          if (!completedRef.current) {
            completedRef.current = true;
            onCompletedRef.current();
          }
        } else {
          completedRef.current = false;
        }

        // Continue polling only if actively running or processing documents remain
        if (
          data.activelyRunning ||
          data.status === 'processing' ||
          data.processingDocuments > 0
        ) {
          timer = setTimeout(fetchStatus, 2500);
        }
      } catch (err: unknown) {
        if ((err as Error)?.name === 'AbortError') return;
        // Network hiccup or server reloading: retry after 5s silently
        if (isMounted) {
          timer = setTimeout(fetchStatus, 5000);
        }
      }
    };

    fetchStatus();

    return () => {
      isMounted = false;
      controller.abort();
      if (timer) clearTimeout(timer);
    };
  }, [jobId, refreshKey, localRefresh]);

  const handleReanalyzeSingle = async (docId: string) => {
    setRetryingDocId(docId);
    try {
      const res = await fetch(`/api/jobs/${jobId}/reanalyze/${docId}`, { method: 'POST' });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        console.error('Error reanalizando documento:', data.error || res.statusText);
      }
      completedRef.current = false;
      setLocalRefresh((v) => v + 1);
      onCompletedRef.current();
    } finally {
      setRetryingDocId(null);
    }
  };

  const handleRetryAllFailed = async () => {
    setRetryingAll(true);
    try {
      const res = await fetch(`/api/jobs/${jobId}/retry-failed`, { method: 'POST' });
      if (res.ok) {
        completedRef.current = false;
        setLocalRefresh((v) => v + 1);
      }
    } finally {
      setRetryingAll(false);
    }
  };

  if (!statusData || statusData.totalDocuments === 0) {
    return null;
  }

  const formatTime = (totalSec: number) => {
    const mins = Math.floor(totalSec / 60);
    const secs = totalSec % 60;
    return `${mins}m ${secs.toString().padStart(2, '0')}s`;
  };

  const percent =
    statusData.totalDocuments > 0
      ? Math.round((statusData.processedDocuments / statusData.totalDocuments) * 100)
      : 0;

  return (
    <div className="bg-white border border-slate-200/90 rounded-2xl p-5 shadow-soft space-y-4">
      <div className="flex items-center justify-between gap-4">
        <div className="flex items-start gap-3">
          <div
            className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 border ${
              statusData.activelyRunning
                ? 'bg-indigo-50 text-indigo-600 border-indigo-200'
                : statusData.status === 'completed'
                ? 'bg-emerald-50 text-emerald-600 border-emerald-200'
                : statusData.status === 'partial_failure'
                ? 'bg-amber-50 text-amber-600 border-amber-200'
                : 'bg-slate-50 text-slate-600 border-slate-200'
            }`}
          >
            {statusData.activelyRunning ? (
              <Loader2 className="w-5 h-5 animate-spin" />
            ) : statusData.status === 'completed' ? (
              <CheckCircle2 className="w-5 h-5" />
            ) : statusData.status === 'partial_failure' ? (
              <AlertTriangle className="w-5 h-5" />
            ) : (
              <Activity className="w-5 h-5" />
            )}
          </div>

          <div>
            <div className="flex items-center gap-2">
              <h3 className="text-sm font-extrabold text-slate-900">
                {statusData.activelyRunning
                  ? 'Motor IA evaluando candidatos en lote...'
                  : statusData.status === 'completed'
                  ? 'Evaluación Curricular Completada'
                  : statusData.status === 'partial_failure'
                  ? 'Evaluación Finalizada con Observaciones'
                  : 'Estado de Procesamiento Documental'}
              </h3>
              {statusData.activelyRunning && (
                <span className="w-2 h-2 rounded-full bg-indigo-500 animate-ping" />
              )}
            </div>
            <p className="text-xs text-slate-500 mt-0.5 inline-flex items-center gap-1.5">
              <Clock className="w-3.5 h-3.5 text-slate-400" />
              <span>
                Tiempo de ejecución:{' '}
                <strong className="text-slate-700 tabular-nums">
                  {formatTime(statusData.elapsedSeconds)}
                </strong>
              </span>
            </p>
          </div>
        </div>

        <div className="text-right tabular-nums">
          <span className="text-xl sm:text-2xl font-black text-slate-900">
            {statusData.processedDocuments}
            <span className="text-slate-400 font-semibold text-base">
              /{statusData.totalDocuments}
            </span>
          </span>
          <span className="text-xs text-indigo-600 block font-bold">{percent}% procesado</span>
        </div>
      </div>

      {/* Main Progress Bar */}
      <div className="w-full bg-slate-100 h-2.5 rounded-full overflow-hidden border border-slate-200/70">
        <div
          className={`h-full transition-all duration-300 rounded-full ${
            statusData.status === 'completed'
              ? 'bg-emerald-500'
              : statusData.status === 'partial_failure'
              ? 'bg-amber-500'
              : 'bg-gradient-to-r from-indigo-600 to-violet-600'
          }`}
          style={{ width: `${percent}%` }}
        />
      </div>

      {/* Detailed counters */}
      <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5 pt-2 border-t border-slate-100 text-xs tabular-nums">
        <div className="bg-emerald-50/70 text-emerald-900 px-3 py-2 rounded-xl border border-emerald-200/60">
          <span className="block text-[10px] uppercase font-bold tracking-wider text-emerald-700">
            Completados
          </span>
          <strong className="text-base font-black">{statusData.completedDocuments}</strong>
        </div>

        <div className="bg-indigo-50/70 text-indigo-900 px-3 py-2 rounded-xl border border-indigo-200/60">
          <span className="block text-[10px] uppercase font-bold tracking-wider text-indigo-700">
            En Curso
          </span>
          <strong className="text-base font-black">{statusData.processingDocuments}</strong>
        </div>

        <div className="bg-slate-50 text-slate-800 px-3 py-2 rounded-xl border border-slate-200/80">
          <span className="block text-[10px] uppercase font-bold tracking-wider text-slate-500">
            En Cola
          </span>
          <strong className="text-base font-black">{statusData.pendingDocuments}</strong>
        </div>

        <div className="bg-amber-50/70 text-amber-900 px-3 py-2 rounded-xl border border-amber-200/60">
          <span className="block text-[10px] uppercase font-bold tracking-wider text-amber-700">
            Reintentando
          </span>
          <strong className="text-base font-black">{statusData.retryingDocuments}</strong>
        </div>

        <div className="bg-rose-50/70 text-rose-900 px-3 py-2 rounded-xl border border-rose-200/60">
          <span className="block text-[10px] uppercase font-bold tracking-wider text-rose-700">
            Fallidos
          </span>
          <strong className="text-base font-black">{statusData.failedDocuments}</strong>
        </div>
      </div>

      {/* Failed documents visibility & 1-click recovery */}
      {statusData.failedDocumentItems && statusData.failedDocumentItems.length > 0 && (
        <div className="pt-3 border-t border-rose-100 space-y-2.5">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-bold text-rose-800">
              <FileWarning className="w-4 h-4 text-rose-600 shrink-0" />
              <span>
                {statusData.failedDocumentItems.length} CV(s) con error de procesamiento
              </span>
            </div>
            <button
              type="button"
              onClick={handleRetryAllFailed}
              disabled={retryingAll || statusData.activelyRunning}
              className="px-3 py-1.5 bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold rounded-lg transition disabled:opacity-50 inline-flex items-center gap-1.5 self-start sm:self-auto"
            >
              {retryingAll ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <RefreshCw className="w-3.5 h-3.5" />
              )}
              <span>Reintentar todos ({statusData.failedDocumentItems.length})</span>
            </button>
          </div>

          <div className="divide-y divide-rose-100 bg-rose-50/40 border border-rose-200/70 rounded-xl overflow-hidden">
            {statusData.failedDocumentItems.map((item) => (
              <div
                key={item.id}
                className="px-3.5 py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs"
              >
                <div className="min-w-0">
                  <p className="font-bold text-slate-900 truncate">{item.original_filename}</p>
                  <p
                    className="text-[11px] text-rose-700 truncate mt-0.5"
                    title={item.error || undefined}
                  >
                    {summarizeDocumentError(item.error)}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => handleReanalyzeSingle(item.id)}
                  disabled={retryingDocId === item.id || statusData.activelyRunning}
                  className="px-2.5 py-1 bg-white hover:bg-rose-50 text-rose-700 border border-rose-200 rounded-lg text-[11px] font-bold transition disabled:opacity-50 inline-flex items-center gap-1.5 shrink-0 self-start sm:self-auto"
                >
                  {retryingDocId === item.id ? (
                    <>
                      <Loader2 className="w-3 h-3 animate-spin" />
                      <span>Reanalizando...</span>
                    </>
                  ) : (
                    <>
                      <RefreshCw className="w-3 h-3" />
                      <span>Reanalizar</span>
                    </>
                  )}
                </button>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
