'use client';

import React, { useMemo, useState } from 'react';
import {
  CandidateAnalysisRecord,
  MatchStatus,
  StructuredJobProfile,
} from '@/lib/db/types';
import { analyzeCareerStability } from '@/lib/analysis/experience';
import { LinkedAudioSummary } from '@/lib/analysis/audioMatching';
import { resolveCriterionMeta } from '@/lib/analysis/interviewGuideClient';
import ScoreRing from '@/components/ui/ScoreRing';
import RadarChartSvg from '@/components/ui/RadarChartSvg';
import AvatarInitials from '@/components/ui/AvatarInitials';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Eye,
  FileText,
  Mic,
  Scale,
  Trophy,
  X,
} from 'lucide-react';

type EnrichedCandidate = CandidateAnalysisRecord & {
  linkedAudioInterview?: LinkedAudioSummary | null;
  combinedScore?: number | null;
  document?: {
    id: string;
    original_filename: string;
    normalized_filename: string | null;
  } | null;
};

interface CandidateComparisonModalProps {
  jobId: string;
  jobTitle: string;
  structuredProfile?: StructuredJobProfile | null;
  candidates: EnrichedCandidate[];
  onClose: () => void;
  onSelectCandidateDetail: (candidate: EnrichedCandidate) => void;
  onRemoveFromComparison?: (candidateId: string) => void;
}

export default function CandidateComparisonModal({
  jobId,
  jobTitle,
  structuredProfile,
  candidates,
  onClose,
  onSelectCandidateDetail,
  onRemoveFromComparison,
}: CandidateComparisonModalProps) {
  const [showRadarBanner, setShowRadarBanner] = useState(true);

  const minYearsReq = structuredProfile?.experienceRequirements?.minYears || 0;

  const radarSeries = useMemo(() => {
    return candidates.map((cand) => {
      const p = cand.candidate_profile;
      const stab =
        cand.stability_analysis ||
        analyzeCareerStability(p?.experience || [], p?.totalExperienceYears);
      const mustHaveVal = Math.max(0, Math.min(100, Number(cand.must_have_coverage || 0)));
      const relYears = Number(cand.relevant_experience || 0);
      const expVal =
        minYearsReq > 0
          ? relYears >= minYearsReq
            ? Math.min(100, 82 + (relYears - minYearsReq) * 5)
            : Math.round((relYears / minYearsReq) * 80)
          : Math.min(100, relYears * 18);
      const stabVal = Math.max(0, Math.min(100, Number(stab.score || 70)));

      const niceCriteria = (cand.criterion_evaluation?.criteria || []).filter(
        (c) => !resolveCriterionMeta(c.criterionId, structuredProfile).isMustHave
      );
      let niceVal = Number(cand.score || 0);
      if (niceCriteria.length > 0) {
        const sum = niceCriteria.reduce((acc, item) => {
          if (item.status === 'VERIFIED_MATCH') return acc + 100;
          if (item.status === 'PARTIAL_MATCH') return acc + 60;
          if (item.status === 'RELATED_MATCH') return acc + 35;
          return acc;
        }, 0);
        niceVal = Math.round(sum / niceCriteria.length);
      }

      const fit360Val = Math.max(
        0,
        Math.min(
          100,
          Number(
            cand.combinedScore ??
              cand.linkedAudioInterview?.interview_score ??
              cand.score ??
              0
          )
        )
      );

      return {
        id: cand.id,
        label: `#${cand.rank || '-'} ${p?.fullName || 'Candidato'}`,
        values: [mustHaveVal, expVal, stabVal, niceVal, fit360Val] as [
          number,
          number,
          number,
          number,
          number,
        ],
      };
    });
  }, [candidates, minYearsReq, structuredProfile]);

  if (candidates.length === 0) return null;

  const maxCvScore = Math.max(...candidates.map((c) => Number(c.score || 0)));
  const combinedScores = candidates
    .map((c) => c.combinedScore)
    .filter((v): v is number => typeof v === 'number');
  const maxCombinedScore = combinedScores.length > 0 ? Math.max(...combinedScores) : null;
  const maxExp = Math.max(...candidates.map((c) => Number(c.relevant_experience || 0)));

  // Build unified list of criteria rows
  const criteriaRows: Array<{
    id: string;
    label: string;
    isMustHave: boolean;
  }> = [];
  const seenIds = new Set<string>();

  for (const m of structuredProfile?.mustHave || []) {
    seenIds.add(m.id);
    criteriaRows.push({ id: m.id, label: m.label, isMustHave: true });
  }
  for (const n of structuredProfile?.niceToHave || []) {
    seenIds.add(n.id);
    criteriaRows.push({ id: n.id, label: n.label, isMustHave: false });
  }
  for (const c of candidates) {
    for (const item of c.criterion_evaluation?.criteria || []) {
      if (!seenIds.has(item.criterionId)) {
        seenIds.add(item.criterionId);
        const meta = resolveCriterionMeta(item.criterionId, structuredProfile);
        criteriaRows.push({
          id: item.criterionId,
          label: meta.label,
          isMustHave: meta.isMustHave,
        });
      }
    }
  }

  const renderMatchPill = (status?: MatchStatus) => {
    switch (status) {
      case 'VERIFIED_MATCH':
        return (
          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-extrabold bg-emerald-100 text-emerald-800 border border-emerald-200">
            Verificado
          </span>
        );
      case 'PARTIAL_MATCH':
        return (
          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-extrabold bg-amber-100 text-amber-800 border border-amber-200">
            Parcial
          </span>
        );
      case 'RELATED_MATCH':
        return (
          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-extrabold bg-sky-100 text-sky-800 border border-sky-200">
            Relacionado
          </span>
        );
      case 'CONTRADICTED':
        return (
          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-extrabold bg-rose-100 text-rose-800 border border-rose-200">
            Contradicho
          </span>
        );
      default:
        return (
          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold bg-slate-100 text-slate-500">
            No evidenciado
          </span>
        );
    }
  };

  const exportIdsQuery = candidates.map((c) => c.id).join(',');

  return (
    <div className="fixed inset-0 z-50 overflow-y-auto bg-slate-950/70 backdrop-blur-sm flex items-center justify-center p-3 sm:p-5 animate-fade-in">
      <div className="bg-white rounded-3xl max-w-6xl w-full max-h-[93vh] flex flex-col shadow-2xl overflow-hidden border border-slate-200 animate-slide-up">
        {/* Executive Dark Header */}
        <div className="px-6 py-4 border-b border-slate-800 bg-dark-mesh text-white flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-white/10 border border-white/15 flex items-center justify-center">
              <Scale className="w-5 h-5 text-indigo-300" />
            </div>
            <div>
              <h2 className="text-base sm:text-lg font-extrabold tracking-tight">
                Comparador Ejecutivo Cara a Cara ({candidates.length} Finalistas)
              </h2>
              <p className="text-xs text-slate-300">
                Vacante: <strong>{jobTitle}</strong> • Contraste simultáneo de evidencia, estabilidad
                y entrevista 360°
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setShowRadarBanner(!showRadarBanner)}
              className="px-3 py-2 bg-white/10 hover:bg-white/15 border border-white/15 text-slate-200 rounded-xl text-xs font-bold transition inline-flex items-center gap-1"
            >
              <span>{showRadarBanner ? 'Ocultar Radar' : 'Mostrar Radar'}</span>
              {showRadarBanner ? (
                <ChevronUp className="w-3.5 h-3.5" />
              ) : (
                <ChevronDown className="w-3.5 h-3.5" />
              )}
            </button>

            <a
              href={`/api/jobs/${jobId}/export/pdf?ids=${encodeURIComponent(exportIdsQuery)}`}
              className="px-3.5 py-2 bg-indigo-600 hover:bg-indigo-500 text-white rounded-xl text-xs font-bold transition inline-flex items-center gap-1.5 shadow-sm"
            >
              <FileText className="w-3.5 h-3.5" />
              <span>Exportar Dossier PDF</span>
            </a>

            <button
              onClick={onClose}
              className="text-slate-300 hover:text-white w-9 h-9 flex items-center justify-center rounded-xl hover:bg-white/10 transition"
              title="Cerrar comparador"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Scrollable Body */}
        <div className="p-5 overflow-auto flex-1 space-y-5">
          {/* Overlaid Multi-Candidate Radar Chart */}
          {showRadarBanner && (
            <div className="bg-slate-50/80 border border-slate-200/80 rounded-2xl p-4 flex flex-col md:flex-row items-center justify-center gap-6">
              <RadarChartSvg size={220} series={radarSeries} showLegend />
            </div>
          )}

          <table className="w-full border-collapse text-xs min-w-[700px] tabular-nums">
            <thead>
              <tr>
                <th className="w-48 p-3.5 text-left align-bottom bg-slate-50 border border-slate-200 text-[11px] uppercase tracking-wider text-slate-500 font-extrabold">
                  Dimensión Evaluada
                </th>
                {candidates.map((cand) => {
                  const p = cand.candidate_profile;
                  const isBestCv = Number(cand.score) === maxCvScore;
                  return (
                    <th
                      key={cand.id}
                      className={`p-4 text-left align-top border border-slate-200 ${
                        isBestCv ? 'bg-indigo-50/50' : 'bg-white'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="px-2 py-0.5 rounded-lg bg-slate-900 text-white text-[11px] font-black">
                            #{cand.rank || '-'}
                          </span>
                          {isBestCv && (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-100 text-amber-900 border border-amber-300 text-[10px] font-extrabold">
                              <Trophy className="w-3 h-3 text-amber-600" />
                              Líder CV
                            </span>
                          )}
                        </div>
                        {onRemoveFromComparison && candidates.length > 2 && (
                          <button
                            onClick={() => onRemoveFromComparison(cand.id)}
                            className="text-slate-400 hover:text-rose-600 p-1 rounded-md hover:bg-rose-50 transition"
                            title="Quitar de la comparativa"
                          >
                            <X className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>

                      <div className="mt-3 flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2.5 min-w-0">
                          <AvatarInitials name={p?.fullName} size="sm" />
                          <div className="min-w-0">
                            <div className="text-sm font-extrabold text-slate-900 leading-snug truncate">
                              {p?.fullName || 'Candidato'}
                            </div>
                            <div className="text-[11px] font-medium text-slate-500 truncate">
                              {p?.currentRole || 'Perfil Profesional'}
                            </div>
                          </div>
                        </div>

                        <ScoreRing score={cand.score} size="xs" />
                      </div>

                      <div className="mt-3 flex flex-wrap gap-1.5">
                        <button
                          onClick={() => onSelectCandidateDetail(cand)}
                          className="px-2.5 py-1 bg-slate-100 hover:bg-indigo-600 hover:text-white text-slate-700 rounded-lg text-[11px] font-bold transition inline-flex items-center gap-1"
                        >
                          <Eye className="w-3 h-3" />
                          <span>Ficha</span>
                        </button>
                        <a
                          href={`/api/jobs/${jobId}/candidates/${cand.id}/export/pdf`}
                          className="px-2.5 py-1 bg-rose-50 hover:bg-rose-600 hover:text-white text-rose-700 border border-rose-200 rounded-lg text-[11px] font-bold transition inline-flex items-center gap-1"
                        >
                          <FileText className="w-3 h-3" />
                          <span>One-Pager</span>
                        </a>
                      </div>
                    </th>
                  );
                })}
              </tr>
            </thead>

            <tbody className="divide-y divide-slate-200">
              {/* Score 360 (CV + Audio Interview) */}
              <tr>
                <td className="p-3.5 font-bold text-slate-800 bg-slate-50/70 border border-slate-200">
                  Score Integral 360°
                  <span className="block text-[10px] font-normal text-slate-400">
                    60% CV + 40% Audio STAR
                  </span>
                </td>
                {candidates.map((cand) => {
                  const audio = cand.linkedAudioInterview;
                  const comb = cand.combinedScore;
                  const isBest360 = comb !== null && comb === maxCombinedScore;
                  return (
                    <td key={cand.id} className="p-3.5 border border-slate-200">
                      {comb !== null && comb !== undefined ? (
                        <div>
                          <div className="flex items-center gap-2 flex-wrap">
                            <span
                              className={`text-lg font-black ${
                                isBest360 ? 'text-emerald-700' : 'text-indigo-900'
                              }`}
                            >
                              {comb}/100
                            </span>
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-indigo-50 text-indigo-800 border border-indigo-200">
                              <Mic className="w-3 h-3 text-indigo-600" />
                              Audio: {audio?.interview_score}/100
                            </span>
                          </div>
                          {audio?.recomendacion && (
                            <span className="block text-[11px] text-emerald-700 font-bold mt-1">
                              {audio.recomendacion}
                            </span>
                          )}
                        </div>
                      ) : (
                        <span className="text-slate-400 italic text-[11px]">
                          Sin entrevista de audio vinculada
                        </span>
                      )}
                    </td>
                  );
                })}
              </tr>

              {/* Cobertura Must-Have */}
              <tr>
                <td className="p-3.5 font-bold text-slate-800 bg-slate-50/70 border border-slate-200">
                  Cobertura Must-Have
                </td>
                {candidates.map((cand) => (
                  <td key={cand.id} className="p-3.5 border border-slate-200">
                    <span
                      className={`text-base font-black ${
                        cand.must_have_coverage >= 85
                          ? 'text-emerald-700'
                          : cand.must_have_coverage >= 60
                          ? 'text-amber-700'
                          : 'text-rose-700'
                      }`}
                    >
                      {cand.must_have_coverage}%
                    </span>
                    <div className="w-full h-1.5 bg-slate-100 rounded-full mt-1.5 overflow-hidden">
                      <div
                        className={`h-full rounded-full ${
                          cand.must_have_coverage >= 85
                            ? 'bg-emerald-500'
                            : cand.must_have_coverage >= 60
                            ? 'bg-amber-500'
                            : 'bg-rose-500'
                        }`}
                        style={{ width: `${Math.min(100, cand.must_have_coverage)}%` }}
                      />
                    </div>
                  </td>
                ))}
              </tr>

              {/* Experiencia Relevante vs Solicitada */}
              <tr>
                <td className="p-3.5 font-bold text-slate-800 bg-slate-50/70 border border-slate-200">
                  Experiencia Relevante
                  {minYearsReq > 0 && (
                    <span className="block text-[10px] font-normal text-slate-400">
                      Mínimo exigido: {minYearsReq} años
                    </span>
                  )}
                </td>
                {candidates.map((cand) => {
                  const years = Number(cand.relevant_experience || 0);
                  const meetsMin = years >= minYearsReq;
                  const isMostExp = years === maxExp && years > 0;
                  return (
                    <td key={cand.id} className="p-3.5 border border-slate-200">
                      <div className="flex items-center gap-2 flex-wrap">
                        <strong className="text-sm font-extrabold text-slate-900">
                          {years} años
                        </strong>
                        {minYearsReq > 0 && (
                          <span
                            className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                              meetsMin
                                ? 'bg-emerald-100 text-emerald-800'
                                : 'bg-amber-100 text-amber-800'
                            }`}
                          >
                            {meetsMin
                              ? 'Cumple mínimo'
                              : `Brecha ${(minYearsReq - years).toFixed(1)}a`}
                          </span>
                        )}
                        {isMostExp && (
                          <span className="text-[10px] font-extrabold text-indigo-600">
                            Mayor trayectoria
                          </span>
                        )}
                      </div>
                    </td>
                  );
                })}
              </tr>

              {/* Estabilidad Laboral */}
              <tr>
                <td className="p-3.5 font-bold text-slate-800 bg-slate-50/70 border border-slate-200">
                  Estabilidad Laboral
                </td>
                {candidates.map((cand) => {
                  const p = cand.candidate_profile;
                  const stab =
                    cand.stability_analysis ||
                    analyzeCareerStability(p?.experience || [], p?.totalExperienceYears);
                  return (
                    <td key={cand.id} className="p-3.5 border border-slate-200">
                      <span
                        className={`inline-block px-2.5 py-0.5 rounded-full text-[10px] font-bold ${
                          stab.level === 'Alta Estabilidad'
                            ? 'bg-emerald-100 text-emerald-800'
                            : stab.level === 'Saltos Frecuentes'
                            ? 'bg-rose-100 text-rose-800'
                            : 'bg-amber-100 text-amber-800'
                        }`}
                      >
                        {stab.level} ({stab.score}/100)
                      </span>
                      <div className="text-[11px] text-slate-500 mt-1">
                        Prom.: <strong>{stab.averageTenureYears}a</strong> • Saltos &lt;1a:{' '}
                        <strong>{stab.shortTenureCount}</strong>
                      </div>
                    </td>
                  );
                })}
              </tr>

              {/* Matriz de Requisitos Individuales */}
              {criteriaRows.length > 0 && (
                <tr>
                  <td
                    colSpan={candidates.length + 1}
                    className="px-3.5 py-2.5 bg-slate-100 text-[11px] font-extrabold uppercase tracking-wider text-slate-700 border border-slate-200"
                  >
                    Desglose Requisito por Requisito (Must-Have & Deseables)
                  </td>
                </tr>
              )}

              {criteriaRows.map((row) => (
                <tr key={row.id}>
                  <td className="p-3 bg-slate-50/70 border border-slate-200">
                    <span className="font-bold text-slate-800 block">{row.label}</span>
                    <span
                      className={`text-[10px] font-bold ${
                        row.isMustHave ? 'text-rose-600' : 'text-indigo-600'
                      }`}
                    >
                      {row.isMustHave ? 'Obligatorio' : 'Deseable'}
                    </span>
                  </td>
                  {candidates.map((cand) => {
                    const matched = (cand.criterion_evaluation?.criteria || []).find(
                      (c) => c.criterionId === row.id
                    );
                    return (
                      <td key={cand.id} className="p-3 border border-slate-200 align-top">
                        {renderMatchPill(matched?.status)}
                        {matched?.notes && (
                          <p className="text-[11px] text-slate-500 mt-1.5 line-clamp-2 leading-snug">
                            {matched.notes}
                          </p>
                        )}
                      </td>
                    );
                  })}
                </tr>
              ))}

              {/* Fortalezas */}
              <tr>
                <td className="p-3.5 font-extrabold text-emerald-900 bg-emerald-50/50 border border-slate-200 align-top">
                  <span className="inline-flex items-center gap-1.5">
                    <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                    Fortalezas Clave
                  </span>
                </td>
                {candidates.map((cand) => (
                  <td
                    key={cand.id}
                    className="p-3.5 border border-slate-200 align-top bg-emerald-50/15"
                  >
                    <ul className="space-y-1.5 text-slate-700">
                      {(cand.criterion_evaluation?.strengths || []).slice(0, 4).map((s, idx) => (
                        <li key={idx} className="flex items-start gap-1.5">
                          <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 mt-1.5 shrink-0" />
                          <span>{s}</span>
                        </li>
                      ))}
                      {(cand.criterion_evaluation?.strengths || []).length === 0 && (
                        <li className="text-slate-400 italic">Sin fortalezas registradas</li>
                      )}
                    </ul>
                  </td>
                ))}
              </tr>

              {/* Brechas */}
              <tr>
                <td className="p-3.5 font-extrabold text-rose-900 bg-rose-50/50 border border-slate-200 align-top">
                  <span className="inline-flex items-center gap-1.5">
                    <AlertTriangle className="w-3.5 h-3.5 text-rose-600" />
                    Brechas / Alertas
                  </span>
                </td>
                {candidates.map((cand) => {
                  const gaps = [
                    ...(cand.criterion_evaluation?.gaps || []),
                    ...(cand.criterion_evaluation?.notEvidenced || []),
                  ];
                  return (
                    <td
                      key={cand.id}
                      className="p-3.5 border border-slate-200 align-top bg-rose-50/15"
                    >
                      <ul className="space-y-1.5 text-slate-700">
                        {gaps.slice(0, 4).map((g, idx) => (
                          <li key={idx} className="flex items-start gap-1.5">
                            <span className="w-1.5 h-1.5 rounded-full bg-rose-500 mt-1.5 shrink-0" />
                            <span>{g}</span>
                          </li>
                        ))}
                        {gaps.length === 0 && (
                          <li className="text-emerald-700 font-semibold">Sin brechas críticas</li>
                        )}
                      </ul>
                    </td>
                  );
                })}
              </tr>
            </tbody>
          </table>
        </div>

        {/* Footer */}
        <div className="px-6 py-4 bg-slate-50 border-t border-slate-200 flex items-center justify-between text-xs">
          <span className="text-slate-500">
            Haz clic en <strong>Ficha</strong> sobre cualquier candidato para inspeccionar su Guía
            de Entrevista IA personalizada.
          </span>
          <button
            onClick={onClose}
            className="px-5 py-2 bg-slate-900 hover:bg-slate-800 text-white font-bold rounded-xl transition"
          >
            Cerrar Comparador
          </button>
        </div>
      </div>
    </div>
  );
}
