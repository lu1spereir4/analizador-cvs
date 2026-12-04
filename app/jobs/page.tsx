'use client';

import React, { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import {
  Activity,
  AlertTriangle,
  ArrowRight,
  Briefcase,
  Calendar,
  CheckCircle2,
  Clock,
  FileText,
  Plus,
  Search,
  Sparkles,
  Trash2,
  Users,
  X,
} from 'lucide-react';

interface JobItem {
  id: string;
  title: string;
  raw_description: string;
  created_at: string;
  totalDocuments: number;
  completedDocuments: number;
  failedDocuments: number;
  runStatus: string;
}

type StatusFilter = 'all' | 'completed' | 'processing' | 'draft';

export default function JobsPage() {
  const [jobs, setJobs] = useState<JobItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');

  const fetchJobs = async () => {
    setLoading(true);
    setError('');
    try {
      const res = await fetch('/api/jobs');
      if (res.status === 401) {
        window.location.href = '/login';
        return;
      }
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Error al cargar la lista de procesos');
      setJobs(data.jobs || []);
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : 'Error al cargar la lista de procesos');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchJobs();
  }, []);

  const handleDeleteJob = async (id: string, title: string) => {
    if (!confirm(`¿Eliminar proceso "${title}" y todos sus CVs asociados?`)) return;
    try {
      const res = await fetch(`/api/jobs/${id}`, { method: 'DELETE' });
      if (res.ok) {
        setJobs((prev) => prev.filter((j) => j.id !== id));
      } else {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || 'Error al eliminar proceso');
      }
    } catch (problem) {
      alert(problem instanceof Error ? problem.message : 'Error al eliminar proceso');
    }
  };

  const metrics = useMemo(() => {
    const totalJobs = jobs.length;
    const totalDocs = jobs.reduce((acc, j) => acc + (j.totalDocuments || 0), 0);
    const completedDocs = jobs.reduce((acc, j) => acc + (j.completedDocuments || 0), 0);
    const completedJobs = jobs.filter((j) => j.runStatus === 'completed').length;
    const completionRate = totalDocs > 0 ? Math.round((completedDocs / totalDocs) * 100) : 0;
    return { totalJobs, totalDocs, completedDocs, completedJobs, completionRate };
  }, [jobs]);

  const filteredJobs = useMemo(() => {
    return jobs.filter((j) => {
      const matchesText =
        !searchQuery.trim() ||
        j.title.toLowerCase().includes(searchQuery.toLowerCase()) ||
        j.raw_description.toLowerCase().includes(searchQuery.toLowerCase());

      if (!matchesText) return false;
      if (statusFilter === 'all') return true;
      if (statusFilter === 'completed') return j.runStatus === 'completed';
      if (statusFilter === 'processing') {
        return j.runStatus === 'processing' || j.runStatus === 'partial_failure';
      }
      return (
        !j.runStatus ||
        (j.runStatus !== 'completed' &&
          j.runStatus !== 'processing' &&
          j.runStatus !== 'partial_failure')
      );
    });
  }, [jobs, searchQuery, statusFilter]);

  const getStatusBadge = (status: string) => {
    switch (status) {
      case 'completed':
        return (
          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200/80">
            <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
            Completado
          </span>
        );
      case 'processing':
        return (
          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-bold bg-pink-50 text-pink-700 border border-pink-200/80">
            <span className="w-1.5 h-1.5 rounded-full bg-pink-500 animate-ping" />
            Procesando
          </span>
        );
      case 'partial_failure':
        return (
          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-bold bg-amber-50 text-amber-700 border border-amber-200/80">
            <AlertTriangle className="w-3 h-3" />
            Fallas parciales
          </span>
        );
      case 'failed':
        return (
          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-bold bg-rose-50 text-rose-700 border border-rose-200/80">
            <span className="w-1.5 h-1.5 rounded-full bg-rose-500" />
            Fallido
          </span>
        );
      default:
        return (
          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-semibold bg-slate-100 text-slate-600 border border-slate-200/80">
            <Clock className="w-3 h-3 text-slate-400" />
            En preparación
          </span>
        );
    }
  };

  return (
    <div className="space-y-8 animate-fade-in">
      {/* Executive Page Header */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <div className="inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-pink-600 mb-1">
            <Sparkles className="w-3.5 h-3.5" />
            <span>Panel de Control de Talento</span>
          </div>
          <h1 className="text-2xl sm:text-3xl font-black text-slate-900 tracking-tight">
            Procesos de Selección
          </h1>
          <p className="text-sm text-slate-500 mt-1 max-w-2xl">
            Administra tus búsquedas activas, evalúa lotes masivos de hasta 500 CVs y cruza
            entrevistas conductuales STAR en una sola vista.
          </p>
        </div>

        <Link
          href="/jobs/new"
          className="inline-flex items-center justify-center gap-2 px-5 py-2.5 bg-slate-900 hover:bg-pink-600 text-white rounded-xl text-sm font-bold shadow-sm hover:shadow-md transition-all shrink-0"
        >
          <Plus className="w-4 h-4" strokeWidth={2.5} />
          <span>Crear Nueva Vacante</span>
        </Link>
      </div>

      {/* Executive KPI Summary Strip */}
      {!loading && jobs.length > 0 && (
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          <div className="bg-white border border-slate-200/90 rounded-2xl p-4 sm:p-5 shadow-soft flex items-start justify-between">
            <div>
              <span className="text-xs font-semibold text-slate-500 block">
                Vacantes Registradas
              </span>
              <strong className="text-2xl sm:text-3xl font-black text-slate-900 tabular-nums mt-1 block">
                {metrics.totalJobs}
              </strong>
              <span className="text-[11px] text-slate-400 mt-0.5 block">
                {metrics.completedJobs} con ranking cerrado
              </span>
            </div>
            <div className="w-10 h-10 rounded-xl bg-pink-50 text-pink-600 border border-pink-100 flex items-center justify-center">
              <Briefcase className="w-5 h-5" />
            </div>
          </div>

          <div className="bg-white border border-slate-200/90 rounded-2xl p-4 sm:p-5 shadow-soft flex items-start justify-between">
            <div>
              <span className="text-xs font-semibold text-slate-500 block">
                CVs Cargados
              </span>
              <strong className="text-2xl sm:text-3xl font-black text-slate-900 tabular-nums mt-1 block">
                {metrics.totalDocs}
              </strong>
              <span className="text-[11px] text-slate-400 mt-0.5 block">
                Deduplicados vía SHA-256
              </span>
            </div>
            <div className="w-10 h-10 rounded-xl bg-sky-50 text-sky-600 border border-sky-100 flex items-center justify-center">
              <Users className="w-5 h-5" />
            </div>
          </div>

          <div className="bg-white border border-slate-200/90 rounded-2xl p-4 sm:p-5 shadow-soft flex items-start justify-between">
            <div>
              <span className="text-xs font-semibold text-slate-500 block">
                Perfiles Evaluados IA
              </span>
              <strong className="text-2xl sm:text-3xl font-black text-pink-600 tabular-nums mt-1 block">
                {metrics.completedDocs}
              </strong>
              <span className="text-[11px] text-emerald-600 font-semibold mt-0.5 block">
                {metrics.completionRate}% de avance global
              </span>
            </div>
            <div className="w-10 h-10 rounded-xl bg-emerald-50 text-emerald-600 border border-emerald-100 flex items-center justify-center">
              <CheckCircle2 className="w-5 h-5" />
            </div>
          </div>

          <div className="bg-white border border-slate-200/90 rounded-2xl p-4 sm:p-5 shadow-soft flex items-start justify-between">
            <div>
              <span className="text-xs font-semibold text-slate-500 block">
                Motor de Evaluación
              </span>
              <strong className="text-lg sm:text-xl font-black text-slate-900 mt-1.5 block">
                360° Activo
              </strong>
              <span className="text-[11px] text-slate-400 mt-1 block">
                CV + Audio STAR + PDF
              </span>
            </div>
            <div className="w-10 h-10 rounded-xl bg-fuchsia-50 text-fuchsia-600 border border-fuchsia-100 flex items-center justify-center">
              <Activity className="w-5 h-5" />
            </div>
          </div>
        </div>
      )}

      {/* Search & Status Filters */}
      {!loading && jobs.length > 0 && (
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 bg-white border border-slate-200/90 rounded-2xl p-3 shadow-soft">
          <div className="flex items-center gap-1.5 flex-wrap">
            {(
              [
                { id: 'all', label: `Todos (${jobs.length})` },
                {
                  id: 'completed',
                  label: `Completados (${jobs.filter((j) => j.runStatus === 'completed').length})`,
                },
                {
                  id: 'processing',
                  label: `En Curso (${
                    jobs.filter(
                      (j) => j.runStatus === 'processing' || j.runStatus === 'partial_failure'
                    ).length
                  })`,
                },
                {
                  id: 'draft',
                  label: `Preparación (${
                    jobs.filter(
                      (j) =>
                        !j.runStatus ||
                        (j.runStatus !== 'completed' &&
                          j.runStatus !== 'processing' &&
                          j.runStatus !== 'partial_failure')
                    ).length
                  })`,
                },
              ] as Array<{ id: StatusFilter; label: string }>
            ).map((tab) => (
              <button
                key={tab.id}
                onClick={() => setStatusFilter(tab.id)}
                className={`px-3 py-1.5 rounded-xl text-xs font-bold transition ${
                  statusFilter === tab.id
                    ? 'bg-slate-900 text-white shadow-sm'
                    : 'text-slate-600 hover:bg-slate-100'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <div className="relative w-full md:w-72">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Filtrar vacante por título o skill..."
              className="w-full pl-9 pr-8 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs text-slate-800 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-pink-500/20 focus:border-pink-500 focus:bg-white transition"
            />
            {searchQuery && (
              <button
                onClick={() => setSearchQuery('')}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        </div>
      )}

      {/* Main Content States */}
      {loading ? (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
          {[1, 2, 3].map((n) => (
            <div
              key={n}
              className="bg-white border border-slate-200/80 rounded-2xl p-6 shadow-soft space-y-4 animate-pulse"
            >
              <div className="flex justify-between items-center">
                <div className="h-5 bg-slate-200 rounded-md w-2/3" />
                <div className="h-5 bg-slate-100 rounded-full w-20" />
              </div>
              <div className="space-y-2">
                <div className="h-3 bg-slate-100 rounded w-full" />
                <div className="h-3 bg-slate-100 rounded w-4/5" />
              </div>
              <div className="h-14 bg-slate-50 rounded-xl" />
              <div className="h-4 bg-slate-100 rounded w-1/3 ml-auto" />
            </div>
          ))}
        </div>
      ) : error ? (
        <div role="alert" className="p-4 bg-rose-50 text-rose-700 border border-rose-200 rounded-2xl text-sm font-medium">
          <p>{error}</p>
          <button type="button" onClick={fetchJobs} className="mt-3 rounded-lg border border-rose-200 bg-white px-3 py-2 text-xs font-bold hover:bg-rose-100">
            Reintentar carga
          </button>
        </div>
      ) : jobs.length === 0 ? (
        <div className="bg-white border border-slate-200/90 rounded-3xl p-12 text-center max-w-xl mx-auto shadow-soft">
          <div className="w-14 h-14 bg-gradient-to-br from-pink-50 to-fuchsia-50 border border-pink-100 text-pink-600 rounded-2xl flex items-center justify-center mx-auto mb-5 shadow-sm">
            <Briefcase className="w-7 h-7" />
          </div>
          <h2 className="text-xl font-extrabold text-slate-900 mb-2">
            Comienza tu primer proceso de selección
          </h2>
          <p className="text-sm text-slate-500 mb-7 leading-relaxed">
            Define el perfil del cargo para que nuestra IA estructure la matriz de requisitos
            obligatorios y deseables antes de evaluar candidatos.
          </p>
          <Link
            href="/jobs/new"
            className="inline-flex items-center gap-2 px-5 py-2.5 bg-pink-600 text-white rounded-xl text-sm font-bold hover:bg-pink-700 shadow-sm transition"
          >
            <Plus className="w-4 h-4" strokeWidth={2.5} />
            <span>Crear primera vacante</span>
          </Link>
        </div>
      ) : filteredJobs.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-2xl p-10 text-center text-sm text-slate-500">
          No se encontraron procesos que coincidan con el filtro aplicado.
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
          {filteredJobs.map((job) => {
            const pct =
              job.totalDocuments > 0
                ? Math.min(100, Math.round((job.completedDocuments / job.totalDocuments) * 100))
                : 0;

            return (
              <div
                key={job.id}
                className="group bg-white border border-slate-200/90 hover:border-pink-300 rounded-2xl p-6 shadow-soft hover:shadow-elevated transition-all duration-200 flex flex-col justify-between"
              >
                <div>
                  <div className="flex items-start justify-between gap-3 mb-2.5">
                    <Link
                      href={`/jobs/${job.id}`}
                      className="text-base font-extrabold text-slate-900 group-hover:text-pink-600 transition line-clamp-1"
                    >
                      {job.title}
                    </Link>
                    <div className="shrink-0">{getStatusBadge(job.runStatus)}</div>
                  </div>

                  <p className="text-xs text-slate-500 line-clamp-2 leading-relaxed mb-5">
                    {job.raw_description}
                  </p>
                </div>

                <div className="space-y-4">
                  {/* Telemetry Box */}
                  <div className="bg-slate-50/90 p-3.5 rounded-xl border border-slate-200/70 space-y-2.5">
                    <div className="flex items-center justify-between text-xs">
                      <span className="inline-flex items-center gap-1.5 text-slate-600 font-medium">
                        <FileText className="w-3.5 h-3.5 text-slate-400" />
                        CVs: <strong className="text-slate-900 tabular-nums">{job.totalDocuments}</strong>
                      </span>
                      <span className="inline-flex items-center gap-1.5 text-slate-600 font-medium">
                        <Sparkles className="w-3.5 h-3.5 text-pink-500" />
                        Evaluados:{' '}
                        <strong className="text-pink-600 tabular-nums">
                          {job.completedDocuments}
                        </strong>
                      </span>
                    </div>

                    <div className="w-full h-1.5 bg-slate-200/80 rounded-full overflow-hidden">
                      <div
                        className={`h-full rounded-full transition-all duration-500 ${
                          pct === 100 ? 'bg-emerald-500' : 'bg-pink-600'
                        }`}
                        style={{ width: `${pct}%` }}
                      />
                    </div>

                    {job.failedDocuments > 0 && (
                      <div className="flex items-center gap-1 text-[11px] text-amber-700 font-semibold">
                        <AlertTriangle className="w-3 h-3" />
                        <span>{job.failedDocuments} documento(s) con error de lectura</span>
                      </div>
                    )}
                  </div>

                  {/* Card Footer */}
                  <div className="flex items-center justify-between pt-3 border-t border-slate-100 text-xs">
                    <span className="inline-flex items-center gap-1.5 text-slate-400 font-medium">
                      <Calendar className="w-3.5 h-3.5" />
                      {new Date(job.created_at).toLocaleDateString('es-ES', {
                        day: '2-digit',
                        month: 'short',
                        year: 'numeric',
                      })}
                    </span>

                    <div className="flex items-center gap-2">
                      <button
                        onClick={() => handleDeleteJob(job.id, job.title)}
                        className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 transition"
                        title="Eliminar proceso"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                      <Link
                        href={`/jobs/${job.id}`}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-pink-50 group-hover:bg-pink-600 text-pink-700 group-hover:text-white font-bold transition"
                      >
                        <span>Abrir proceso</span>
                        <ArrowRight className="w-3.5 h-3.5 group-hover:translate-x-0.5 transition-transform" />
                      </Link>
                    </div>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
