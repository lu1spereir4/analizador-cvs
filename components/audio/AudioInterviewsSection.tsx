'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { AudioInterviewRecord } from '@/lib/db/types';
import { LinkedCandidateSummary, UNLINKED_SENTINEL } from '@/lib/analysis/audioMatching';
import AudioUploadZone from './AudioUploadZone';
import AudioPautaModal from './AudioPautaModal';
import ScoreRing from '@/components/ui/ScoreRing';
import AvatarInitials from '@/components/ui/AvatarInitials';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Clock,
  Cloud,
  Copy,
  Eye,
  FileText,
  Link2,
  Loader2,
  Mic,
  Play,
  Sparkles,
  Trash2,
  Trophy,
} from 'lucide-react';

type EnrichedAudioInterview = AudioInterviewRecord & {
  linkedCandidate?: LinkedCandidateSummary | null;
};

interface AvailableCandidateOption {
  id: string;
  fullName: string;
  currentRole: string | null;
  rank: number | null;
  score: number;
}

interface AudioInterviewsSectionProps {
  jobId: string;
  jobTitle?: string;
  onAudioDataChanged?: () => void;
}

export default function AudioInterviewsSection({
  jobId,
  onAudioDataChanged,
}: AudioInterviewsSectionProps) {
  const [interviews, setInterviews] = useState<EnrichedAudioInterview[]>([]);
  const [availableCandidates, setAvailableCandidates] = useState<AvailableCandidateOption[]>([]);
  const [loading, setLoading] = useState(true);
  const [processingId, setProcessingId] = useState<string | null>(null);
  const [processingAll, setProcessingAll] = useState(false);
  const [activeAudioIds, setActiveAudioIds] = useState<string[]>([]);
  const [linkingAudioId, setLinkingAudioId] = useState<string | null>(null);
  const [selectedInterview, setSelectedInterview] = useState<AudioInterviewRecord | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const fetchInterviews = useCallback(async () => {
    try {
      const res = await fetch(`/api/jobs/${jobId}/audio`);
      if (res.ok) {
        const data = await res.json();
        const processingIds: string[] = data.processingIds || [];
        setInterviews(data.interviews || []);
        setAvailableCandidates(data.availableCandidates || []);
        setActiveAudioIds(processingIds);
        return processingIds.length;
      }
    } catch (err) {
      console.error('Error fetching audio interviews:', err);
    } finally {
      setLoading(false);
    }
    return null;
  }, [jobId]);

  useEffect(() => {
    void fetchInterviews();
  }, [fetchInterviews]);

  const hasActiveAudio = activeAudioIds.length > 0;
  useEffect(() => {
    if (!hasActiveAudio) return;

    let cancelled = false;
    let timer = window.setTimeout(poll, 2500);

    async function poll() {
      const remaining = await fetchInterviews();
      if (cancelled) return;
      if (remaining === 0) {
        onAudioDataChanged?.();
      } else {
        timer = window.setTimeout(poll, 2500);
      }
    }

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [fetchInterviews, hasActiveAudio, onAudioDataChanged]);

  const handleProcessAudio = async (audioId?: string) => {
    setProcessingId(audioId ?? null);
    setProcessingAll(!audioId);
    setError(null);
    try {
      const action = audioId ? `${encodeURIComponent(audioId)}/process` : 'process-all';
      const res = await fetch(`/api/jobs/${jobId}/audio/${action}`, { method: 'POST' });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Error al procesar audio');
      setActiveAudioIds(data.processingIds || []);
      if ((await fetchInterviews()) === 0) {
        onAudioDataChanged?.();
      }
    } catch (err: unknown) {
      setError((err as Error).message);
    } finally {
      setProcessingId(null);
      setProcessingAll(false);
    }
  };

  const handleLinkCandidate = async (audioId: string, value: string) => {
    setLinkingAudioId(audioId);
    try {
      const payload =
        value === '__auto__'
          ? { mode: 'auto' }
          : { candidate_analysis_id: value || UNLINKED_SENTINEL };

      const res = await fetch(`/api/jobs/${jobId}/audio/${audioId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      if (!res.ok) {
        const data = await res.json();
        throw new Error(data.error || 'Error vinculando candidato');
      }
      await fetchInterviews();
      onAudioDataChanged?.();
    } catch (err: unknown) {
      setError((err as Error).message);
    } finally {
      setLinkingAudioId(null);
    }
  };

  const handleDelete = async (audioId: string) => {
    if (!confirm('¿Estás seguro de que deseas eliminar esta grabación de audio?')) return;
    try {
      const res = await fetch(`/api/jobs/${jobId}/audio/${audioId}`, {
        method: 'DELETE',
      });
      if (res.ok) {
        setInterviews((prev) => prev.filter((i) => i.id !== audioId));
        onAudioDataChanged?.();
      }
    } catch (err) {
      console.error('Error deleting audio:', err);
    }
  };

  const handleDirectCopy = (item: AudioInterviewRecord) => {
    if (item.pauta_text) {
      navigator.clipboard.writeText(item.pauta_text);
      setCopiedId(item.id);
      setTimeout(() => setCopiedId(null), 2500);
    }
  };

  const completed = interviews.filter((i) => i.status === 'completed');
  const pending = interviews.filter((i) => i.status !== 'completed');

  return (
    <div className="space-y-6 animate-fade-in">
      {/* Overview and CTA Header */}
      <div className="bg-white border border-slate-200/90 rounded-2xl p-6 shadow-soft flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="flex items-start gap-3.5">
          <div className="w-11 h-11 rounded-2xl bg-indigo-50 border border-indigo-100 text-indigo-600 flex items-center justify-center shrink-0">
            <Mic className="w-5 h-5" />
          </div>
          <div>
            <h2 className="text-lg sm:text-xl font-extrabold text-slate-900 tracking-tight">
              Evaluación Conductual STAR & Cruce 360°
            </h2>
            <p className="text-xs text-slate-500 mt-1 max-w-2xl leading-relaxed">
              Sube entrevistas grabadas de hasta <strong>1 hora (200 MB vía Google File API)</strong>.
              El motor transcribe, califica las 8 competencias corporativas STAR, redacta la Pauta
              ejecutiva y consolida el <strong>Score 360° (60% CV + 40% Audio)</strong>.
            </p>
          </div>
        </div>

        {pending.length > 0 && (
          <button
            onClick={() => handleProcessAudio()}
            disabled={processingAll || hasActiveAudio || Boolean(processingId)}
            className="px-5 py-2.5 bg-indigo-600 hover:bg-indigo-700 disabled:bg-indigo-300 text-white font-bold text-xs rounded-xl shadow-sm transition inline-flex items-center gap-2 shrink-0 self-start md:self-center"
          >
            {processingAll || hasActiveAudio ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                <span>{hasActiveAudio ? `Audios en procesamiento: ${activeAudioIds.length}` : 'Iniciando análisis...'}</span>
              </>
            ) : (
              <>
                <Sparkles className="w-4 h-4" />
                <span>
                  Procesar {pending.length} Pendiente{pending.length > 1 ? 's' : ''} por Lotes
                </span>
              </>
            )}
          </button>
        )}
      </div>

      {error && (
        <div className="p-4 bg-rose-50 border border-rose-200 rounded-2xl text-xs font-medium text-rose-700 flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {/* Upload Zone */}
      <AudioUploadZone
        jobId={jobId}
        onUploadComplete={() => {
          fetchInterviews();
          onAudioDataChanged?.();
        }}
      />

      {loading && interviews.length === 0 && (
        <div className="text-center py-8 text-xs text-slate-400">
          Cargando entrevistas de audio...
        </div>
      )}

      {/* Completed Ranked Candidates */}
      {completed.length > 0 && (
        <div className="space-y-4">
          <div className="flex items-center gap-2">
            <div className="w-7 h-7 rounded-lg bg-amber-100 text-amber-700 flex items-center justify-center">
              <Trophy className="w-4 h-4" />
            </div>
            <div>
              <h3 className="text-base sm:text-lg font-extrabold text-slate-900">
                Candidatos Entrevistados & Evaluados ({completed.length})
              </h3>
              <p className="text-xs text-slate-500">
                Ordenados por desempeño conductual STAR con vinculación curricular en vivo.
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {completed.map((item, idx) => {
              const rank = item.rank || idx + 1;
              const isFirst = rank === 1;
              const isSecond = rank === 2;
              const isThird = rank === 3;
              const linked = item.linkedCandidate;

              return (
                <div
                  key={item.id}
                  className={`bg-white border rounded-2xl p-5 shadow-soft hover:shadow-elevated transition flex flex-col justify-between space-y-4 ${
                    isFirst
                      ? 'border-amber-300/90'
                      : 'border-slate-200/90 hover:border-indigo-300'
                  }`}
                >
                  <div className="space-y-3.5">
                    {/* Header info */}
                    <div className="flex items-start justify-between gap-3">
                      <div className="flex items-center gap-3 min-w-0">
                        <div className="relative shrink-0">
                          <AvatarInitials
                            name={item.candidate_name || item.original_filename}
                            size="md"
                            highlight={
                              isFirst ? 'gold' : isSecond ? 'silver' : isThird ? 'bronze' : 'default'
                            }
                          />
                          <span className="absolute -top-1.5 -left-1.5 px-1.5 py-0.5 rounded-md text-[10px] font-black bg-slate-900 text-white tabular-nums">
                            #{rank}
                          </span>
                        </div>

                        <div className="min-w-0">
                          <h4 className="text-sm sm:text-base font-extrabold text-slate-900 leading-tight truncate">
                            {item.candidate_name || item.original_filename}
                          </h4>
                          <p className="text-xs text-slate-500 mt-0.5 truncate">
                            Evaluador: {item.evaluator_name || 'N/A'} • {item.evaluation_date || 'N/A'}
                          </p>
                        </div>
                      </div>

                      <ScoreRing
                        score={item.interview_score ?? 0}
                        size="sm"
                        variant="indigo"
                      />
                    </div>

                    {/* Bidirectional CV <-> Audio Link Box */}
                    <div className="p-3 rounded-xl bg-indigo-50/60 border border-indigo-100 space-y-2">
                      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                        {linked ? (
                          <div className="flex items-center gap-1.5 flex-wrap tabular-nums">
                            <span className="inline-flex items-center gap-1 font-bold text-indigo-950">
                              <Link2 className="w-3.5 h-3.5 text-indigo-600" />
                              CV #{linked.rank || '-'}: {linked.fullName}
                            </span>
                            <span className="px-2 py-0.5 rounded-md bg-white border border-indigo-200 text-[11px] font-bold text-slate-700">
                              CV: {linked.cvScore}
                            </span>
                            {linked.combinedScore !== null && (
                              <span className="px-2 py-0.5 rounded-md bg-indigo-600 text-white text-[11px] font-extrabold">
                                360°: {linked.combinedScore}
                              </span>
                            )}
                          </div>
                        ) : (
                          <span className="text-[11px] text-slate-500 italic">
                            Sin CV vinculado en el ranking actual
                          </span>
                        )}

                        {availableCandidates.length > 0 && (
                          <select
                            disabled={linkingAudioId === item.id}
                            value={linked?.id || UNLINKED_SENTINEL}
                            onChange={(e) => handleLinkCandidate(item.id, e.target.value)}
                            className="text-[11px] bg-white border border-slate-300 rounded-lg px-2 py-1 text-slate-700 font-semibold focus:outline-none focus:ring-1 focus:ring-indigo-500 max-w-[210px]"
                            title="Vincular o cambiar candidato de CV"
                          >
                            <option value={UNLINKED_SENTINEL}>— Sin vincular a CV —</option>
                            <option value="__auto__">Auto-detectar por nombre</option>
                            {availableCandidates.map((cand) => (
                              <option key={cand.id} value={cand.id}>
                                #{cand.rank || '-'} {cand.fullName} ({cand.score} pts)
                              </option>
                            ))}
                          </select>
                        )}
                      </div>
                    </div>

                    {/* Recommendation Badge */}
                    {item.recomendacion && (
                      <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-bold bg-emerald-50 text-emerald-800 border border-emerald-200">
                        <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                        <span>{item.recomendacion}</span>
                      </div>
                    )}

                    {/* Executive summary preview */}
                    {item.resumen_ejecutivo && (
                      <p className="text-xs text-slate-600 line-clamp-3 bg-slate-50/90 p-3 rounded-xl border border-slate-200/70 leading-relaxed">
                        {item.resumen_ejecutivo}
                      </p>
                    )}

                    {/* Competencies Badges preview */}
                    {item.competencies && item.competencies.length > 0 && (
                      <div className="flex flex-wrap gap-1.5">
                        {item.competencies.slice(0, 4).map((c) => (
                          <span
                            key={c.numero}
                            className="text-[10px] font-semibold px-2 py-0.5 rounded-md bg-slate-100 text-slate-700 border border-slate-200/80"
                            title={`${c.nombre}: ${c.puntuacion}`}
                          >
                            {c.nombre.split('/')[0].split('-')[0].trim()}:{' '}
                            <strong className="text-indigo-700">{c.puntuacion}</strong>
                          </span>
                        ))}
                        {item.competencies.length > 4 && (
                          <span className="text-[10px] text-slate-400 font-bold self-center">
                            +{item.competencies.length - 4} más
                          </span>
                        )}
                      </div>
                    )}

                    {/* Audio playback */}
                    {item.blob_path && (
                      <div className="pt-1">
                        <audio
                          controls
                          className="h-8 w-full rounded-lg"
                        src={`/api/upload/file?audioId=${encodeURIComponent(item.id)}`}
                        />
                      </div>
                    )}
                  </div>

                  {/* Actions Bar */}
                  <div className="pt-3 border-t border-slate-100 flex items-center justify-between gap-2 flex-wrap">
                    <div className="flex items-center gap-1.5">
                      <button
                        onClick={() => handleDirectCopy(item)}
                        className={`px-3 py-1.5 rounded-xl text-xs font-bold transition inline-flex items-center gap-1.5 shadow-sm ${
                          copiedId === item.id
                            ? 'bg-emerald-600 text-white'
                            : 'bg-emerald-600 hover:bg-emerald-700 text-white'
                        }`}
                      >
                        {copiedId === item.id ? (
                          <>
                            <Check className="w-3.5 h-3.5" />
                            <span>¡Pauta Copiada!</span>
                          </>
                        ) : (
                          <>
                            <Copy className="w-3.5 h-3.5" />
                            <span>Copiar Pauta</span>
                          </>
                        )}
                      </button>

                      {linked && (
                        <a
                          href={`/api/jobs/${jobId}/candidates/${linked.id}/export/pdf`}
                          className="px-2.5 py-1.5 bg-rose-50 hover:bg-rose-600 hover:text-white text-rose-700 border border-rose-200 rounded-xl text-xs font-bold transition inline-flex items-center gap-1"
                          title="Descargar Informe Ejecutivo PDF 360°"
                        >
                          <FileText className="w-3.5 h-3.5" />
                          <span>PDF 360°</span>
                        </a>
                      )}
                    </div>

                    <div className="flex items-center gap-1.5">
                      <button
                        onClick={() => setSelectedInterview(item)}
                        className="px-3 py-1.5 bg-slate-100 hover:bg-indigo-600 text-slate-700 hover:text-white font-bold text-xs rounded-xl transition inline-flex items-center gap-1.5"
                      >
                        <Eye className="w-3.5 h-3.5" />
                        <span>Pauta & Detalle</span>
                      </button>

                      <button
                        onClick={() => handleDelete(item.id)}
                        className="p-1.5 text-slate-400 hover:text-rose-600 hover:bg-rose-50 rounded-xl transition"
                        title="Eliminar grabación"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Pending / Processing Audios List */}
      {pending.length > 0 && (
        <div className="space-y-3">
          <h3 className="text-sm font-extrabold text-slate-900 flex items-center gap-2">
            <Clock className="w-4 h-4 text-indigo-600" />
            <span>Grabaciones en Cola de Procesamiento ({pending.length})</span>
          </h3>

          <div className="bg-white border border-slate-200/90 rounded-2xl divide-y divide-slate-100 overflow-hidden shadow-soft">
            {pending.map((item) => {
              const sizeMb = item.file_size / (1024 * 1024);
              const usesFileApi = sizeMb >= 15;
              const linked = item.linkedCandidate;
              const isActive = activeAudioIds.includes(item.id);
              const isProcessing = item.status === 'transcribing' || item.status === 'analyzing';

              return (
                <div
                  key={item.id}
                  className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4"
                >
                  <div className="flex items-start gap-3">
                    <div className="w-10 h-10 rounded-xl bg-slate-100 text-slate-600 flex items-center justify-center shrink-0">
                      <Mic className="w-5 h-5" />
                    </div>
                    <div>
                      <div className="flex items-center gap-2 flex-wrap">
                        <h4 className="text-sm font-bold text-slate-900">
                          {item.original_filename}
                        </h4>
                        {usesFileApi && (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-sky-50 text-sky-700 border border-sky-200 text-[10px] font-bold">
                            <Cloud className="w-3 h-3" />
                            Google File API (&gt;15MB)
                          </span>
                        )}
                        {linked && (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-indigo-50 text-indigo-700 border border-indigo-200 text-[10px] font-bold">
                            <Link2 className="w-3 h-3" />
                            CV: {linked.fullName}
                          </span>
                        )}
                      </div>
                      <p className="text-xs text-slate-400 mt-0.5 tabular-nums">
                        Tamaño: {sizeMb.toFixed(1)} MB • Estado:{' '}
                        <span className="font-bold text-indigo-600">
                          {isActive
                            ? isProcessing ? 'Transcribiendo y evaluando con IA...' : 'En espera de análisis'
                            : isProcessing
                            ? 'Análisis interrumpido'
                            : item.status === 'failed'
                            ? 'Falló el análisis'
                            : 'Listo para procesar'}
                        </span>
                      </p>
                      {item.error && (
                        <p className="text-xs text-rose-600 mt-1 font-medium">{item.error}</p>
                      )}
                    </div>
                  </div>

                  <div className="flex items-center gap-2 self-end sm:self-center">
                    {availableCandidates.length > 0 && (
                      <select
                        disabled={linkingAudioId === item.id}
                        value={linked?.id || UNLINKED_SENTINEL}
                        onChange={(e) => handleLinkCandidate(item.id, e.target.value)}
                        className="text-[11px] bg-slate-50 border border-slate-300 rounded-xl px-2.5 py-1.5 text-slate-700 font-semibold max-w-[180px]"
                        title="Pre-vincular a candidato de CV"
                      >
                        <option value={UNLINKED_SENTINEL}>Vincular a CV...</option>
                        {availableCandidates.map((cand) => (
                          <option key={cand.id} value={cand.id}>
                            #{cand.rank || '-'} {cand.fullName}
                          </option>
                        ))}
                      </select>
                    )}

                    <button
                      onClick={() => handleProcessAudio(item.id)}
                      disabled={isActive || Boolean(processingId) || processingAll}
                      className="px-3.5 py-1.5 bg-indigo-50 hover:bg-indigo-600 hover:text-white disabled:bg-slate-100 text-indigo-700 disabled:text-slate-400 text-xs font-bold rounded-xl border border-indigo-200 transition inline-flex items-center gap-1.5"
                    >
                      {isActive || processingId === item.id ? (
                        <>
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          <span>Procesando...</span>
                        </>
                      ) : (
                        <>
                          <Play className="w-3.5 h-3.5 fill-current" />
                          <span>Analizar IA</span>
                        </>
                      )}
                    </button>

                    <button
                      onClick={() => handleDelete(item.id)}
                      className="p-1.5 text-slate-400 hover:text-rose-600 hover:bg-rose-50 rounded-xl transition"
                      title="Eliminar"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Modal for full Pauta */}
      <AudioPautaModal
        interview={selectedInterview}
        onClose={() => setSelectedInterview(null)}
      />
    </div>
  );
}
