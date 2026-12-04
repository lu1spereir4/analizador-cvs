'use client';

import React, { useEffect, useMemo, useState, use } from 'react';
import Link from 'next/link';
import { JobRecord } from '@/lib/db/types';
import MultiUploadZone from '@/components/upload/MultiUploadZone';
import AnalysisProgressBar from '@/components/analysis/AnalysisProgressBar';
import Top12View from '@/components/ranking/Top12View';
import FullRankingTable from '@/components/ranking/FullRankingTable';
import CandidateDetailModal from '@/components/candidates/CandidateDetailModal';
import CandidateComparisonModal from '@/components/candidates/CandidateComparisonModal';
import RankingConfigModal from '@/components/ranking/RankingConfigModal';
import AudioInterviewsSection from '@/components/audio/AudioInterviewsSection';
import PreselectionSection from '@/components/preselection/PreselectionSection';
import {
  BarChart3,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  Download,
  FileSpreadsheet,
  FileText,
  Filter,
  FolderArchive,
  Layers,
  Loader2,
  Mic,
  Play,
  RefreshCw,
  Scale,
  SlidersHorizontal,
  Trophy,
  Users,
  X,
} from 'lucide-react';

interface PageProps {
  params: Promise<{ jobId: string }>;
}

type JobDetailTab = 'preselection' | 'cvs' | 'audio';

export default function JobDetailPage({ params }: PageProps) {
  const { jobId } = use(params);
  const tabKey = 'talentrank:job-tab:' + jobId;

  const [activeTab, setActiveTab] = useState<JobDetailTab | null>(null);
  const [job, setJob] = useState<JobRecord | null>(null);
  const [candidates, setCandidates] = useState<any[]>([]);
  const [top12, setTop12] = useState<any[]>([]);
  const [availableAudioInterviews, setAvailableAudioInterviews] = useState<any[]>([]);
  const [topCount, setTopCount] = useState<number>(10);
  const [showConfigModal, setShowConfigModal] = useState(false);
  const [loading, setLoading] = useState(true);
  const [startingAnalysis, setStartingAnalysis] = useState(false);
  const [selectedCandidate, setSelectedCandidate] = useState<any | null>(null);
  const [compareIds, setCompareIds] = useState<string[]>([]);
  const [showComparisonModal, setShowComparisonModal] = useState(false);
  const [error, setError] = useState('');
  const [rankingError, setRankingError] = useState('');
  const [showProfileDetails, setShowProfileDetails] = useState(false);
  const [statusRefreshKey, setStatusRefreshKey] = useState(0);

  const fetchJobData = async () => {
    try {
      const res = await fetch(`/api/jobs/${jobId}`);
      if (res.status === 401) {
        window.location.href = '/login';
        return;
      }
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Error al cargar proceso');
      setJob(data.job);
      setActiveTab((current) => {
        if (current) return current;
        try {
          const saved = window.sessionStorage.getItem(tabKey);
          if (saved === 'preselection' || saved === 'cvs' || saved === 'audio') return saved;
        } catch {
          // A blocked session store uses the normal initial tab.
        }
        return data.totalDocuments > 0 ? 'cvs' : 'preselection';
      });
      if (data.job?.scoring_config?.topCandidatesCount) {
        setTopCount(data.job.scoring_config.topCandidatesCount);
      }
    } catch (err: unknown) {
      setError((err as Error).message);
    }
  };

  const fetchRankingData = async (): Promise<any[]> => {
    try {
      const res = await fetch(`/api/jobs/${jobId}/ranking`);
      if (res.status === 401) {
        window.location.href = '/login';
        return [];
      }
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'No se pudo actualizar el ranking.');
      setRankingError('');
      const freshCandidates = data.candidates || [];
      setCandidates(freshCandidates);
      setTop12(data.topCandidates || data.top12 || []);
      setAvailableAudioInterviews(data.availableAudioInterviews || []);
      if (data.topCount) {
        setTopCount(data.topCount);
      }
      return freshCandidates;
    } catch (err) {
      console.error('Error fetching ranking:', err);
      setRankingError(err instanceof Error ? err.message : 'No se pudo actualizar el ranking.');
    } finally {
      setLoading(false);
    }
    return [];
  };

  const loadAll = async (): Promise<any[]> => {
    await fetchJobData();
    return fetchRankingData();
  };

  useEffect(() => {
    setActiveTab(null);
    loadAll();
  }, [jobId]);

  useEffect(() => {
    if (!activeTab || job?.id !== jobId) return;
    try {
      window.sessionStorage.setItem(tabKey, activeTab);
    } catch {
      // The current tab is still available while the page remains open.
    }
  }, [activeTab, job?.id, jobId, tabKey]);

  const handleToggleCompare = (candidateId: string) => {
    setCompareIds((prev) => {
      if (prev.includes(candidateId)) {
        return prev.filter((id) => id !== candidateId);
      }
      if (prev.length >= 4) {
        return [...prev.slice(1), candidateId];
      }
      return [...prev, candidateId];
    });
  };

  const handleCompareTop3 = () => {
    const topThreeIds = (top12.length >= 2 ? top12 : candidates)
      .slice(0, 3)
      .map((c) => c.id);
    if (topThreeIds.length >= 2) {
      setCompareIds(topThreeIds);
      setShowComparisonModal(true);
    }
  };

  const handleStartAnalysis = async () => {
    setStartingAnalysis(true);
    setError('');
    try {
      const res = await fetch(`/api/jobs/${jobId}/analyze`, { method: 'POST' });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Error al iniciar análisis');
      setStatusRefreshKey((k) => k + 1);
      await loadAll();
    } catch (err: unknown) {
      setError((err as Error).message);
    } finally {
      setStartingAnalysis(false);
    }
  };

  const handleRetryFailed = async () => {
    try {
      const res = await fetch(`/api/jobs/${jobId}/retry-failed`, { method: 'POST' });
      const data = await res.json();
      setStatusRefreshKey((k) => k + 1);
      alert(data.message || 'Reintentos encolados');
      await loadAll();
    } catch {
      alert('Error al reintentar fallidos');
    }
  };

  const analytics = useMemo(() => {
    if (candidates.length === 0) return null;
    const leader = candidates[0];
    const finalists = top12.length > 0 ? top12 : candidates.slice(0, topCount);
    const avgTopScore = Math.round(
      finalists.reduce((acc, c) => acc + Number(c.score || 0), 0) / finalists.length
    );
    const avgMustHave = Math.round(
      finalists.reduce((acc, c) => acc + Number(c.must_have_coverage || 0), 0) / finalists.length
    );

    const tierHigh = candidates.filter((c) => Number(c.score) >= 80).length;
    const tierMid = candidates.filter((c) => Number(c.score) >= 60 && Number(c.score) < 80).length;
    const tierLow = candidates.length - tierHigh - tierMid;

    const evaluated360 = candidates.filter(
      (c) => (c.combinedScore ?? c.linkedAudioInterview?.combinedScore) !== null &&
             (c.combinedScore ?? c.linkedAudioInterview?.combinedScore) !== undefined
    ).length;

    return {
      leader,
      avgTopScore,
      avgMustHave,
      tierHigh,
      tierMid,
      tierLow,
      evaluated360,
    };
  }, [candidates, top12, topCount]);

  if (loading && !job) {
    return (
      <div className="space-y-6 animate-pulse">
        <div className="h-32 bg-white border border-slate-200 rounded-2xl p-6" />
        <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
          {[1, 2, 3, 4].map((i) => (
            <div key={i} className="h-24 bg-white border border-slate-200 rounded-2xl" />
          ))}
        </div>
        <div className="h-64 bg-white border border-slate-200 rounded-2xl" />
      </div>
    );
  }

  if (error && !job) {
    return (
      <div className="p-4 bg-rose-50 text-rose-700 border border-rose-200 rounded-2xl text-sm font-medium">
        {error}
      </div>
    );
  }

  const profile = job?.structured_profile;
  const comparedCandidates = compareIds
    .map((id) => candidates.find((c) => c.id === id))
    .filter(Boolean);

  return (
    <div className="space-y-6 pb-20 animate-fade-in">
      {/* Executive Command Header */}
      <div className="bg-white border border-slate-200/90 rounded-2xl p-5 sm:p-6 shadow-soft space-y-5">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div>
            <div className="flex items-center gap-1.5 text-xs text-slate-500 mb-2 font-medium">
              <Link href="/jobs" className="hover:text-pink-600 transition">
                Procesos
              </Link>
              <ChevronRight className="w-3.5 h-3.5 text-slate-400" />
              <span className="text-slate-700 font-semibold truncate max-w-xs">
                {job?.title}
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-2.5">
              <h1 className="text-2xl sm:text-3xl font-black text-slate-900 tracking-tight">
                {job?.title}
              </h1>
              <span className="inline-flex items-center gap-1.5 text-xs font-bold px-2.5 py-1 rounded-full bg-pink-50 text-pink-700 border border-pink-200/80 tabular-nums">
                <Users className="w-3.5 h-3.5" />
                {candidates.length} evaluados
              </span>
              {availableAudioInterviews.length > 0 && (
                <span className="inline-flex items-center gap-1.5 text-xs font-bold px-2.5 py-1 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200/80 tabular-nums">
                  <Mic className="w-3.5 h-3.5" />
                  {availableAudioInterviews.length} audio(s) STAR
                </span>
              )}
            </div>
          </div>

          {/* Primary Process Controls */}
          <div className="flex flex-wrap items-center gap-2">
            {activeTab === 'cvs' && (
              <button
                onClick={() => setShowConfigModal(true)}
                className="px-3.5 py-2.5 bg-white border border-slate-300 hover:border-slate-400 hover:bg-slate-50 text-slate-700 rounded-xl text-xs font-bold shadow-sm transition inline-flex items-center gap-1.5"
                title="Ajustar tamaño del ranking y ponderaciones"
              >
                <SlidersHorizontal className="w-3.5 h-3.5 text-slate-500" />
                <span>Algoritmo · Top {topCount}</span>
              </button>
            )}

            {activeTab === 'cvs' && candidates.length >= 2 && (
              <button
                onClick={handleCompareTop3}
                className="px-3.5 py-2.5 bg-pink-50 border border-pink-200 hover:bg-pink-100 text-pink-700 rounded-xl text-xs font-bold transition inline-flex items-center gap-1.5"
                title="Comparar cara a cara los 3 mejores finalistas"
              >
                <Scale className="w-3.5 h-3.5" />
                <span>Comparar Top 3</span>
              </button>
            )}

            {activeTab === 'cvs' && <button
              onClick={handleStartAnalysis}
              disabled={startingAnalysis}
              className="px-4 py-2.5 bg-slate-900 hover:bg-pink-600 text-white rounded-xl text-xs font-bold shadow-sm hover:shadow-md transition-all disabled:opacity-50 inline-flex items-center gap-2"
            >
              {startingAnalysis ? (
                <>
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  <span>Iniciando...</span>
                </>
              ) : (
                <>
                  <Play className="w-3.5 h-3.5 fill-current" />
                  <span>Ejecutar / Continuar Análisis</span>
                </>
              )}
            </button>}
          </div>
        </div>

        {/* Export Suite Bar + Tab Switcher */}
        <div className="pt-4 border-t border-slate-100 flex flex-col md:flex-row md:items-center justify-between gap-4">
          {/* Segmented Pill Tabs */}
          <div className="inline-flex flex-wrap p-1 bg-slate-100/90 border border-slate-200/80 rounded-xl self-start">
            <button
              type="button"
              aria-pressed={activeTab === 'preselection'}
              onClick={() => setActiveTab('preselection')}
              className={`px-3.5 py-2 rounded-lg text-xs font-bold transition inline-flex items-center gap-2 ${
                activeTab === 'preselection'
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Filter className="w-3.5 h-3.5 text-pink-600" />
              <span>Preselección</span>
            </button>

            <button
              type="button"
              aria-pressed={activeTab === 'cvs'}
              onClick={() => {
                setActiveTab('cvs');
                fetchRankingData();
              }}
              className={`px-3.5 py-2 rounded-lg text-xs font-bold transition inline-flex items-center gap-2 ${
                activeTab === 'cvs'
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Users className="w-3.5 h-3.5 text-pink-600" />
              <span>CV y ranking 360°</span>
              <span className="px-1.5 py-0.5 rounded-md bg-slate-100 text-slate-700 text-[10px] tabular-nums">
                {candidates.length}
              </span>
            </button>

            <button
              type="button"
              aria-pressed={activeTab === 'audio'}
              onClick={() => setActiveTab('audio')}
              className={`px-3.5 py-2 rounded-lg text-xs font-bold transition inline-flex items-center gap-2 ${
                activeTab === 'audio'
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Mic className="w-3.5 h-3.5 text-emerald-600" />
              <span>Entrevistas de audio</span>
              <span className="px-1.5 py-0.5 rounded-md bg-slate-100 text-slate-700 text-[10px] tabular-nums">
                {availableAudioInterviews.length}
              </span>
            </button>
          </div>

          {/* Export Suite */}
          {activeTab === 'cvs' && candidates.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-[11px] font-bold uppercase tracking-wider text-slate-400 mr-1 hidden sm:inline">
                Exportar:
              </span>
              <a
                href={`/api/jobs/${jobId}/export/pdf?limit=${topCount}`}
                className="px-3 py-1.5 bg-rose-50 hover:bg-rose-600 text-rose-700 hover:text-white border border-rose-200 rounded-lg text-xs font-bold transition inline-flex items-center gap-1.5"
                title="Descargar Informe Ejecutivo PDF consolidado con One-Pagers"
              >
                <FileText className="w-3.5 h-3.5" />
                <span>Informe PDF (Top {topCount})</span>
              </a>
              <a
                href={`/api/jobs/${jobId}/export/excel?limit=${topCount}`}
                className="px-3 py-1.5 bg-emerald-50 hover:bg-emerald-600 text-emerald-700 hover:text-white border border-emerald-200 rounded-lg text-xs font-bold transition inline-flex items-center gap-1.5"
                title="Descargar matriz Excel detallada (.xlsx)"
              >
                <FileSpreadsheet className="w-3.5 h-3.5" />
                <span>Excel</span>
              </a>
              <a
                href={`/api/jobs/${jobId}/export/zip?limit=${topCount}`}
                className="px-3 py-1.5 bg-pink-50 hover:bg-pink-600 text-pink-700 hover:text-white border border-pink-200 rounded-lg text-xs font-bold transition inline-flex items-center gap-1.5"
                title="Descargar carpeta ZIP con los CVs renombrados del Top"
              >
                <FolderArchive className="w-3.5 h-3.5" />
                <span>Pack ZIP</span>
              </a>
              <a
                href={`/api/jobs/${jobId}/export/csv`}
                className="px-2.5 py-1.5 bg-white hover:bg-slate-100 text-slate-600 border border-slate-200 rounded-lg text-xs font-bold transition inline-flex items-center gap-1"
                title="Exportar tabla plana CSV"
              >
                <Download className="w-3.5 h-3.5" />
                <span>CSV</span>
              </a>
            </div>
          )}
        </div>
      </div>

      {error && (
        <div className="p-4 bg-rose-50 text-rose-700 border border-rose-200 rounded-2xl text-xs font-medium">
          {error}
        </div>
      )}

      {rankingError && (
        <div role="alert" className="rounded-2xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800">
          <p>{rankingError} Los resultados visibles pueden estar desactualizados.</p>
          <button type="button" onClick={() => void fetchRankingData()}
            className="mt-3 rounded-lg border border-rose-200 bg-white px-3 py-2 text-xs font-bold hover:bg-rose-100">
            Reintentar ranking
          </button>
        </div>
      )}

      {activeTab === 'preselection' && job ? (
        <PreselectionSection
          key={jobId}
          jobId={jobId}
          topCount={topCount}
          onOpenCvAnalysis={() => {
            setActiveTab('cvs');
            setStatusRefreshKey((current) => current + 1);
            fetchRankingData();
          }}
        />
      ) : activeTab === 'audio' ? (
        <AudioInterviewsSection
          jobId={jobId}
          jobTitle={job?.title}
          onAudioDataChanged={() => {
            fetchRankingData();
          }}
        />
      ) : activeTab === 'cvs' && (
        <>
          {/* Executive Analytics Strip */}
          {analytics && (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              <div
                onClick={() => setSelectedCandidate(analytics.leader)}
                className="bg-white border border-slate-200/90 hover:border-amber-300 rounded-2xl p-4 shadow-soft cursor-pointer transition group"
              >
                <div className="flex items-center justify-between text-xs font-semibold text-slate-500 mb-1">
                  <span>Candidato #1 del Ranking</span>
                  <Trophy className="w-4 h-4 text-amber-500" />
                </div>
                <div className="flex items-baseline gap-2">
                  <strong className="text-2xl font-black text-slate-900 tabular-nums">
                    {analytics.leader.score}
                  </strong>
                  <span className="text-xs text-slate-400 font-semibold">/ 100 pts</span>
                </div>
                <p className="text-xs font-bold text-pink-600 group-hover:underline truncate mt-1">
                  {analytics.leader.candidate_profile?.fullName || 'Ver perfil líder'}
                </p>
              </div>

              <div className="bg-white border border-slate-200/90 rounded-2xl p-4 shadow-soft">
                <div className="flex items-center justify-between text-xs font-semibold text-slate-500 mb-1">
                  <span>Promedio Top Finalistas</span>
                  <BarChart3 className="w-4 h-4 text-pink-500" />
                </div>
                <div className="flex items-baseline gap-2">
                  <strong className="text-2xl font-black text-pink-600 tabular-nums">
                    {analytics.avgTopScore}
                  </strong>
                  <span className="text-xs text-slate-400 font-semibold">pts promedio</span>
                </div>
                <p className="text-xs text-slate-500 mt-1">
                  Must-Have medio:{' '}
                  <strong className="text-emerald-700 tabular-nums">{analytics.avgMustHave}%</strong>
                </p>
              </div>

              <div className="bg-white border border-slate-200/90 rounded-2xl p-4 shadow-soft">
                <div className="flex items-center justify-between text-xs font-semibold text-slate-500 mb-2">
                  <span>Distribución del Pool</span>
                  <Layers className="w-4 h-4 text-slate-400" />
                </div>
                <div className="w-full h-2.5 rounded-full bg-slate-100 overflow-hidden flex">
                  {analytics.tierHigh > 0 && (
                    <div
                      className="bg-emerald-500 h-full"
                      style={{ width: `${(analytics.tierHigh / candidates.length) * 100}%` }}
                      title={`Sobresalientes (≥80): ${analytics.tierHigh}`}
                    />
                  )}
                  {analytics.tierMid > 0 && (
                    <div
                      className="bg-pink-500 h-full"
                      style={{ width: `${(analytics.tierMid / candidates.length) * 100}%` }}
                      title={`Sólidos (60–79): ${analytics.tierMid}`}
                    />
                  )}
                  {analytics.tierLow > 0 && (
                    <div
                      className="bg-amber-400 h-full"
                      style={{ width: `${(analytics.tierLow / candidates.length) * 100}%` }}
                      title={`En brecha (<60): ${analytics.tierLow}`}
                    />
                  )}
                </div>
                <div className="flex items-center justify-between text-[11px] text-slate-500 mt-2 tabular-nums">
                  <span className="text-emerald-700 font-bold">≥80: {analytics.tierHigh}</span>
                  <span className="text-pink-700 font-bold">60-79: {analytics.tierMid}</span>
                  <span className="text-amber-700 font-semibold">&lt;60: {analytics.tierLow}</span>
                </div>
              </div>

              <div
                onClick={() => setActiveTab('audio')}
                className="bg-white border border-slate-200/90 hover:border-pink-300 rounded-2xl p-4 shadow-soft cursor-pointer transition group"
              >
                <div className="flex items-center justify-between text-xs font-semibold text-slate-500 mb-1">
                  <span>Evaluación Integral 360°</span>
                  <Mic className="w-4 h-4 text-emerald-600" />
                </div>
                <div className="flex items-baseline gap-2">
                  <strong className="text-2xl font-black text-slate-900 tabular-nums">
                    {analytics.evaluated360}
                  </strong>
                  <span className="text-xs text-slate-400 font-semibold">con audio vinculado</span>
                </div>
                <p className="text-xs font-semibold text-pink-600 group-hover:underline mt-1">
                  Gestionar audios STAR →
                </p>
              </div>
            </div>
          )}

          {/* Structured Job Profile Accordion */}
          {profile && (
            <div className="bg-white border border-slate-200/90 rounded-2xl p-4 sm:p-5 shadow-soft text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2.5 flex-wrap">
                  <span className="w-2 h-2 rounded-full bg-pink-600" />
                  <strong className="text-slate-900 font-extrabold uppercase tracking-wider text-[11px]">
                    Matriz de Criterios Activa
                  </strong>
                  <div className="flex items-center gap-1.5">
                    <span className="px-2 py-0.5 rounded-full bg-rose-50 text-rose-700 border border-rose-200/80 font-bold">
                      {profile.mustHave.length} Must-Have
                    </span>
                    <span className="px-2 py-0.5 rounded-full bg-pink-50 text-pink-700 border border-pink-200/80 font-bold">
                      {profile.niceToHave.length} Deseables
                    </span>
                    <span className="px-2 py-0.5 rounded-full bg-slate-100 text-slate-700 font-semibold">
                      Mín. {profile.experienceRequirements.minYears} años exp.
                    </span>
                  </div>
                </div>
                <button
                  onClick={() => setShowProfileDetails(!showProfileDetails)}
                  className="inline-flex items-center gap-1 text-pink-600 hover:text-pink-800 font-bold"
                >
                  <span>{showProfileDetails ? 'Ocultar matriz' : 'Inspeccionar criterios'}</span>
                  {showProfileDetails ? (
                    <ChevronUp className="w-4 h-4" />
                  ) : (
                    <ChevronDown className="w-4 h-4" />
                  )}
                </button>
              </div>

              {showProfileDetails && (
                <div className="mt-4 pt-4 border-t border-slate-100 grid grid-cols-1 md:grid-cols-2 gap-4 animate-fade-in">
                  <div className="bg-rose-50/40 border border-rose-100 rounded-xl p-3.5">
                    <span className="font-extrabold text-rose-800 uppercase tracking-wider text-[11px] block mb-2">
                      Requisitos Obligatorios (Must-Have)
                    </span>
                    <ul className="space-y-1.5">
                      {profile.mustHave.map((m) => (
                        <li key={m.id} className="text-slate-700 leading-snug">
                          <strong className="text-slate-900">{m.label}:</strong>{' '}
                          <span className="text-slate-500">{m.description}</span>
                        </li>
                      ))}
                    </ul>
                  </div>

                  <div className="bg-pink-50/40 border border-pink-100 rounded-xl p-3.5">
                    <span className="font-extrabold text-pink-800 uppercase tracking-wider text-[11px] block mb-2">
                      Requisitos Deseables (Nice-To-Have)
                    </span>
                    <ul className="space-y-1.5">
                      {profile.niceToHave.map((n) => (
                        <li key={n.id} className="text-slate-700 leading-snug">
                          <strong className="text-slate-900">{n.label}:</strong>{' '}
                          <span className="text-slate-500">{n.description}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Live Analysis Progress Bar */}
          <AnalysisProgressBar
            jobId={jobId}
            refreshKey={statusRefreshKey}
            onAnalysisCompleted={() => {
              fetchRankingData();
            }}
          />

          {/* Mass File Upload Dropzone */}
          <MultiUploadZone
            jobId={jobId}
            onUploadFinished={() => {
              setStatusRefreshKey((k) => k + 1);
              loadAll();
            }}
          />

          {/* TOP Candidates Highlighted Cards */}
          {top12.length > 0 && (
            <Top12View
              candidates={top12}
              topCount={topCount}
              selectedCompareIds={compareIds}
              onToggleCompare={handleToggleCompare}
              onCompareTop3={handleCompareTop3}
              onSelectCandidate={(c) => setSelectedCandidate(c)}
              onOpenConfig={() => setShowConfigModal(true)}
            />
          )}

          {/* Full Ranking Table (All Candidates) */}
          {candidates.length > 0 && (
            <FullRankingTable
              jobId={jobId}
              candidates={candidates}
              topCount={topCount}
              selectedCompareIds={compareIds}
              onToggleCompare={handleToggleCompare}
              onSelectCandidate={(c) => setSelectedCandidate(c)}
            />
          )}

          {/* Retry Failed button */}
          <div className="flex justify-end">
            <button
              onClick={handleRetryFailed}
              className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-500 hover:text-pink-600 transition"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              <span>Reintentar documentos con fallo de procesamiento</span>
            </button>
          </div>
        </>
      )}

      {/* Sticky Floating Glassmorphic Comparison Dock */}
      {compareIds.length > 0 && activeTab === 'cvs' && (
        <div className="fixed bottom-5 left-1/2 -translate-x-1/2 z-40 bg-slate-950/95 backdrop-blur-md text-white px-5 py-3.5 rounded-2xl shadow-2xl border border-slate-800 flex flex-wrap items-center gap-4 max-w-4xl w-[94vw] justify-between animate-slide-up">
          <div className="flex items-center gap-2 flex-wrap text-xs">
            <span className="inline-flex items-center gap-1.5 font-extrabold text-pink-300 mr-1">
              <Scale className="w-4 h-4" />
              <span>Comparador ({comparedCandidates.length}/4):</span>
            </span>
            {comparedCandidates.map((cand) => (
              <span
                key={cand.id}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-slate-800/90 border border-slate-700 text-[11px] font-semibold"
              >
                <span className="text-pink-300 font-bold">#{cand.rank}</span>
                <span className="truncate max-w-[130px]">
                  {cand.candidate_profile?.fullName || 'Candidato'}
                </span>
                <button
                  onClick={() => handleToggleCompare(cand.id)}
                  className="text-slate-400 hover:text-rose-400 transition ml-0.5"
                >
                  <X className="w-3 h-3" />
                </button>
              </span>
            ))}
          </div>

          <div className="flex items-center gap-2">
            <button
              onClick={() => setCompareIds([])}
              className="px-3 py-1.5 bg-slate-800 hover:bg-slate-700 text-slate-300 rounded-xl text-xs font-semibold transition"
            >
              Limpiar
            </button>
            <button
              disabled={comparedCandidates.length < 2}
              onClick={() => setShowComparisonModal(true)}
              className="px-4 py-2 bg-pink-600 hover:bg-pink-500 disabled:bg-slate-800 disabled:text-slate-500 text-white rounded-xl text-xs font-extrabold transition shadow-sm"
            >
              {comparedCandidates.length < 2
                ? 'Selecciona al menos 2'
                : `Comparar Cara a Cara (${comparedCandidates.length})`}
            </button>
          </div>
        </div>
      )}

      {/* Candidate Detail Modal */}
      {selectedCandidate && (
        <CandidateDetailModal
          candidate={selectedCandidate}
          jobTitle={job?.title || 'Vacante'}
          structuredProfile={profile}
          availableAudioInterviews={availableAudioInterviews}
          onClose={() => setSelectedCandidate(null)}
          onCandidateUpdated={async () => {
            const refreshed = await loadAll();
            const updatedCand = refreshed.find((c) => c.id === selectedCandidate.id);
            setSelectedCandidate(updatedCand || null);
          }}
        />
      )}

      {/* Side-by-Side Candidate Comparison Modal */}
      {showComparisonModal && comparedCandidates.length >= 2 && (
        <CandidateComparisonModal
          jobId={jobId}
          jobTitle={job?.title || 'Vacante'}
          structuredProfile={profile}
          candidates={comparedCandidates}
          onClose={() => setShowComparisonModal(false)}
          onRemoveFromComparison={(id) => {
            const next = compareIds.filter((x) => x !== id);
            setCompareIds(next);
            if (next.length < 2) setShowComparisonModal(false);
          }}
          onSelectCandidateDetail={(cand) => {
            setShowComparisonModal(false);
            setSelectedCandidate(cand);
          }}
        />
      )}

      {/* Ranking Configuration Modal */}
      {showConfigModal && (
        <RankingConfigModal
          jobId={jobId}
          currentConfig={job?.scoring_config}
          currentTopCount={topCount}
          onClose={() => setShowConfigModal(false)}
          onSaved={async (newConfig) => {
            setTopCount(newConfig.topCandidatesCount || 10);
            await loadAll();
          }}
        />
      )}
    </div>
  );
}
