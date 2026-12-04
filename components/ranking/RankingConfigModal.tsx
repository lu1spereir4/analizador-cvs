'use client';

import React, { useState } from 'react';
import { ScoringConfig } from '@/lib/db/types';
import {
  Check,
  Loader2,
  RotateCcw,
  Save,
  ShieldCheck,
  SlidersHorizontal,
  Trophy,
  X,
} from 'lucide-react';

interface RankingConfigModalProps {
  jobId: string;
  currentConfig?: ScoringConfig;
  currentTopCount?: number;
  onClose: () => void;
  onSaved: (updatedConfig: ScoringConfig) => void;
}

const DEFAULT_WEIGHTS = {
  mustHaveCoverage: 40,
  relevantExperience: 20,
  careerStability: 10,
  niceToHaveSkills: 15,
  relevantResponsibilities: 10,
  educationCertifications: 5,
  relevantProjects: 0,
};

const PRESET_TOP_COUNTS = [5, 10, 12, 15, 20, 25];

const WEIGHT_FIELDS: Array<{
  key: keyof typeof DEFAULT_WEIGHTS;
  label: string;
  hint: string;
  barColor: string;
}> = [
  {
    key: 'mustHaveCoverage',
    label: 'Requisitos Obligatorios (Must-Have)',
    hint: 'Cumplimiento de competencias excluyentes',
    barColor: 'bg-indigo-600',
  },
  {
    key: 'relevantExperience',
    label: 'Experiencia Relevante',
    hint: 'Años demostrados en funciones equivalentes',
    barColor: 'bg-sky-500',
  },
  {
    key: 'careerStability',
    label: 'Estabilidad y Permanencia',
    hint: 'Penaliza rotación temprana (<12 meses)',
    barColor: 'bg-emerald-500',
  },
  {
    key: 'niceToHaveSkills',
    label: 'Habilidades Deseables (Nice-to-Have)',
    hint: 'Herramientas complementarias',
    barColor: 'bg-violet-500',
  },
  {
    key: 'relevantResponsibilities',
    label: 'Responsabilidades Ejecutadas',
    hint: 'Complejidad y alcance del rol',
    barColor: 'bg-amber-500',
  },
  {
    key: 'educationCertifications',
    label: 'Formación & Certificaciones',
    hint: 'Títulos y acreditaciones técnicas',
    barColor: 'bg-teal-500',
  },
  {
    key: 'relevantProjects',
    label: 'Proyectos Destacados',
    hint: 'Implementaciones o logros clave',
    barColor: 'bg-rose-500',
  },
];

export default function RankingConfigModal({
  jobId,
  currentConfig,
  currentTopCount = 10,
  onClose,
  onSaved,
}: RankingConfigModalProps) {
  const [topCount, setTopCount] = useState<number>(
    currentConfig?.topCandidatesCount || currentTopCount || 10
  );
  const [ignoreManagers, setIgnoreManagers] = useState<boolean>(
    currentConfig?.ignoreManagersForAnalystRoles ?? true
  );

  const [weights, setWeights] = useState({
    mustHaveCoverage:
      currentConfig?.weights?.mustHaveCoverage ?? DEFAULT_WEIGHTS.mustHaveCoverage,
    relevantExperience:
      currentConfig?.weights?.relevantExperience ?? DEFAULT_WEIGHTS.relevantExperience,
    careerStability:
      currentConfig?.weights?.careerStability ?? DEFAULT_WEIGHTS.careerStability,
    niceToHaveSkills:
      currentConfig?.weights?.niceToHaveSkills ?? DEFAULT_WEIGHTS.niceToHaveSkills,
    relevantResponsibilities:
      currentConfig?.weights?.relevantResponsibilities ??
      DEFAULT_WEIGHTS.relevantResponsibilities,
    educationCertifications:
      currentConfig?.weights?.educationCertifications ??
      DEFAULT_WEIGHTS.educationCertifications,
    relevantProjects:
      currentConfig?.weights?.relevantProjects ?? DEFAULT_WEIGHTS.relevantProjects,
  });

  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const totalWeights = Object.values(weights).reduce((a, b) => a + b, 0);

  const handleResetWeights = () => {
    setWeights({ ...DEFAULT_WEIGHTS });
  };

  const handleSave = async () => {
    if (topCount < 1) {
      setError('El tamaño del ranking debe ser de al menos 1 candidato.');
      return;
    }

    if (totalWeights !== 100) {
      setError(`La suma de los pesos debe ser exactamente 100% (actualmente: ${totalWeights}%).`);
      return;
    }

    setSaving(true);
    setError('');

    const newScoringConfig: ScoringConfig = {
      version: currentConfig?.version || 'ranking-v1',
      topCandidatesCount: topCount,
      ignoreManagersForAnalystRoles: ignoreManagers,
      weights,
      multipliers: currentConfig?.multipliers || {
        VERIFIED_MATCH: 1.0,
        PARTIAL_MATCH: 0.6,
        RELATED_MATCH: 0.35,
        NOT_EVIDENCED: 0.0,
        CONTRADICTED: 0.0,
      },
    };

    try {
      const res = await fetch(`/api/jobs/${jobId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ scoring_config: newScoringConfig }),
      });

      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Error al guardar la configuración');

      onSaved(newScoringConfig);
      onClose();
    } catch (err: unknown) {
      setError((err as Error).message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-sm flex items-center justify-center p-4 overflow-y-auto animate-fade-in">
      <div className="bg-white rounded-2xl max-w-xl w-full shadow-2xl border border-slate-200 overflow-hidden my-8 animate-slide-up">
        {/* Header */}
        <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between bg-slate-50/80">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-indigo-600 text-white flex items-center justify-center shadow-sm">
              <SlidersHorizontal className="w-5 h-5" />
            </div>
            <div>
              <h3 className="font-extrabold text-slate-900 text-base">
                Calibración del Algoritmo de Ranking
              </h3>
              <p className="text-xs text-slate-500">
                Recalcula el ranking en tiempo real sin necesidad de reprocesar con IA.
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="text-slate-400 hover:text-slate-700 hover:bg-slate-200/70 rounded-xl p-1.5 transition"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Content */}
        <div className="p-6 space-y-6 max-h-[75vh] overflow-y-auto text-xs">
          {error && (
            <div className="p-3.5 bg-rose-50 border border-rose-200 text-rose-700 rounded-xl font-semibold">
              {error}
            </div>
          )}

          {/* Section 1: Top N Candidates Size */}
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <label className="font-extrabold text-slate-900 text-sm flex items-center gap-2">
                <Trophy className="w-4 h-4 text-amber-500" />
                <span>Tamaño de Terna / Finalistas Destacados</span>
              </label>
              <span className="px-2.5 py-0.5 rounded-full bg-indigo-50 text-indigo-700 font-extrabold border border-indigo-200 tabular-nums">
                Top {topCount}
              </span>
            </div>

            <div className="grid grid-cols-6 gap-2">
              {PRESET_TOP_COUNTS.map((n) => (
                <button
                  key={n}
                  type="button"
                  onClick={() => setTopCount(n)}
                  className={`py-2 text-center rounded-xl font-bold text-xs transition border tabular-nums ${
                    topCount === n
                      ? 'bg-slate-900 text-white border-slate-900 shadow-sm'
                      : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                  }`}
                >
                  Top {n}
                </button>
              ))}
            </div>

            <div className="flex items-center gap-3 pt-1">
              <span className="text-slate-500 font-medium">Cantidad personalizada:</span>
              <input
                type="number"
                min="1"
                max="100"
                value={topCount}
                onChange={(e) => setTopCount(Math.max(1, parseInt(e.target.value) || 1))}
                className="w-24 px-3 py-1.5 border border-slate-300 rounded-xl text-slate-900 font-extrabold text-center tabular-nums focus:ring-2 focus:ring-indigo-500/25 outline-none"
              />
              <span className="text-slate-400">finalistas para exportación PDF / ZIP / Excel</span>
            </div>
          </div>

          {/* Section 2: Role Overqualification Filter */}
          <div className="pt-4 border-t border-slate-100">
            <button
              type="button"
              onClick={() => setIgnoreManagers(!ignoreManagers)}
              className={`w-full text-left flex items-start justify-between gap-4 p-4 rounded-2xl border transition ${
                ignoreManagers
                  ? 'bg-indigo-50/50 border-indigo-200'
                  : 'bg-slate-50 border-slate-200'
              }`}
            >
              <div className="flex items-start gap-3">
                <ShieldCheck
                  className={`w-5 h-5 mt-0.5 shrink-0 ${
                    ignoreManagers ? 'text-indigo-600' : 'text-slate-400'
                  }`}
                />
                <div>
                  <span className="font-bold text-slate-900 text-xs block">
                    Filtrar sobrecalificación jerárquica en vacantes de Analista
                  </span>
                  <p className="text-slate-500 text-[11px] mt-0.5 leading-relaxed">
                    Relega automáticamente perfiles con cargos recientes de Jefatura, Subgerencia o
                    Gerencia cuando el proceso busca un rol analítico operativo.
                  </p>
                </div>
              </div>

              <div
                className={`w-11 h-6 rounded-full p-0.5 transition shrink-0 mt-0.5 ${
                  ignoreManagers ? 'bg-indigo-600' : 'bg-slate-300'
                }`}
              >
                <div
                  className={`w-5 h-5 rounded-full bg-white shadow transition-transform ${
                    ignoreManagers ? 'translate-x-5' : 'translate-x-0'
                  }`}
                />
              </div>
            </button>
          </div>

          {/* Section 3: Mathematical Weights */}
          <div className="pt-4 border-t border-slate-100 space-y-4">
            <div className="flex items-center justify-between">
              <div>
                <h4 className="font-extrabold text-slate-900 text-sm">
                  Ponderaciones Matemáticas del Score
                </h4>
                <p className="text-slate-500 text-[11px]">
                  Ajusta el peso relativo de cada dimensión curricular (debe sumar 100%).
                </p>
              </div>
              <span
                className={`font-black text-xs px-3 py-1 rounded-full tabular-nums inline-flex items-center gap-1 ${
                  totalWeights === 100
                    ? 'bg-emerald-100 text-emerald-800'
                    : 'bg-amber-100 text-amber-800'
                }`}
              >
                {totalWeights === 100 && <Check className="w-3.5 h-3.5" />}
                Total: {totalWeights}%
              </span>
            </div>

            {/* Live Stacked Distribution Bar */}
            <div className="w-full h-3 bg-slate-100 rounded-full overflow-hidden flex border border-slate-200/80">
              {WEIGHT_FIELDS.map((wf) => {
                const val = weights[wf.key] || 0;
                if (val <= 0) return null;
                const widthPct = totalWeights > 0 ? (val / Math.max(100, totalWeights)) * 100 : 0;
                return (
                  <div
                    key={wf.key}
                    className={`${wf.barColor} h-full transition-all duration-200`}
                    style={{ width: `${widthPct}%` }}
                    title={`${wf.label}: ${val}%`}
                  />
                );
              })}
            </div>

            <div className="space-y-3 bg-slate-50/80 p-4 rounded-2xl border border-slate-200/80">
              {WEIGHT_FIELDS.map((wf) => (
                <div key={wf.key} className="space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <span className={`w-2.5 h-2.5 rounded-full shrink-0 ${wf.barColor}`} />
                      <div className="truncate">
                        <span className="font-bold text-slate-800">{wf.label}</span>
                        <span className="text-[10px] text-slate-400 ml-1.5 hidden sm:inline">
                          · {wf.hint}
                        </span>
                      </div>
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0 tabular-nums">
                      <input
                        type="range"
                        min={0}
                        max={80}
                        step={5}
                        value={weights[wf.key]}
                        onChange={(e) =>
                          setWeights({
                            ...weights,
                            [wf.key]: parseInt(e.target.value, 10) || 0,
                          })
                        }
                        className="w-20 accent-indigo-600 cursor-pointer hidden sm:block"
                      />
                      <input
                        type="number"
                        min="0"
                        max="100"
                        value={weights[wf.key]}
                        onChange={(e) =>
                          setWeights({
                            ...weights,
                            [wf.key]: Math.max(0, parseInt(e.target.value, 10) || 0),
                          })
                        }
                        className="w-14 px-2 py-1 bg-white border border-slate-300 rounded-lg text-right font-extrabold text-xs text-slate-900"
                      />
                      <span className="text-slate-400 font-semibold">%</span>
                    </div>
                  </div>
                </div>
              ))}

              <div className="pt-2 border-t border-slate-200/80 flex justify-end">
                <button
                  type="button"
                  onClick={handleResetWeights}
                  className="inline-flex items-center gap-1 text-[11px] font-semibold text-slate-500 hover:text-indigo-600 transition"
                >
                  <RotateCcw className="w-3 h-3" />
                  <span>Restaurar valores recomendados</span>
                </button>
              </div>
            </div>
          </div>
        </div>

        {/* Footer */}
        <div className="px-6 py-4 bg-slate-50 border-t border-slate-200 flex items-center justify-between">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 border border-slate-300 hover:bg-slate-100 text-slate-700 font-bold rounded-xl text-xs transition"
          >
            Cancelar
          </button>
          <button
            type="button"
            onClick={handleSave}
            disabled={saving || totalWeights !== 100}
            className="px-5 py-2.5 bg-indigo-600 hover:bg-indigo-700 text-white font-bold rounded-xl text-xs shadow-sm transition disabled:opacity-50 inline-flex items-center gap-2"
          >
            {saving ? (
              <>
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                <span>Recalculando...</span>
              </>
            ) : (
              <>
                <Save className="w-3.5 h-3.5" />
                <span>Guardar y Recalcular Ranking</span>
              </>
            )}
          </button>
        </div>
      </div>
    </div>
  );
}
