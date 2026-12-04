'use client';

import React, { useMemo, useState } from 'react';
import {
  CandidateAnalysisRecord,
  CandidateInterviewGuide,
  InterviewGuideQuestion,
  MatchStatus,
  StructuredJobProfile,
} from '@/lib/db/types';
import { analyzeCareerStability } from '@/lib/analysis/experience';
import { LinkedAudioSummary, UNLINKED_SENTINEL } from '@/lib/analysis/audioMatching';
import {
  buildDeterministicInterviewGuide,
  formatInterviewGuideAsText,
  resolveCriterionMeta,
} from '@/lib/analysis/interviewGuideClient';
import ScoreRing from '@/components/ui/ScoreRing';
import RadarChartSvg from '@/components/ui/RadarChartSvg';
import AvatarInitials from '@/components/ui/AvatarInitials';
import LinkedInProfileLink from '@/components/preselection/LinkedInProfileLink';
import {
  AlertTriangle,
  Briefcase,
  Check,
  CheckCircle2,
  ClipboardCheck,
  Copy,
  ExternalLink,
  FileText,
  History,
  LayoutDashboard,
  Link2,
  Loader2,
  Mail,
  MapPin,
  MessageSquareText,
  Mic,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Target,
  X,
} from 'lucide-react';

interface AvailableAudioOption {
  id: string;
  original_filename: string;
  candidate_name: string | null;
  status: string;
  interview_score: number | null;
  recomendacion: string | null;
  linkedCandidateId: string | null;
}

interface CandidateDetailModalProps {
  candidate: CandidateAnalysisRecord & {
    linkedAudioInterview?: LinkedAudioSummary | null;
    combinedScore?: number | null;
    preselection?: { profileUrl: string | null } | null;
    document?: {
      id: string;
      original_filename: string;
      normalized_filename: string | null;
      blob_path: string;
      status: string;
    } | null;
  };
  jobTitle: string;
  structuredProfile?: StructuredJobProfile | null;
  availableAudioInterviews?: AvailableAudioOption[];
  onClose: () => void;
  onCandidateUpdated?: () => void;
}

type DetailTab = 'overview' | 'evidence' | 'guide' | 'stability';

export default function CandidateDetailModal({
  candidate,
  jobTitle,
  structuredProfile,
  availableAudioInterviews = [],
  onClose,
  onCandidateUpdated,
}: CandidateDetailModalProps) {
  const [activeTab, setActiveTab] = useState<DetailTab>('overview');
  const [reanalyzing, setReanalyzing] = useState(false);
  const [reanalyzeMsg, setReanalyzeMsg] = useState('');
  const [generatingGuide, setGeneratingGuide] = useState(false);
  const [customGuide, setCustomGuide] = useState<CandidateInterviewGuide | null>(
    candidate.interview_guide || candidate.criterion_evaluation?.interviewGuide || null
  );
  const [guideCopied, setGuideCopied] = useState(false);
  const [linkingAudio, setLinkingAudio] = useState(false);

  const profile = candidate.candidate_profile;
  const evalResult = candidate.criterion_evaluation;
  const stability =
    candidate.stability_analysis ||
    analyzeCareerStability(profile.experience || [], profile.totalExperienceYears);

  const activeGuide = useMemo(() => {
    if (customGuide && customGuide.questions?.length > 0) return customGuide;
    return buildDeterministicInterviewGuide(candidate, structuredProfile, jobTitle);
  }, [customGuide, candidate, structuredProfile, jobTitle]);

  const linkedAudio = candidate.linkedAudioInterview || null;
  const combinedScore = candidate.combinedScore ?? linkedAudio?.combinedScore ?? null;

  // Compute 5-axis radar values (0-100)
  const radarValues = useMemo((): [number, number, number, number, number] => {
    const mustHaveVal = Math.max(0, Math.min(100, Number(candidate.must_have_coverage || 0)));

    const minYears = structuredProfile?.experienceRequirements?.minYears || 0;
    const relYears = Number(candidate.relevant_experience || 0);
    const expVal =
      minYears > 0
        ? relYears >= minYears
          ? Math.min(100, 82 + (relYears - minYears) * 5)
          : Math.round((relYears / minYears) * 80)
        : Math.min(100, relYears * 18);

    const stabVal = Math.max(0, Math.min(100, Number(stability.score || 70)));

    const niceCriteria = (evalResult.criteria || []).filter(
      (c) => !resolveCriterionMeta(c.criterionId, structuredProfile).isMustHave
    );
    let niceVal = Number(candidate.score || 0);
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
        Number(combinedScore ?? linkedAudio?.interview_score ?? candidate.score ?? 0)
      )
    );

    return [mustHaveVal, expVal, stabVal, niceVal, fit360Val];
  }, [candidate, structuredProfile, stability.score, evalResult.criteria, combinedScore, linkedAudio]);

  const getStatusBadge = (status: MatchStatus) => {
    switch (status) {
      case 'VERIFIED_MATCH':
        return (
          <span className="px-2.5 py-0.5 rounded-full text-[10px] font-extrabold bg-emerald-100 text-emerald-800 border border-emerald-200">
            VERIFICADO
          </span>
        );
      case 'PARTIAL_MATCH':
        return (
          <span className="px-2.5 py-0.5 rounded-full text-[10px] font-extrabold bg-amber-100 text-amber-800 border border-amber-200">
            PARCIAL
          </span>
        );
      case 'RELATED_MATCH':
        return (
          <span className="px-2.5 py-0.5 rounded-full text-[10px] font-extrabold bg-sky-100 text-sky-800 border border-sky-200">
            RELACIONADO
          </span>
        );
      case 'NOT_EVIDENCED':
        return (
          <span className="px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-slate-100 text-slate-600 border border-slate-200">
            NO EVIDENCIADO
          </span>
        );
      case 'CONTRADICTED':
        return (
          <span className="px-2.5 py-0.5 rounded-full text-[10px] font-extrabold bg-rose-100 text-rose-800 border border-rose-200">
            CONTRADICHO
          </span>
        );
      default:
        return null;
    }
  };

  const getQuestionCategoryPill = (cat: InterviewGuideQuestion['category']) => {
    switch (cat) {
      case 'brecha_critica':
        return (
          <span className="px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-rose-100 text-rose-800 border border-rose-200">
            Brecha Crítica
          </span>
        );
      case 'validacion_parcial':
        return (
          <span className="px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-amber-100 text-amber-800 border border-amber-200">
            Validación Parcial
          </span>
        );
      case 'estabilidad_trayectoria':
        return (
          <span className="px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-violet-100 text-violet-800 border border-violet-200">
            Estabilidad / Motivación
          </span>
        );
      default:
        return (
          <span className="px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-indigo-100 text-indigo-800 border border-indigo-200">
            Competencia STAR
          </span>
        );
    }
  };

  const handleGenerateAIGuide = async () => {
    setGeneratingGuide(true);
    try {
      const res = await fetch(
        `/api/jobs/${candidate.job_id}/candidates/${candidate.id}/interview-guide`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ preferAI: true }),
        }
      );
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Error generando guía');
      if (data.guide) {
        setCustomGuide(data.guide);
      }
    } catch (err) {
      console.error('Error generating AI interview guide:', err);
    } finally {
      setGeneratingGuide(false);
    }
  };

  const handleCopyGuide = () => {
    const text = formatInterviewGuideAsText(
      profile.fullName || 'Candidato',
      jobTitle,
      activeGuide
    );
    navigator.clipboard.writeText(text);
    setGuideCopied(true);
    setTimeout(() => setGuideCopied(false), 2500);
  };

  const handleLinkAudioChange = async (selectedAudioId: string) => {
    setLinkingAudio(true);
    try {
      if (selectedAudioId === '__unlink__' && linkedAudio) {
        await fetch(`/api/jobs/${candidate.job_id}/audio/${linkedAudio.id}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ candidate_analysis_id: UNLINKED_SENTINEL }),
        });
        onCandidateUpdated?.();
        return;
      }

      if (selectedAudioId && selectedAudioId !== '__none__') {
        await fetch(`/api/jobs/${candidate.job_id}/audio/${selectedAudioId}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ candidate_analysis_id: candidate.id }),
        });
        onCandidateUpdated?.();
      }
    } catch (err) {
      console.error('Error linking audio interview:', err);
    } finally {
      setLinkingAudio(false);
    }
  };

  const handleReanalyze = async () => {
    if (!candidate.document?.id) return;
    if (!confirm(`¿Reanalizar con Gemini a ${profile.fullName || 'este candidato'}?`)) return;

    setReanalyzing(true);
    setReanalyzeMsg('');
    try {
      const res = await fetch(
        `/api/jobs/${candidate.job_id}/reanalyze/${candidate.document.id}`,
        {
          method: 'POST',
        }
      );
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Error al reanalizar');
      setReanalyzeMsg('Candidato reanalizado con éxito.');
      if (onCandidateUpdated) onCandidateUpdated();
    } catch (err: unknown) {
      setReanalyzeMsg(`Error: ${(err as Error).message}`);
    } finally {
      setReanalyzing(false);
    }
  };

  const pdfOnePagerUrl = `/api/jobs/${candidate.job_id}/candidates/${candidate.id}/export/pdf`;

  return (
    <div className="fixed inset-0 z-50 overflow-y-auto bg-slate-950/65 backdrop-blur-sm flex items-center justify-center p-3 sm:p-5 animate-fade-in">
      <div className="bg-white rounded-3xl max-w-5xl w-full max-h-[93vh] flex flex-col shadow-2xl border border-slate-200 overflow-hidden animate-slide-up">
        {/* Executive Candidate Header */}
        <div className="px-6 py-5 border-b border-slate-200 bg-gradient-to-r from-slate-50 via-white to-indigo-50/40 flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div className="flex items-start gap-4 min-w-0">
            <div className="relative shrink-0">
              <AvatarInitials
                name={profile.fullName}
                size="lg"
                highlight={
                  candidate.rank === 1
                    ? 'gold'
                    : candidate.rank === 2
                    ? 'silver'
                    : candidate.rank === 3
                    ? 'bronze'
                    : 'default'
                }
              />
              <span className="absolute -top-2 -left-2 px-2 py-0.5 rounded-full text-[11px] font-black bg-slate-900 text-white shadow-sm tabular-nums">
                #{candidate.rank || '-'}
              </span>
            </div>

            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <h2 className="text-xl sm:text-2xl font-black text-slate-900 tracking-tight truncate">
                  {profile.fullName || 'Candidato sin nombre detectado'}
                </h2>
                {profile.estimatedSeniority && (
                  <span className="text-[11px] bg-indigo-50 text-indigo-700 border border-indigo-200 px-2.5 py-0.5 rounded-full font-bold">
                    {profile.estimatedSeniority}
                  </span>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-500 mt-1">
                {profile.currentRole && (
                  <span className="inline-flex items-center gap-1 font-semibold text-slate-700">
                    <Briefcase className="w-3.5 h-3.5 text-slate-400" />
                    {profile.currentRole}
                  </span>
                )}
                {profile.location && (
                  <span className="inline-flex items-center gap-1">
                    <MapPin className="w-3.5 h-3.5 text-slate-400" />
                    {profile.location}
                  </span>
                )}
                {profile.email && (
                  <span className="inline-flex items-center gap-1">
                    <Mail className="w-3.5 h-3.5 text-slate-400" />
                    {profile.email}
                  </span>
                )}
                <LinkedInProfileLink href={candidate.preselection?.profileUrl} />
              </div>
            </div>
          </div>

          {/* Right Gauges & Actions */}
          <div className="flex items-center gap-4 self-end md:self-center shrink-0">
            <div className="flex items-center gap-3 pr-3 border-r border-slate-200">
              <ScoreRing score={candidate.score} size="md" label="Score CV" />
              {combinedScore !== null && (
                <ScoreRing
                  score={combinedScore}
                  size="md"
                  variant="violet"
                  label="360° Global"
                />
              )}
            </div>

            <a
              href={pdfOnePagerUrl}
              className="px-3.5 py-2 bg-rose-600 hover:bg-rose-700 text-white rounded-xl text-xs font-bold shadow-sm transition inline-flex items-center gap-1.5"
              title="Descargar Informe Ejecutivo corporativo de 1 página en PDF"
            >
              <FileText className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">One-Pager PDF</span>
            </a>

            <button
              onClick={onClose}
              className="text-slate-400 hover:text-slate-700 w-9 h-9 flex items-center justify-center rounded-xl hover:bg-slate-200/70 transition"
              title="Cerrar ficha"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Sub-Navigation Tabs */}
        <div className="px-6 bg-slate-50/70 border-b border-slate-200 flex items-center gap-1 overflow-x-auto">
          {(
            [
              {
                id: 'overview',
                label: 'Resumen & Perfil 360°',
                icon: LayoutDashboard,
              },
              {
                id: 'evidence',
                label: `Matriz de Evidencias (${evalResult.criteria?.length || 0})`,
                icon: ClipboardCheck,
              },
              {
                id: 'guide',
                label: `Guía de Entrevista IA (${activeGuide.questions.length})`,
                icon: MessageSquareText,
              },
              {
                id: 'stability',
                label: `Trayectoria & Estabilidad (${stability.totalRoles})`,
                icon: History,
              },
            ] as Array<{ id: DetailTab; label: string; icon: React.ElementType }>
          ).map((tab) => {
            const Icon = tab.icon;
            const isActive = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                onClick={() => setActiveTab(tab.id)}
                className={`py-3 px-3.5 text-xs font-bold border-b-2 transition inline-flex items-center gap-2 whitespace-nowrap ${
                  isActive
                    ? 'border-indigo-600 text-indigo-600 bg-white/80'
                    : 'border-transparent text-slate-500 hover:text-slate-800'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>

        {/* Body Content */}
        <div className="p-6 overflow-y-auto flex-1 space-y-6 text-sm">
          {/* TAB 1: OVERVIEW & 360 RADAR */}
          {activeTab === 'overview' && (
            <div className="space-y-6 animate-fade-in">
              {/* Top Radar + KPI Grid */}
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-center bg-slate-50/70 border border-slate-200/80 rounded-2xl p-5">
                <div className="lg:col-span-5 flex flex-col items-center justify-center bg-white rounded-2xl border border-slate-200/80 p-4 shadow-soft">
                  <span className="text-[11px] font-extrabold uppercase tracking-wider text-slate-400 mb-1">
                     Mapa Multidimensional de Ajuste
                  </span>
                  <RadarChartSvg
                    size={225}
                    series={[
                      {
                        id: candidate.id,
                        label: profile.fullName || 'Candidato',
                        values: radarValues,
                      },
                    ]}
                  />
                </div>

                <div className="lg:col-span-7 space-y-4">
                  <div className="grid grid-cols-2 gap-3 tabular-nums">
                    <div className="bg-white border border-slate-200/90 p-4 rounded-2xl shadow-soft">
                      <span className="block text-[11px] font-bold uppercase tracking-wider text-slate-400">
                        Cobertura Must-Have
                      </span>
                      <strong className="text-2xl font-black text-emerald-700 mt-1 block">
                        {candidate.must_have_coverage}%
                      </strong>
                      <span className="text-[11px] text-slate-500">Requisitos excluyentes</span>
                    </div>

                    <div className="bg-white border border-slate-200/90 p-4 rounded-2xl shadow-soft">
                      <span className="block text-[11px] font-bold uppercase tracking-wider text-slate-400">
                        Experiencia Relevante
                      </span>
                      <strong className="text-2xl font-black text-indigo-700 mt-1 block">
                        {candidate.relevant_experience} años
                      </strong>
                      <span className="text-[11px] text-slate-500">
                        Total carrera: {profile.totalExperienceYears ?? candidate.relevant_experience} a.
                      </span>
                    </div>

                    <div className="bg-white border border-slate-200/90 p-4 rounded-2xl shadow-soft">
                      <span className="block text-[11px] font-bold uppercase tracking-wider text-slate-400">
                        Índice de Estabilidad
                      </span>
                      <strong
                        className={`text-2xl font-black mt-1 block ${
                          stability.level === 'Alta Estabilidad'
                            ? 'text-emerald-700'
                            : stability.level === 'Saltos Frecuentes'
                            ? 'text-rose-600'
                            : 'text-amber-700'
                        }`}
                      >
                        {stability.score}/100
                      </strong>
                      <span className="text-[11px] text-slate-500">{stability.level}</span>
                    </div>

                    <div className="bg-white border border-slate-200/90 p-4 rounded-2xl shadow-soft">
                      <span className="block text-[11px] font-bold uppercase tracking-wider text-slate-400">
                        Evaluación Audio STAR
                      </span>
                      <strong className="text-2xl font-black text-violet-700 mt-1 block">
                        {linkedAudio?.interview_score !== null &&
                        linkedAudio?.interview_score !== undefined
                          ? `${linkedAudio.interview_score}/100`
                          : 'Pendiente'}
                      </strong>
                      <span className="text-[11px] text-slate-500">
                        {combinedScore !== null
                          ? `Score 360°: ${combinedScore}/100`
                          : 'Sin audio vinculado'}
                      </span>
                    </div>
                  </div>

                  {candidate.reason_for_rank && (
                    <div className="bg-amber-50/80 border border-amber-200/90 p-4 rounded-2xl">
                      <h4 className="text-[11px] font-extrabold uppercase tracking-wider text-amber-900 mb-1 flex items-center gap-1.5">
                        <Target className="w-3.5 h-3.5 text-amber-600" />
                        <span>Síntesis Ejecutiva de Posicionamiento</span>
                      </h4>
                      <p className="text-xs text-amber-950 leading-relaxed font-medium">
                        {candidate.reason_for_rank}
                      </p>
                    </div>
                  )}
                </div>
              </div>

              {/* 360° CV <-> AUDIO INTERVIEW LINK SECTION */}
              <div className="bg-gradient-to-br from-indigo-50/70 via-white to-violet-50/50 border border-indigo-200/80 rounded-2xl p-5 space-y-3.5 shadow-soft">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <div className="w-8 h-8 rounded-xl bg-indigo-600 text-white flex items-center justify-center">
                      <Mic className="w-4 h-4" />
                    </div>
                    <div>
                      <h4 className="text-xs font-extrabold uppercase tracking-wider text-indigo-950">
                        Cruce Integral 360° · CV (60%) + Entrevista Audio STAR (40%)
                      </h4>
                      <p className="text-[11px] text-slate-500">
                        Vinculación bidireccional con evaluación conductual grabada
                      </p>
                    </div>
                  </div>

                  {availableAudioInterviews.length > 0 && (
                    <div className="inline-flex items-center gap-1.5">
                      <Link2 className="w-3.5 h-3.5 text-indigo-500" />
                      <select
                        disabled={linkingAudio}
                        value={linkedAudio?.id || '__none__'}
                        onChange={(e) => handleLinkAudioChange(e.target.value)}
                        className="text-xs bg-white border border-indigo-200 rounded-xl px-3 py-1.5 text-slate-700 font-semibold focus:outline-none focus:ring-2 focus:ring-indigo-500/25"
                      >
                        <option value="__none__">— Vincular entrevista de audio —</option>
                        {linkedAudio && (
                          <option value="__unlink__">Desvincular grabación actual</option>
                        )}
                        {availableAudioInterviews.map((aud) => (
                          <option key={aud.id} value={aud.id}>
                            {aud.candidate_name || aud.original_filename}{' '}
                            {aud.interview_score !== null
                              ? `(${aud.interview_score}/100)`
                              : `(${aud.status})`}
                          </option>
                        ))}
                      </select>
                    </div>
                  )}
                </div>

                {linkedAudio ? (
                  <div className="space-y-3">
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs tabular-nums">
                      <div className="bg-white border border-indigo-100 rounded-xl p-3">
                        <span className="text-[10px] text-slate-400 uppercase font-bold block">
                          Ponderación Curricular (60%)
                        </span>
                        <strong className="text-lg font-black text-slate-900">
                          {candidate.score} / 100
                        </strong>
                      </div>
                      <div className="bg-white border border-indigo-100 rounded-xl p-3">
                        <span className="text-[10px] text-slate-400 uppercase font-bold block">
                          Desempeño Entrevista STAR (40%)
                        </span>
                        <strong className="text-lg font-black text-indigo-700">
                          {linkedAudio.interview_score ?? 'En cola'} / 100
                        </strong>
                      </div>
                      <div className="bg-indigo-600 text-white rounded-xl p-3 shadow-sm">
                        <span className="text-[10px] text-indigo-200 uppercase font-bold block">
                          Score Consolidado 360°
                        </span>
                        <strong className="text-lg font-black">
                          {combinedScore !== null ? `${combinedScore} / 100` : 'Pendiente'}
                        </strong>
                      </div>
                    </div>

                    {linkedAudio.recomendacion && (
                      <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-bold bg-emerald-100 text-emerald-900 border border-emerald-200">
                        <CheckCircle2 className="w-3.5 h-3.5 text-emerald-700" />
                        <span>Dictamen Entrevista: {linkedAudio.recomendacion}</span>
                      </div>
                    )}

                    {linkedAudio.resumen_ejecutivo && (
                      <p className="text-xs text-slate-700 bg-white p-3.5 rounded-xl border border-indigo-100 leading-relaxed">
                        {linkedAudio.resumen_ejecutivo}
                      </p>
                    )}
                  </div>
                ) : (
                  <p className="text-xs text-slate-500 bg-white/80 p-3 rounded-xl border border-indigo-100/80">
                    Este candidato aún no posee una grabación de entrevista asociada. Al subir su
                    audio en la pestaña <strong>Entrevistas Audio & Pauta STAR</strong>, el sistema
                    vinculará su nombre automáticamente y calculará su Score 360°.
                  </p>
                )}
              </div>

              {/* Strengths and Gaps */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="bg-emerald-50/40 border border-emerald-200/80 p-5 rounded-2xl">
                  <h4 className="text-xs font-extrabold uppercase tracking-wider text-emerald-900 mb-3 flex items-center gap-1.5">
                    <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                    <span>Fortalezas Verificadas</span>
                  </h4>
                  <ul className="space-y-2 text-xs text-slate-700">
                    {evalResult.strengths && evalResult.strengths.length > 0 ? (
                      evalResult.strengths.map((s, i) => (
                        <li key={i} className="flex items-start gap-2">
                          <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 mt-1.5 shrink-0" />
                          <span className="leading-relaxed">{s}</span>
                        </li>
                      ))
                    ) : (
                      <li className="text-slate-400 italic">Sin fortalezas específicas listadas</li>
                    )}
                  </ul>
                </div>

                <div className="bg-amber-50/40 border border-amber-200/80 p-5 rounded-2xl">
                  <h4 className="text-xs font-extrabold uppercase tracking-wider text-amber-900 mb-3 flex items-center gap-1.5">
                    <AlertTriangle className="w-4 h-4 text-amber-600" />
                    <span>Brechas o Puntos a Indagar</span>
                  </h4>
                  <ul className="space-y-2 text-xs text-slate-700">
                    {evalResult.gaps && evalResult.gaps.length > 0 ? (
                      evalResult.gaps.map((g, i) => (
                        <li key={i} className="flex items-start gap-2">
                          <span className="w-1.5 h-1.5 rounded-full bg-rose-500 mt-1.5 shrink-0" />
                          <span className="leading-relaxed">{g}</span>
                        </li>
                      ))
                    ) : evalResult.notEvidenced && evalResult.notEvidenced.length > 0 ? (
                      evalResult.notEvidenced.map((n, i) => (
                        <li key={i} className="flex items-start gap-2">
                          <span className="w-1.5 h-1.5 rounded-full bg-amber-500 mt-1.5 shrink-0" />
                          <span className="leading-relaxed">{n}</span>
                        </li>
                      ))
                    ) : (
                      <li className="text-emerald-700 font-semibold">
                        No se detectaron brechas críticas frente al perfil
                      </li>
                    )}
                  </ul>
                </div>
              </div>

              {/* Extracted Technical Skills */}
              <div className="bg-white border border-slate-200/90 rounded-2xl p-5 space-y-3">
                <h3 className="text-xs font-extrabold uppercase text-slate-500 tracking-wider">
                  Stack & Competencias Detectadas en el CV
                </h3>
                <div className="flex flex-wrap gap-1.5">
                  {profile.technicalSkills && profile.technicalSkills.length > 0 ? (
                    profile.technicalSkills.map((skill, i) => (
                      <span
                        key={i}
                        className="px-3 py-1 bg-slate-100 text-slate-800 text-xs font-semibold rounded-lg border border-slate-200/80"
                      >
                        {skill}
                      </span>
                    ))
                  ) : (
                    <span className="text-xs text-slate-400">Sin herramientas registradas</span>
                  )}
                </div>
              </div>
            </div>
          )}

          {/* TAB 2: EVIDENCE MATRIX */}
          {activeTab === 'evidence' && (
            <div className="space-y-3 animate-fade-in">
              <div className="flex items-center justify-between">
                <div>
                  <h3 className="text-sm font-extrabold text-slate-900">
                    Auditoría Requisito por Requisito
                  </h3>
                  <p className="text-xs text-slate-500">
                    Citas literales extraídas del documento original para sustentar cada calificación.
                  </p>
                </div>
              </div>

              <div className="space-y-3">
                {evalResult.criteria && evalResult.criteria.length > 0 ? (
                  evalResult.criteria.map((item, idx) => {
                    const meta = resolveCriterionMeta(item.criterionId, structuredProfile);
                    return (
                      <div
                        key={idx}
                        className="p-4 bg-slate-50/80 border border-slate-200/90 rounded-2xl space-y-2.5"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex items-center gap-2">
                            <span className="font-extrabold text-xs sm:text-sm text-slate-900">
                              {meta.label}
                            </span>
                            <span
                              className={`text-[10px] font-bold px-2 py-0.5 rounded-full border ${
                                meta.isMustHave
                                  ? 'bg-rose-50 text-rose-700 border-rose-200'
                                  : 'bg-indigo-50 text-indigo-700 border-indigo-200'
                              }`}
                            >
                              {meta.isMustHave ? 'Must-Have' : 'Deseable'}
                            </span>
                          </div>
                          {getStatusBadge(item.status)}
                        </div>

                        {item.evidence && item.evidence.length > 0 && (
                          <div className="text-xs bg-white p-3 rounded-xl border border-slate-200/90 font-mono text-slate-700 leading-relaxed">
                            <span className="text-[10px] font-sans font-extrabold uppercase tracking-wider text-indigo-600 block mb-1">
                              Cita Documental:
                            </span>
                            &ldquo;{item.evidence.join(' • ')}&rdquo;
                          </div>
                        )}

                        {item.notes && (
                          <p className="text-xs text-slate-500 leading-relaxed">{item.notes}</p>
                        )}
                      </div>
                    );
                  })
                ) : (
                  <p className="text-xs text-slate-400 py-8 text-center">
                    Sin criterios individuales evaluados.
                  </p>
                )}
              </div>
            </div>
          )}

          {/* TAB 3: AI INTERVIEW GUIDE */}
          {activeTab === 'guide' && (
            <div className="space-y-4 animate-fade-in">
              <div className="bg-indigo-50/60 border border-indigo-200/80 rounded-2xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div>
                  <span className="inline-flex items-center gap-1.5 text-[11px] font-extrabold uppercase tracking-wider text-indigo-700 mb-1">
                    <Sparkles className="w-3.5 h-3.5" />
                    <span>
                      Pauta Personalizada ({activeGuide.mode === 'ai' ? 'Generada con IA' : 'Base Determinista'})
                    </span>
                  </span>
                  <h4 className="text-base font-extrabold text-slate-900">
                    Guía de Preguntas STAR según Brechas del Candidato
                  </h4>
                  <p className="text-xs text-slate-600 mt-0.5">{activeGuide.introSummary}</p>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={handleCopyGuide}
                    className="px-3.5 py-2 bg-white hover:bg-slate-100 text-slate-700 border border-slate-200 rounded-xl text-xs font-bold transition inline-flex items-center gap-1.5 shadow-sm"
                  >
                    {guideCopied ? (
                      <>
                        <Check className="w-3.5 h-3.5 text-emerald-600" />
                        <span>¡Copiada!</span>
                      </>
                    ) : (
                      <>
                        <Copy className="w-3.5 h-3.5" />
                        <span>Copiar Guía</span>
                      </>
                    )}
                  </button>

                  <button
                    type="button"
                    disabled={generatingGuide}
                    onClick={handleGenerateAIGuide}
                    className="px-4 py-2 bg-indigo-600 hover:bg-indigo-700 disabled:bg-indigo-300 text-white rounded-xl text-xs font-bold transition inline-flex items-center gap-1.5 shadow-sm"
                  >
                    {generatingGuide ? (
                      <>
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        <span>Generando...</span>
                      </>
                    ) : (
                      <>
                        <Sparkles className="w-3.5 h-3.5" />
                        <span>
                          {activeGuide.mode === 'ai' ? 'Regenerar con IA' : 'Profundizar con IA'}
                        </span>
                      </>
                    )}
                  </button>
                </div>
              </div>

              <div className="space-y-3">
                {activeGuide.questions.map((q, idx) => (
                  <div
                    key={q.id || idx}
                    className="p-4 bg-white border border-slate-200/90 rounded-2xl shadow-soft space-y-2.5"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span className="w-6 h-6 rounded-lg bg-slate-900 text-white text-xs font-black flex items-center justify-center tabular-nums">
                          {idx + 1}
                        </span>
                        <span className="text-xs font-extrabold text-slate-900">
                          Foco: {q.targetGap}
                        </span>
                      </div>
                      {getQuestionCategoryPill(q.category)}
                    </div>

                    <p className="text-xs sm:text-sm text-slate-900 font-semibold leading-relaxed bg-slate-50 p-3.5 rounded-xl border border-slate-200/70">
                      &ldquo;{q.question}&rdquo;
                    </p>

                    <div className="flex items-start gap-2 text-xs text-slate-600 pl-1">
                      <ShieldCheck className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                      <span>
                        <strong className="text-slate-800">Criterio de validación STAR:</strong>{' '}
                        {q.whatToLookFor}
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* TAB 4: STABILITY & CAREER TIMELINE */}
          {activeTab === 'stability' && (
            <div className="space-y-5 animate-fade-in">
              <div
                className={`p-4 rounded-2xl border text-xs leading-relaxed flex items-start justify-between gap-4 ${
                  stability.level === 'Alta Estabilidad'
                    ? 'bg-emerald-50/70 border-emerald-200 text-emerald-950'
                    : stability.level === 'Saltos Frecuentes'
                    ? 'bg-rose-50/70 border-rose-200 text-rose-950'
                    : 'bg-amber-50/70 border-amber-200 text-amber-950'
                }`}
              >
                <div>
                  <span className="text-[11px] font-extrabold uppercase tracking-wider block mb-1">
                    Diagnóstico de Permanencia Laboral
                  </span>
                  <p className="font-medium">{stability.summary}</p>
                </div>
                <span className="px-3 py-1 rounded-full bg-white/90 border border-current/20 font-black text-xs shrink-0 tabular-nums">
                  {stability.score}/100 pts
                </span>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-center text-xs tabular-nums">
                <div className="bg-slate-50 p-3.5 rounded-2xl border border-slate-200/80">
                  <span className="text-[10px] text-slate-400 block font-bold uppercase">
                    Prom. Permanencia
                  </span>
                  <strong className="text-lg text-slate-900 font-black mt-0.5 block">
                    {stability.averageTenureYears} años
                  </strong>
                </div>
                <div className="bg-slate-50 p-3.5 rounded-2xl border border-slate-200/80">
                  <span className="text-[10px] text-slate-400 block font-bold uppercase">
                    Rol más Extenso
                  </span>
                  <strong className="text-lg text-slate-900 font-black mt-0.5 block">
                    {stability.longestTenureYears} años
                  </strong>
                </div>
                <div className="bg-slate-50 p-3.5 rounded-2xl border border-slate-200/80">
                  <span className="text-[10px] text-slate-400 block font-bold uppercase">
                    Salidas &lt; 12 Meses
                  </span>
                  <strong
                    className={`text-lg font-black mt-0.5 block ${
                      stability.shortTenureCount > 0 ? 'text-rose-600' : 'text-emerald-700'
                    }`}
                  >
                    {stability.shortTenureCount} rol{stability.shortTenureCount !== 1 ? 'es' : ''}
                  </strong>
                </div>
                <div className="bg-slate-50 p-3.5 rounded-2xl border border-slate-200/80">
                  <span className="text-[10px] text-slate-400 block font-bold uppercase">
                    Posiciones Analizadas
                  </span>
                  <strong className="text-lg text-slate-900 font-black mt-0.5 block">
                    {stability.totalRoles}
                  </strong>
                </div>
              </div>

              {stability.tenureBreakdown && stability.tenureBreakdown.length > 0 && (
                <div className="overflow-x-auto rounded-2xl border border-slate-200 bg-white">
                  <table className="w-full text-left text-xs tabular-nums">
                    <thead className="bg-slate-50 text-slate-500 border-b border-slate-200 font-bold uppercase tracking-wider text-[10px]">
                      <tr>
                        <th className="py-3 px-4">Organización</th>
                        <th className="py-3 px-4">Cargo</th>
                        <th className="py-3 px-4">Período</th>
                        <th className="py-3 px-4">Duración</th>
                        <th className="py-3 px-4 text-right">Clasificación</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {stability.tenureBreakdown.map((item, idx) => (
                        <tr key={idx} className={item.isShortStint ? 'bg-rose-50/30' : ''}>
                          <td className="py-3 px-4 font-bold text-slate-900">{item.company}</td>
                          <td className="py-3 px-4 text-slate-700">{item.role}</td>
                          <td className="py-3 px-4 text-slate-500 font-mono text-[11px]">
                            {item.period}
                          </td>
                          <td className="py-3 px-4 font-bold text-slate-800">
                            {item.years >= 1 ? `${item.years} años` : `${item.months} meses`}
                          </td>
                          <td className="py-3 px-4 text-right">
                            {item.isShortStint ? (
                              <span className="px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-rose-100 text-rose-800">
                                Rotación &lt; 1 año
                              </span>
                            ) : item.isCurrent ? (
                              <span className="px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-indigo-100 text-indigo-800">
                                Rol Actual
                              </span>
                            ) : item.years >= 4 ? (
                              <span className="px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-emerald-100 text-emerald-800">
                                Consolidado
                              </span>
                            ) : (
                              <span className="px-2.5 py-0.5 rounded-full text-[10px] font-semibold bg-slate-100 text-slate-600">
                                Estable
                              </span>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Footer Actions */}
        <div className="px-6 py-4 bg-slate-50 border-t border-slate-200 flex flex-wrap items-center justify-between gap-3 text-xs">
          <div className="flex flex-wrap items-center gap-2">
            {candidate.document?.id && (
              <a
                href={`/api/upload/file?documentId=${candidate.document.id}`}
                target="_blank"
                rel="noreferrer"
                className="px-3.5 py-2 bg-white border border-slate-300 hover:bg-slate-100 text-slate-700 rounded-xl font-bold shadow-sm transition inline-flex items-center gap-1.5"
              >
                <ExternalLink className="w-3.5 h-3.5" />
                <span>Abrir CV Original</span>
              </a>
            )}

            <a
              href={pdfOnePagerUrl}
              className="px-3.5 py-2 bg-rose-600 hover:bg-rose-700 text-white rounded-xl font-bold shadow-sm transition inline-flex items-center gap-1.5"
            >
              <FileText className="w-3.5 h-3.5" />
              <span>Descargar Informe One-Pager PDF</span>
            </a>

            <button
              type="button"
              disabled={reanalyzing}
              onClick={handleReanalyze}
              className="px-3.5 py-2 bg-slate-200/80 hover:bg-slate-300 text-slate-800 rounded-xl font-semibold transition disabled:opacity-50 inline-flex items-center gap-1.5"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${reanalyzing ? 'animate-spin' : ''}`} />
              <span>{reanalyzing ? 'Reanalizando...' : 'Reanalizar con IA'}</span>
            </button>

            {reanalyzeMsg && (
              <span className="text-indigo-600 font-bold">{reanalyzeMsg}</span>
            )}
          </div>

          <button
            onClick={onClose}
            className="px-5 py-2 bg-slate-900 text-white rounded-xl font-bold hover:bg-slate-800 transition"
          >
            Cerrar Ficha
          </button>
        </div>
      </div>
    </div>
  );
}
