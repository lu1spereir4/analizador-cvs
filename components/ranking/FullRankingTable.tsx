'use client';

import React, { useMemo, useState } from 'react';
import { CandidateAnalysisRecord } from '@/lib/db/types';
import { LinkedAudioSummary } from '@/lib/analysis/audioMatching';
import AvatarInitials from '@/components/ui/AvatarInitials';
import LinkedInProfileLink from '@/components/preselection/LinkedInProfileLink';
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  Eye,
  FileText,
  Mic,
  Scale,
  Search,
  X,
} from 'lucide-react';

interface FullRankingTableProps {
  jobId?: string;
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
  onSelectCandidate: (candidate: any) => void;
}

type QuickFilter = 'all' | 'top' | 'audio360' | 'high_stability';
type SortField = 'rank' | 'score' | 'combined' | 'mustHave' | 'experience' | 'stability';

export default function FullRankingTable({
  jobId,
  candidates,
  topCount = 10,
  selectedCompareIds = [],
  onToggleCompare,
  onSelectCandidate,
}: FullRankingTableProps) {
  const [searchTerm, setSearchTerm] = useState('');
  const [quickFilter, setQuickFilter] = useState<QuickFilter>('all');
  const [sortField, setSortField] = useState<SortField>('rank');
  const [sortAsc, setSortAsc] = useState<boolean>(true);

  const handleSort = (field: SortField) => {
    if (sortField === field) {
      setSortAsc(!sortAsc);
    } else {
      setSortField(field);
      setSortAsc(field === 'rank');
    }
  };

  const counts = useMemo(() => {
    return {
      all: candidates.length,
      top: candidates.filter((c) => c.rank !== null && c.rank <= topCount).length,
      audio360: candidates.filter(
        (c) =>
          (c.combinedScore ?? c.linkedAudioInterview?.combinedScore) !== null &&
          (c.combinedScore ?? c.linkedAudioInterview?.combinedScore) !== undefined
      ).length,
      highStability: candidates.filter((c) => c.stability_level === 'Alta Estabilidad').length,
    };
  }, [candidates, topCount]);

  const filteredAndSorted = useMemo(() => {
    const term = searchTerm.toLowerCase().trim();

    const list = candidates.filter((c) => {
      if (quickFilter === 'top' && !(c.rank !== null && c.rank <= topCount)) return false;
      if (quickFilter === 'audio360') {
        const comb = c.combinedScore ?? c.linkedAudioInterview?.combinedScore;
        if (comb === null || comb === undefined) return false;
      }
      if (quickFilter === 'high_stability' && c.stability_level !== 'Alta Estabilidad') {
        return false;
      }

      if (!term) return true;
      const name = (c.candidate_profile?.fullName || '').toLowerCase();
      const role = (c.candidate_profile?.currentRole || '').toLowerCase();
      const skills = (c.candidate_profile?.technicalSkills || []).join(' ').toLowerCase();
      const filename = (c.document?.original_filename || '').toLowerCase();
      return (
        name.includes(term) ||
        role.includes(term) ||
        skills.includes(term) ||
        filename.includes(term)
      );
    });

    return [...list].sort((a, b) => {
      let va = 0;
      let vb = 0;
      switch (sortField) {
        case 'rank':
          va = a.rank ?? 9999;
          vb = b.rank ?? 9999;
          break;
        case 'score':
          va = Number(a.score || 0);
          vb = Number(b.score || 0);
          break;
        case 'combined':
          va = Number(a.combinedScore ?? a.linkedAudioInterview?.combinedScore ?? -1);
          vb = Number(b.combinedScore ?? b.linkedAudioInterview?.combinedScore ?? -1);
          break;
        case 'mustHave':
          va = Number(a.must_have_coverage || 0);
          vb = Number(b.must_have_coverage || 0);
          break;
        case 'experience':
          va = Number(a.relevant_experience || 0);
          vb = Number(b.relevant_experience || 0);
          break;
        case 'stability':
          va = Number(a.stability_score ?? 0);
          vb = Number(b.stability_score ?? 0);
          break;
      }
      return sortAsc ? va - vb : vb - va;
    });
  }, [candidates, searchTerm, quickFilter, sortField, sortAsc, topCount]);

  const renderSortIcon = (field: SortField) => {
    if (sortField !== field) {
      return <ArrowUpDown className="w-3 h-3 text-slate-300 group-hover:text-slate-500" />;
    }
    return sortAsc ? (
      <ArrowUp className="w-3 h-3 text-indigo-600" />
    ) : (
      <ArrowDown className="w-3 h-3 text-indigo-600" />
    );
  };

  return (
    <div className="bg-white border border-slate-200/90 rounded-2xl shadow-soft overflow-hidden">
      {/* Header & Controls */}
      <div className="p-5 sm:p-6 space-y-4 border-b border-slate-100">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div>
            <h2 className="text-base sm:text-lg font-extrabold text-slate-900">
              Matriz General de Candidatos ({candidates.length})
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Marca hasta 4 perfiles para contraste cara a cara, ordena por dimensión o exporta su
              One-Pager ejecutivo.
            </p>
          </div>

          <div className="relative w-full md:w-80">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              placeholder="Buscar por nombre, cargo, skill o archivo..."
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              className="w-full pl-9 pr-8 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs text-slate-800 placeholder:text-slate-400 focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500 focus:bg-white outline-none transition"
            />
            {searchTerm && (
              <button
                onClick={() => setSearchTerm('')}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        </div>

        {/* Quick Filter Pills */}
        <div className="flex flex-wrap items-center gap-1.5">
          {(
            [
              { id: 'all', label: `Todos (${counts.all})` },
              { id: 'top', label: `Top Finalistas (${counts.top})` },
              { id: 'audio360', label: `Con Audio 360° (${counts.audio360})` },
              { id: 'high_stability', label: `Alta Estabilidad (${counts.highStability})` },
            ] as Array<{ id: QuickFilter; label: string }>
          ).map((pill) => (
            <button
              key={pill.id}
              onClick={() => setQuickFilter(pill.id)}
              className={`px-3 py-1.5 rounded-xl text-xs font-bold transition ${
                quickFilter === pill.id
                  ? 'bg-slate-900 text-white shadow-sm'
                  : 'bg-slate-100/80 text-slate-600 hover:bg-slate-200/70'
              }`}
            >
              {pill.label}
            </button>
          ))}
        </div>
      </div>

      {/* Data Table */}
      <div className="overflow-x-auto">
        <table className="w-full text-left text-xs text-slate-700">
          <thead className="bg-slate-50/90 text-slate-500 uppercase tracking-wider text-[11px] font-bold border-b border-slate-200">
            <tr>
              {onToggleCompare && (
                <th className="py-3 px-3 w-10 text-center" title="Seleccionar para comparar">
                  <Scale className="w-3.5 h-3.5 mx-auto text-slate-400" />
                </th>
              )}
              <th
                onClick={() => handleSort('rank')}
                className="py-3 px-3 w-14 cursor-pointer select-none group"
              >
                <div className="inline-flex items-center gap-1">
                  <span>#</span>
                  {renderSortIcon('rank')}
                </div>
              </th>
              <th className="py-3 px-3">Candidato</th>
              <th
                onClick={() => handleSort('score')}
                className="py-3 px-3 cursor-pointer select-none group"
              >
                <div className="inline-flex items-center gap-1">
                  <span>Score CV</span>
                  {renderSortIcon('score')}
                </div>
              </th>
              <th
                onClick={() => handleSort('combined')}
                className="py-3 px-3 cursor-pointer select-none group"
              >
                <div className="inline-flex items-center gap-1">
                  <span>Score 360°</span>
                  {renderSortIcon('combined')}
                </div>
              </th>
              <th
                onClick={() => handleSort('mustHave')}
                className="py-3 px-3 cursor-pointer select-none group"
              >
                <div className="inline-flex items-center gap-1">
                  <span>Must-Have</span>
                  {renderSortIcon('mustHave')}
                </div>
              </th>
              <th
                onClick={() => handleSort('experience')}
                className="py-3 px-3 cursor-pointer select-none group"
              >
                <div className="inline-flex items-center gap-1">
                  <span>Experiencia</span>
                  {renderSortIcon('experience')}
                </div>
              </th>
              <th
                onClick={() => handleSort('stability')}
                className="py-3 px-3 cursor-pointer select-none group"
              >
                <div className="inline-flex items-center gap-1">
                  <span>Estabilidad</span>
                  {renderSortIcon('stability')}
                </div>
              </th>
              <th className="py-3 px-4 text-right">Acciones</th>
            </tr>
          </thead>

          <tbody className="divide-y divide-slate-100 font-medium tabular-nums">
            {filteredAndSorted.length === 0 ? (
              <tr>
                <td
                  colSpan={onToggleCompare ? 9 : 8}
                  className="py-12 text-center text-slate-400"
                >
                  No se encontraron candidatos para el criterio seleccionado.
                </td>
              </tr>
            ) : (
              filteredAndSorted.map((candidate) => {
                const profile = candidate.candidate_profile;
                const isTop = candidate.rank !== null && candidate.rank <= topCount;
                const isSelected = selectedCompareIds.includes(candidate.id);
                const combinedScore =
                  candidate.combinedScore ?? candidate.linkedAudioInterview?.combinedScore ?? null;
                const isManagerMisfit =
                  (candidate.score === 0 || candidate.rank === null || candidate.rank > topCount) &&
                  (candidate.criterion_evaluation?.gaps || []).some(
                    (g) =>
                      g.toLowerCase().includes('jefatura') || g.toLowerCase().includes('gerencia')
                  );

                return (
                  <tr
                    key={candidate.id}
                    onClick={() => onSelectCandidate(candidate)}
                    className={`cursor-pointer transition-colors ${
                      isSelected ? 'bg-indigo-50/75' : 'hover:bg-slate-50/90'
                    }`}
                  >
                    {onToggleCompare && (
                      <td
                        className="py-3 px-3 text-center"
                        onClick={(e) => {
                          e.stopPropagation();
                          onToggleCompare(candidate.id);
                        }}
                      >
                        <input
                          type="checkbox"
                          checked={isSelected}
                          onChange={() => {}}
                          className="w-4 h-4 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500 cursor-pointer"
                        />
                      </td>
                    )}

                    <td className="py-3 px-3">
                      <span
                        className={`inline-flex items-center justify-center w-7 h-7 rounded-lg text-[11px] font-black ${
                          candidate.rank === 1
                            ? 'bg-amber-400 text-amber-950'
                            : isTop
                            ? 'bg-indigo-100 text-indigo-800'
                            : 'bg-slate-100 text-slate-500'
                        }`}
                      >
                        {candidate.rank ?? '-'}
                      </span>
                    </td>

                    <td className="py-3 px-3">
                      <div className="flex items-center gap-2.5">
                        <AvatarInitials name={profile.fullName} size="xs" />
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <span className="font-bold text-slate-900 truncate max-w-[200px]">
                              {profile.fullName || 'Candidato'}
                            </span>
                            {isManagerMisfit && (
                              <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-bold bg-amber-50 text-amber-800 border border-amber-200">
                                <AlertTriangle className="w-2.5 h-2.5" />
                                Jefatura Descartada
                              </span>
                            )}
                          </div>
                          <span className="text-[11px] text-slate-400 block truncate max-w-[240px]">
                            {profile.currentRole ||
                              candidate.document?.normalized_filename ||
                              'Sin cargo especificado'}
                          </span>
                          <LinkedInProfileLink href={candidate.preselection?.profileUrl} className="mt-1" />
                        </div>
                      </div>
                    </td>

                    <td className="py-3 px-3">
                      <div className="flex items-baseline gap-1">
                        <strong className="text-sm font-black text-slate-900">
                          {candidate.score}
                        </strong>
                        <span className="text-[10px] text-slate-400">/100</span>
                      </div>
                    </td>

                    <td className="py-3 px-3">
                      {combinedScore !== null ? (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-indigo-50 border border-indigo-200/80 text-indigo-800 text-[11px] font-extrabold">
                          <Mic className="w-3 h-3 text-indigo-600" />
                          {combinedScore}
                        </span>
                      ) : (
                        <span className="text-[11px] text-slate-300">—</span>
                      )}
                    </td>

                    <td className="py-3 px-3">
                      <div className="w-24">
                        <span
                          className={`text-xs font-extrabold ${
                            candidate.must_have_coverage >= 85
                              ? 'text-emerald-700'
                              : candidate.must_have_coverage >= 65
                              ? 'text-amber-700'
                              : 'text-slate-600'
                          }`}
                        >
                          {candidate.must_have_coverage}%
                        </span>
                        <div className="w-full h-1.5 bg-slate-100 rounded-full mt-1 overflow-hidden">
                          <div
                            className={`h-full rounded-full ${
                              candidate.must_have_coverage >= 85
                                ? 'bg-emerald-500'
                                : candidate.must_have_coverage >= 65
                                ? 'bg-amber-500'
                                : 'bg-slate-400'
                            }`}
                            style={{
                              width: `${Math.min(100, candidate.must_have_coverage)}%`,
                            }}
                          />
                        </div>
                      </div>
                    </td>

                    <td className="py-3 px-3 font-semibold text-slate-700">
                      {candidate.relevant_experience} años
                    </td>

                    <td className="py-3 px-3">
                      <span
                        className={`inline-block px-2.5 py-0.5 rounded-full text-[10px] font-bold border ${
                          candidate.stability_level === 'Alta Estabilidad'
                            ? 'bg-emerald-50 text-emerald-700 border-emerald-200/80'
                            : candidate.stability_level === 'Saltos Frecuentes'
                            ? 'bg-rose-50 text-rose-700 border-rose-200/80'
                            : 'bg-amber-50 text-amber-700 border-amber-200/80'
                        }`}
                      >
                        {candidate.stability_level || 'Estabilidad Media'}
                      </span>
                    </td>

                    <td className="py-3 px-4 text-right">
                      <div className="inline-flex items-center gap-1.5">
                        <a
                          href={`/api/jobs/${jobId || candidate.job_id}/candidates/${candidate.id}/export/pdf`}
                          onClick={(e) => e.stopPropagation()}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 bg-rose-50 hover:bg-rose-600 text-rose-700 hover:text-white rounded-lg text-[11px] font-bold border border-rose-200/80 transition"
                          title="Descargar Informe Ejecutivo PDF (One-Pager)"
                        >
                          <FileText className="w-3 h-3" />
                          <span>PDF</span>
                        </a>
                        <button
                          onClick={(e) => {
                            e.stopPropagation();
                            onSelectCandidate(candidate);
                          }}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 bg-slate-100 hover:bg-indigo-600 text-slate-700 hover:text-white rounded-lg text-[11px] font-bold transition"
                        >
                          <Eye className="w-3 h-3" />
                          <span>Ficha</span>
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
