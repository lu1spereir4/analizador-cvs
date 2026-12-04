'use client';

import React from 'react';
import { CandidateAnalysisRecord } from '@/lib/db/types';
import { LinkedAudioSummary } from '@/lib/analysis/audioMatching';
import ScoreRing from '@/components/ui/ScoreRing';
import AvatarInitials from '@/components/ui/AvatarInitials';
import LinkedInProfileLink from '@/components/preselection/LinkedInProfileLink';
import {
  AlertTriangle,
  ArrowUpRight,
  Check,
  CheckCircle2,
  Mic,
  Scale,
  SlidersHorizontal,
  Trophy,
} from 'lucide-react';

interface Top12ViewProps {
  candidates: Array<
    CandidateAnalysisRecord & {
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
    }
  >;
  topCount?: number;
  selectedCompareIds?: string[];
  onToggleCompare?: (candidateId: string) => void;
  onCompareTop3?: () => void;
  onSelectCandidate: (candidate: any) => void;
  onOpenConfig?: () => void;
}

export default function Top12View({
  candidates,
  topCount,
  selectedCompareIds = [],
  onToggleCompare,
  onCompareTop3,
  onSelectCandidate,
  onOpenConfig,
}: Top12ViewProps) {
  if (candidates.length === 0) return null;

  const displayCount = topCount || candidates.length;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <div className="w-7 h-7 rounded-lg bg-amber-100 text-amber-700 flex items-center justify-center">
              <Trophy className="w-4 h-4" />
            </div>
            <h2 className="text-lg font-extrabold text-slate-900 tracking-tight">
              Top {displayCount} Candidatos Finalistas
            </h2>
          </div>
          <p className="text-xs text-slate-500 mt-0.5">
            Terna destacada con mayor respaldo documental frente a la matriz del cargo.
          </p>
        </div>

        <div className="flex items-center gap-2">
          {onCompareTop3 && candidates.length >= 2 && (
            <button
              onClick={onCompareTop3}
              className="px-3.5 py-2 bg-indigo-50 hover:bg-indigo-100 text-indigo-700 rounded-xl text-xs font-bold transition inline-flex items-center gap-1.5 border border-indigo-200/80"
            >
              <Scale className="w-3.5 h-3.5" />
              <span>Comparar Top {Math.min(3, candidates.length)}</span>
            </button>
          )}
          {onOpenConfig && (
            <button
              onClick={onOpenConfig}
              className="px-3.5 py-2 bg-white hover:bg-slate-50 text-slate-700 rounded-xl text-xs font-bold transition inline-flex items-center gap-1.5 border border-slate-200 shadow-sm"
            >
              <SlidersHorizontal className="w-3.5 h-3.5 text-slate-500" />
              <span>Ajustar Top ({displayCount})</span>
            </button>
          )}
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
        {candidates.map((candidate) => {
          const profile = candidate.candidate_profile;
          const evalResult = candidate.criterion_evaluation;
          const strengthsCount = evalResult.strengths?.length || 0;
          const gapsCount =
            (evalResult.gaps?.length || 0) + (evalResult.notEvidenced?.length || 0);
          const isSelectedForCompare = selectedCompareIds.includes(candidate.id);
          const combinedScore =
            candidate.combinedScore ?? candidate.linkedAudioInterview?.combinedScore ?? null;

          const avatarHighlight =
            candidate.rank === 1
              ? 'gold'
              : candidate.rank === 2
              ? 'silver'
              : candidate.rank === 3
              ? 'bronze'
              : 'default';

          const rankPillClass =
            candidate.rank === 1
              ? 'bg-amber-400 text-amber-950 border-amber-500/40'
              : candidate.rank === 2
              ? 'bg-slate-200 text-slate-800 border-slate-300'
              : candidate.rank === 3
              ? 'bg-amber-700/85 text-white border-amber-800/30'
              : 'bg-indigo-50 text-indigo-700 border-indigo-200';

          return (
            <div
              key={candidate.id}
              onClick={() => onSelectCandidate(candidate)}
              className={`bg-white border rounded-2xl p-5 shadow-soft hover:shadow-elevated transition-all duration-200 cursor-pointer flex flex-col justify-between group relative overflow-hidden ${
                isSelectedForCompare
                  ? 'border-indigo-500 ring-2 ring-indigo-100'
                  : candidate.rank === 1
                  ? 'border-amber-300/90 hover:border-amber-400'
                  : 'border-slate-200/90 hover:border-indigo-300'
              }`}
            >
              <div>
                {/* Header with Avatar, Rank & ScoreRing */}
                <div className="flex items-start justify-between gap-3 mb-3">
                  <div className="flex items-start gap-3 min-w-0">
                    <div className="relative shrink-0">
                      <AvatarInitials
                        name={profile.fullName}
                        size="md"
                        highlight={avatarHighlight}
                      />
                      <span
                        className={`absolute -top-1.5 -left-1.5 px-1.5 py-0.5 rounded-md text-[10px] font-black border shadow-sm tabular-nums ${rankPillClass}`}
                      >
                        #{candidate.rank}
                      </span>
                    </div>

                    <div className="min-w-0 pt-0.5">
                      <h3 className="text-sm font-extrabold text-slate-900 line-clamp-1 group-hover:text-indigo-600 transition">
                        {profile.fullName || 'Candidato'}
                      </h3>
                      <span className="text-xs text-slate-500 block line-clamp-1 mt-0.5">
                        {profile.currentRole || 'Perfil Profesional'}
                      </span>
                      <LinkedInProfileLink href={candidate.preselection?.profileUrl} className="mt-1" />
                    </div>
                  </div>

                  <ScoreRing score={candidate.score} size="sm" />
                </div>

                {/* 360° Combined Audio Banner */}
                {combinedScore !== null && (
                  <div className="mb-3 flex items-center justify-between px-3 py-1.5 rounded-xl bg-gradient-to-r from-indigo-50 to-violet-50 border border-indigo-200/70 text-[11px]">
                    <span className="inline-flex items-center gap-1.5 font-semibold text-indigo-900">
                      <Mic className="w-3.5 h-3.5 text-indigo-600" />
                      <span>Audio STAR: {candidate.linkedAudioInterview?.interview_score}/100</span>
                    </span>
                    <strong className="font-black text-indigo-700 tabular-nums">
                      360°: {combinedScore}
                    </strong>
                  </div>
                )}

                {/* Metrics Trio */}
                <div className="grid grid-cols-3 gap-2 my-3 p-2.5 bg-slate-50/90 rounded-xl border border-slate-200/60 text-xs tabular-nums">
                  <div>
                    <span className="text-[10px] text-slate-400 block uppercase font-bold">
                      Must-Have
                    </span>
                    <strong className="text-emerald-700 font-extrabold">
                      {candidate.must_have_coverage}%
                    </strong>
                    <div className="w-full h-1 bg-slate-200 rounded-full mt-1 overflow-hidden">
                      <div
                        className="h-full bg-emerald-500 rounded-full"
                        style={{ width: `${Math.min(100, candidate.must_have_coverage)}%` }}
                      />
                    </div>
                  </div>

                  <div>
                    <span className="text-[10px] text-slate-400 block uppercase font-bold">
                      Experiencia
                    </span>
                    <strong className="text-slate-900 font-extrabold">
                      {candidate.relevant_experience} años
                    </strong>
                    <span className="block text-[10px] text-slate-400 mt-0.5 truncate">
                      Relevante
                    </span>
                  </div>

                  <div>
                    <span className="text-[10px] text-slate-400 block uppercase font-bold">
                      Estabilidad
                    </span>
                    <strong
                      className={`font-extrabold block truncate ${
                        candidate.stability_level === 'Alta Estabilidad'
                          ? 'text-emerald-700'
                          : candidate.stability_level === 'Saltos Frecuentes'
                          ? 'text-rose-600'
                          : 'text-amber-700'
                      }`}
                    >
                      {candidate.stability_level === 'Alta Estabilidad'
                        ? 'Alta'
                        : candidate.stability_level === 'Saltos Frecuentes'
                        ? 'Saltos'
                        : 'Media'}
                    </strong>
                    <span className="block text-[10px] text-slate-400 mt-0.5">
                      {candidate.stability_score ?? '-'} pts
                    </span>
                  </div>
                </div>

                {candidate.reason_for_rank && (
                  <p className="text-xs text-slate-600 line-clamp-2 leading-relaxed mb-3">
                    {candidate.reason_for_rank}
                  </p>
                )}
              </div>

              {/* Footer */}
              <div className="flex items-center justify-between pt-3 border-t border-slate-100 text-[11px]">
                <div className="flex items-center gap-2.5">
                  <span className="inline-flex items-center gap-1 text-emerald-700 font-bold">
                    <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500" />
                    {strengthsCount} fort.
                  </span>
                  {gapsCount > 0 && (
                    <span className="inline-flex items-center gap-1 text-amber-700 font-semibold">
                      <AlertTriangle className="w-3.5 h-3.5 text-amber-500" />
                      {gapsCount} brechas
                    </span>
                  )}
                </div>

                <div className="flex items-center gap-2">
                  {onToggleCompare && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onToggleCompare(candidate.id);
                      }}
                      className={`px-2.5 py-1 rounded-lg font-bold transition inline-flex items-center gap-1 ${
                        isSelectedForCompare
                          ? 'bg-indigo-600 text-white shadow-sm'
                          : 'bg-slate-100 hover:bg-indigo-50 text-slate-600 hover:text-indigo-700'
                      }`}
                    >
                      {isSelectedForCompare ? (
                        <>
                          <Check className="w-3 h-3" />
                          <span>En comparador</span>
                        </>
                      ) : (
                        <>
                          <Scale className="w-3 h-3" />
                          <span>Comparar</span>
                        </>
                      )}
                    </button>
                  )}
                  <span className="inline-flex items-center gap-0.5 text-indigo-600 font-bold group-hover:translate-x-0.5 transition-transform">
                    <span>Ficha</span>
                    <ArrowUpRight className="w-3.5 h-3.5" />
                  </span>
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
