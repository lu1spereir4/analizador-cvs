'use client';

import React, { useState } from 'react';
import { AudioInterviewRecord } from '@/lib/db/types';
import ScoreRing from '@/components/ui/ScoreRing';
import {
  BarChart3,
  Check,
  CheckCircle2,
  ClipboardList,
  Copy,
  FileText,
  Mic,
  Volume2,
  X,
} from 'lucide-react';

interface AudioPautaModalProps {
  interview: AudioInterviewRecord | null;
  onClose: () => void;
}

export default function AudioPautaModal({ interview, onClose }: AudioPautaModalProps) {
  const [activeTab, setActiveTab] = useState<'pauta' | 'competencies' | 'transcription'>('pauta');
  const [copied, setCopied] = useState(false);

  if (!interview) return null;

  const handleCopy = () => {
    if (interview.pauta_text) {
      navigator.clipboard.writeText(interview.pauta_text);
      setCopied(true);
      setTimeout(() => setCopied(false), 2500);
    }
  };

  const getRatingStyles = (rating?: string) => {
    switch (rating) {
      case 'EXCEPCIONAL':
        return {
          badge: 'bg-emerald-100 text-emerald-800 border-emerald-200',
          bar: 'bg-emerald-500',
        };
      case 'SATISFACTORIO':
        return {
          badge: 'bg-indigo-100 text-indigo-800 border-indigo-200',
          bar: 'bg-indigo-600',
        };
      case 'CON OPORTUNIDADES DE MEJORA':
        return {
          badge: 'bg-amber-100 text-amber-800 border-amber-200',
          bar: 'bg-amber-500',
        };
      case 'INSUFICIENTE':
        return {
          badge: 'bg-rose-100 text-rose-800 border-rose-200',
          bar: 'bg-rose-500',
        };
      default:
        return {
          badge: 'bg-slate-100 text-slate-800 border-slate-200',
          bar: 'bg-slate-400',
        };
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/65 backdrop-blur-sm animate-fade-in">
      <div className="bg-white rounded-3xl shadow-2xl border border-slate-200 w-full max-w-4xl max-h-[92vh] flex flex-col overflow-hidden animate-slide-up">
        {/* Header */}
        <div className="px-6 py-5 border-b border-slate-200 bg-gradient-to-r from-slate-50 via-white to-indigo-50/40 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3.5 min-w-0">
            <div className="w-12 h-12 rounded-2xl bg-indigo-600 text-white flex items-center justify-center text-base font-black shadow-sm shrink-0 tabular-nums">
              {interview.rank ? `#${interview.rank}` : <Mic className="w-5 h-5" />}
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <h2 className="text-lg sm:text-xl font-black text-slate-900 truncate">
                  {interview.candidate_name || interview.original_filename}
                </h2>
                {interview.recomendacion && (
                  <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-bold bg-emerald-100 text-emerald-800 border border-emerald-200">
                    <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                    {interview.recomendacion}
                  </span>
                )}
              </div>
              <p className="text-xs text-slate-500 mt-0.5 truncate">
                Evaluador: {interview.evaluator_name || 'N/A'} • Fecha:{' '}
                {interview.evaluation_date || 'N/A'} • {interview.original_filename}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            {interview.interview_score !== null && interview.interview_score !== undefined && (
              <ScoreRing score={interview.interview_score} size="sm" variant="indigo" />
            )}
            <button
              onClick={onClose}
              className="w-9 h-9 rounded-xl flex items-center justify-center text-slate-400 hover:text-slate-700 hover:bg-slate-200/60 transition"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Audio Player bar */}
        {interview.blob_path && (
          <div className="px-6 py-2.5 bg-slate-100/80 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <span className="text-xs font-bold text-slate-700 inline-flex items-center gap-1.5">
              <Volume2 className="w-4 h-4 text-indigo-600" />
              <span>Reproductor de entrevista original</span>
            </span>
            <audio
              controls
              className="h-8 max-w-md w-full"
              src={`/api/upload/file?audioId=${encodeURIComponent(interview.id)}`}
            />
          </div>
        )}

        {/* Tab selection & Action bar */}
        <div className="px-6 bg-slate-50/70 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
          <div className="flex gap-1 overflow-x-auto">
            <button
              onClick={() => setActiveTab('pauta')}
              className={`py-3 px-3.5 text-xs font-bold border-b-2 transition inline-flex items-center gap-1.5 whitespace-nowrap ${
                activeTab === 'pauta'
                  ? 'border-indigo-600 text-indigo-600 bg-white/80'
                  : 'border-transparent text-slate-500 hover:text-slate-800'
              }`}
            >
              <ClipboardList className="w-3.5 h-3.5" />
              <span>Pauta Lista para Copiar</span>
            </button>
            <button
              onClick={() => setActiveTab('competencies')}
              className={`py-3 px-3.5 text-xs font-bold border-b-2 transition inline-flex items-center gap-1.5 whitespace-nowrap ${
                activeTab === 'competencies'
                  ? 'border-indigo-600 text-indigo-600 bg-white/80'
                  : 'border-transparent text-slate-500 hover:text-slate-800'
              }`}
            >
              <BarChart3 className="w-3.5 h-3.5" />
              <span>8 Competencias STAR ({interview.competencies?.length || 0})</span>
            </button>
            <button
              onClick={() => setActiveTab('transcription')}
              className={`py-3 px-3.5 text-xs font-bold border-b-2 transition inline-flex items-center gap-1.5 whitespace-nowrap ${
                activeTab === 'transcription'
                  ? 'border-indigo-600 text-indigo-600 bg-white/80'
                  : 'border-transparent text-slate-500 hover:text-slate-800'
              }`}
            >
              <FileText className="w-3.5 h-3.5" />
              <span>Transcripción Íntegra</span>
            </button>
          </div>

          {activeTab === 'pauta' && interview.pauta_text && (
            <button
              onClick={handleCopy}
              className={`my-2 px-3.5 py-1.5 rounded-xl text-xs font-bold transition inline-flex items-center gap-1.5 shadow-sm ${
                copied
                  ? 'bg-emerald-600 text-white'
                  : 'bg-indigo-600 hover:bg-indigo-700 text-white'
              }`}
            >
              {copied ? (
                <>
                  <Check className="w-3.5 h-3.5" />
                  <span>¡Copiada al Portapapeles!</span>
                </>
              ) : (
                <>
                  <Copy className="w-3.5 h-3.5" />
                  <span>Copiar Pauta Completa</span>
                </>
              )}
            </button>
          )}
        </div>

        {/* Modal Body */}
        <div className="p-6 overflow-y-auto flex-1 space-y-4">
          {activeTab === 'pauta' && (
            <div className="space-y-3 animate-fade-in">
              <div className="flex items-center justify-between">
                <p className="text-xs text-slate-500 font-medium">
                  Documento estructurado listo para pegar directamente en informes corporativos,
                  Word o Notion:
                </p>
              </div>
              <pre className="p-5 bg-slate-950 text-slate-100 rounded-2xl text-xs font-mono whitespace-pre-wrap leading-relaxed max-h-[56vh] overflow-y-auto selection:bg-indigo-500 selection:text-white border border-slate-800 shadow-inner">
                {interview.pauta_text || 'No hay pauta generada aún.'}
              </pre>
            </div>
          )}

          {activeTab === 'competencies' && (
            <div className="space-y-4 animate-fade-in">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {interview.competencies && interview.competencies.length > 0 ? (
                  interview.competencies.map((comp) => {
                    const styles = getRatingStyles(comp.puntuacion);
                    return (
                      <div
                        key={comp.numero}
                        className="p-4 rounded-2xl border border-slate-200/90 bg-white hover:border-indigo-300 transition shadow-soft space-y-3"
                      >
                        <div className="space-y-2">
                          <div className="flex items-start justify-between gap-2">
                            <div>
                              <span className="text-[10px] font-extrabold text-slate-400 uppercase tracking-wider">
                                Competencia {comp.numero}
                              </span>
                              <h4 className="text-sm font-extrabold text-slate-900">
                                {comp.nombre}
                              </h4>
                            </div>
                            <span
                              className={`px-2 py-0.5 rounded-full text-[10px] font-extrabold border shrink-0 ${styles.badge}`}
                            >
                              {comp.puntuacion}
                            </span>
                          </div>

                          <div className="w-full h-1.5 bg-slate-100 rounded-full overflow-hidden">
                            <div
                              className={`h-full rounded-full ${styles.bar}`}
                              style={{ width: `${Math.min(100, Math.max(10, comp.score_num || 50))}%` }}
                            />
                          </div>
                        </div>

                        {comp.pregunta && (
                          <div className="text-xs text-slate-600 bg-slate-50 p-2.5 rounded-xl border border-slate-100">
                            <span className="font-bold text-slate-800">Pregunta:</span>{' '}
                            {comp.pregunta}
                          </div>
                        )}

                        <div className="text-xs space-y-1.5 leading-relaxed">
                          <div>
                            <span className="font-bold text-indigo-950">Situación / Tarea:</span>{' '}
                            <span className="text-slate-700">{comp.situacion_tarea}</span>
                          </div>
                          <div>
                            <span className="font-bold text-indigo-950">Acción:</span>{' '}
                            <span className="text-slate-700">{comp.accion}</span>
                          </div>
                          <div>
                            <span className="font-bold text-indigo-950">Resultado:</span>{' '}
                            <span className="text-slate-700">{comp.resultado}</span>
                          </div>
                        </div>

                        {comp.justificacion && (
                          <div className="pt-2 border-t border-slate-100 text-[11px] text-slate-500">
                            <span className="font-bold text-slate-700">Sustento:</span>{' '}
                            {comp.justificacion}
                          </div>
                        )}
                      </div>
                    );
                  })
                ) : (
                  <p className="text-sm text-slate-500 col-span-2">
                    No hay competencias evaluadas aún.
                  </p>
                )}
              </div>

              {interview.guia_observacion && (
                <div className="mt-4 p-5 rounded-2xl bg-slate-50 border border-slate-200/90 space-y-3">
                  <h4 className="text-xs font-extrabold text-slate-800 uppercase tracking-wider">
                    Guía de Observación Cualitativa Integral
                  </h4>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
                    <div className="bg-white p-3 rounded-xl border border-slate-200/80">
                      <span className="font-bold text-slate-900 block mb-0.5">
                        Comunicación e Impacto
                      </span>
                      <span className="text-slate-600 leading-relaxed">
                        {interview.guia_observacion.comunicacion_impacto}
                      </span>
                    </div>
                    <div className="bg-white p-3 rounded-xl border border-slate-200/80">
                      <span className="font-bold text-slate-900 block mb-0.5">Área Cognitiva</span>
                      <span className="text-slate-600 leading-relaxed">
                        {interview.guia_observacion.area_cognitiva}
                      </span>
                    </div>
                    <div className="bg-white p-3 rounded-xl border border-slate-200/80">
                      <span className="font-bold text-slate-900 block mb-0.5">Área Emocional</span>
                      <span className="text-slate-600 leading-relaxed">
                        {interview.guia_observacion.area_emocional}
                      </span>
                    </div>
                    <div className="bg-white p-3 rounded-xl border border-slate-200/80">
                      <span className="font-bold text-slate-900 block mb-0.5">
                        Área Relacional
                      </span>
                      <span className="text-slate-600 leading-relaxed">
                        {interview.guia_observacion.area_relacional}
                      </span>
                    </div>
                  </div>
                </div>
              )}
            </div>
          )}

          {activeTab === 'transcription' && (
            <div className="space-y-2.5 animate-fade-in">
              <div className="flex items-center justify-between">
                <span className="text-xs text-slate-500 font-medium">
                  Transcripción literal generada automáticamente a partir de la grabación:
                </span>
                <button
                  onClick={() => {
                    if (interview.transcription) {
                      navigator.clipboard.writeText(interview.transcription);
                      setCopied(true);
                      setTimeout(() => setCopied(false), 2000);
                    }
                  }}
                  className="text-xs font-bold text-indigo-600 hover:text-indigo-800 inline-flex items-center gap-1"
                >
                  {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                  <span>{copied ? 'Copiada' : 'Copiar transcripción'}</span>
                </button>
              </div>
              <div className="p-5 bg-slate-50 border border-slate-200/90 rounded-2xl text-xs text-slate-800 font-sans leading-relaxed whitespace-pre-wrap max-h-[56vh] overflow-y-auto">
                {interview.transcription || 'No hay transcripción disponible.'}
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-6 py-4 border-t border-slate-200 bg-slate-50 flex items-center justify-between">
          <span className="text-xs text-slate-500">
            Modelo de Evaluación Conductual por Competencias STAR
          </span>
          <button
            onClick={onClose}
            className="px-5 py-2 bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold rounded-xl transition"
          >
            Cerrar
          </button>
        </div>
      </div>
    </div>
  );
}
