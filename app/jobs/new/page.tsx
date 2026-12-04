'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { StructuredJobProfile, CriterionDefinition } from '@/lib/db/types';
import {
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  Clock,
  Globe,
  Loader2,
  Plus,
  ShieldAlert,
  Sparkles,
  Wand2,
  X,
} from 'lucide-react';

const ROLE_TEMPLATES = [
  {
    label: 'Data Engineer Senior',
    title: 'Data Engineer Senior',
    description: `Buscamos Data Engineer Senior con mínimo 4 años de experiencia.
Python y SQL obligatorios.
Experiencia desarrollando pipelines ETL / ELT batch y streaming.
AWS obligatorio (S3, Glue, Redshift o Athena).
Spark / PySpark deseable.
Airflow deseable.
Inglés intermedio.`,
  },
  {
    label: 'Analista Financiero Sr.',
    title: 'Analista Financiero y Control de Gestión Senior',
    description: `Buscamos Analista Financiero Senior con mínimo 3 años de experiencia en control presupuestario, forecasting y reportería ejecutiva.
Excel avanzado y modelamiento financiero obligatorios.
SAP FI/CO o ERP corporativo obligatorio.
Power BI o Tableau deseable.
SQL para consulta de datos deseable.
Título en Ingeniería Comercial, Control de Gestión o Contador Auditor.`,
  },
  {
    label: 'Key Account Manager',
    title: 'Key Account Manager B2B Industrial',
    description: `Buscamos Key Account Manager con mínimo 4 años liderando ventas consultivas B2B y cuentas corporativas.
Gestión de cartera B2B y negociación ejecutiva obligatorios.
Manejo de CRM (Salesforce o HubSpot) obligatorio.
Cumplimiento demostrable de metas de margen y volumen obligatorio.
Experiencia en sector industrial, manufactura o construcción deseable.
Inglés intermedio deseable.`,
  },
];

export default function NewJobPage() {
  const router = useRouter();
  const [title, setTitle] = useState('');
  const [rawDescription, setRawDescription] = useState('');
  const [parsing, setParsing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [createdJobId, setCreatedJobId] = useState<string | null>(null);

  // Structured matrix state
  const [profile, setProfile] = useState<StructuredJobProfile | null>(null);

  // New criterion inputs
  const [newMustHave, setNewMustHave] = useState('');
  const [newNiceToHave, setNewNiceToHave] = useState('');

  const handleParseWithAI = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim() || !rawDescription.trim()) {
      setError('Por favor completa el título y la descripción del cargo.');
      return;
    }

    setParsing(true);
    setError('');

    try {
      let targetJobId = createdJobId;

      if (targetJobId) {
        // Update existing draft instead of creating duplicate orphan jobs
        const updateRes = await fetch(`/api/jobs/${targetJobId}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            title,
            raw_description: rawDescription,
          }),
        });
        if (!updateRes.ok) {
          throw new Error('Error al actualizar el borrador del proceso');
        }
      } else {
        // 1. Create job draft first
        const createRes = await fetch('/api/jobs', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            title,
            raw_description: rawDescription,
          }),
        });

        if (!createRes.ok) {
          throw new Error('Error al guardar el borrador del proceso');
        }

        const { job } = await createRes.json();
        targetJobId = job.id;
        setCreatedJobId(job.id);
      }

      // 2. Call AI parser
      const parseRes = await fetch(`/api/jobs/${targetJobId}/parse-profile`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ raw_description: rawDescription }),
      });

      const parseData = await parseRes.json();
      if (!parseRes.ok) {
        throw new Error(parseData.error || 'Error al estructurar perfil con Gemini');
      }

      setProfile(parseData.profile);
    } catch (err: unknown) {
      setError((err as Error).message);
    } finally {
      setParsing(false);
    }
  };

  const handleAddMustHave = () => {
    if (!newMustHave.trim() || !profile) return;
    const newCrit: CriterionDefinition = {
      id: `must_${Date.now()}`,
      label: newMustHave.trim(),
      description: `Demostrar experiencia o competencia en ${newMustHave.trim()}`,
      category: 'must_have',
    };
    setProfile({
      ...profile,
      mustHave: [...profile.mustHave, newCrit],
    });
    setNewMustHave('');
  };

  const handleRemoveMustHave = (id: string) => {
    if (!profile) return;
    setProfile({
      ...profile,
      mustHave: profile.mustHave.filter((c) => c.id !== id),
    });
  };

  const handleAddNiceToHave = () => {
    if (!newNiceToHave.trim() || !profile) return;
    const newCrit: CriterionDefinition = {
      id: `nice_${Date.now()}`,
      label: newNiceToHave.trim(),
      description: `Conocimiento o experiencia deseable en ${newNiceToHave.trim()}`,
      category: 'nice_to_have',
    };
    setProfile({
      ...profile,
      niceToHave: [...profile.niceToHave, newCrit],
    });
    setNewNiceToHave('');
  };

  const handleRemoveNiceToHave = (id: string) => {
    if (!profile) return;
    setProfile({
      ...profile,
      niceToHave: profile.niceToHave.filter((c) => c.id !== id),
    });
  };

  const handleSaveAndProceed = async () => {
    if (!createdJobId || !profile) return;
    setSaving(true);
    try {
      const res = await fetch(`/api/jobs/${createdJobId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          structured_profile: profile,
          title: profile.jobTitle || title,
        }),
      });

      if (!res.ok) throw new Error('Error al guardar requisitos finales');
      router.push(`/jobs/${createdJobId}`);
    } catch (err: unknown) {
      setError((err as Error).message);
      setSaving(false);
    }
  };

  return (
    <div className="max-w-4xl mx-auto space-y-8 animate-fade-in">
      {/* Header & Back link */}
      <div>
        <Link
          href="/jobs"
          className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-500 hover:text-pink-600 transition mb-3"
        >
          <ArrowLeft className="w-3.5 h-3.5" />
          <span>Volver a Procesos</span>
        </Link>

        <h1 className="text-2xl sm:text-3xl font-black text-slate-900 tracking-tight">
          Configurar Nueva Vacante
        </h1>
        <p className="text-sm text-slate-500 mt-1">
          Pega el descriptor del cargo. La IA extraerá una matriz auditable de criterios que podrás
          ajustar antes de subir los CVs.
        </p>
      </div>

      {/* Visual 2-Step Stepper */}
      <div className="grid grid-cols-2 gap-3 bg-white border border-slate-200/90 rounded-2xl p-3 shadow-soft">
        <div
          className={`flex items-center gap-3 p-3 rounded-xl transition ${
            !profile ? 'bg-pink-50/80 border border-pink-200/80' : 'bg-emerald-50/60'
          }`}
        >
          <div
            className={`w-8 h-8 rounded-lg flex items-center justify-center text-xs font-black shrink-0 ${
              !profile
                ? 'bg-pink-600 text-white shadow-sm'
                : 'bg-emerald-600 text-white'
            }`}
          >
            {profile ? <CheckCircle2 className="w-4 h-4" /> : '1'}
          </div>
          <div>
            <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500 block">
              Paso 1
            </span>
            <strong className="text-xs sm:text-sm font-bold text-slate-900">
              Descriptor del Cargo
            </strong>
          </div>
        </div>

        <div
          className={`flex items-center gap-3 p-3 rounded-xl transition ${
            profile
              ? 'bg-pink-50/80 border border-pink-200/80'
              : 'bg-slate-50 text-slate-400'
          }`}
        >
          <div
            className={`w-8 h-8 rounded-lg flex items-center justify-center text-xs font-black shrink-0 ${
              profile ? 'bg-pink-600 text-white shadow-sm' : 'bg-slate-200 text-slate-500'
            }`}
          >
            2
          </div>
          <div>
            <span className="text-[11px] font-bold uppercase tracking-wider text-slate-400 block">
              Paso 2
            </span>
            <strong
              className={`text-xs sm:text-sm font-bold ${
                profile ? 'text-slate-900' : 'text-slate-400'
              }`}
            >
              Matriz Estructurada IA
            </strong>
          </div>
        </div>
      </div>

      {error && (
        <div className="p-4 bg-rose-50 border border-rose-200 text-rose-700 text-sm font-medium rounded-2xl flex items-center gap-2">
          <ShieldAlert className="w-4 h-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {/* Step 1: Input job title & description */}
      <div className="bg-white border border-slate-200/90 rounded-2xl p-6 sm:p-8 shadow-soft">
        <form onSubmit={handleParseWithAI} className="space-y-6">
          {/* Quick Templates Bar */}
          <div>
            <div className="flex items-center justify-between mb-2">
              <span className="text-[11px] font-bold uppercase tracking-wider text-slate-400 flex items-center gap-1.5">
                <Wand2 className="w-3.5 h-3.5 text-pink-500" />
                Plantillas rápidas de demostración
              </span>
            </div>
            <div className="flex flex-wrap gap-2">
              {ROLE_TEMPLATES.map((tpl) => (
                <button
                  key={tpl.label}
                  type="button"
                  onClick={() => {
                    setTitle(tpl.title);
                    setRawDescription(tpl.description);
                  }}
                  className="px-3 py-1.5 rounded-xl bg-slate-50 hover:bg-pink-50 text-slate-700 hover:text-pink-700 border border-slate-200 hover:border-pink-200 text-xs font-semibold transition"
                >
                  {tpl.label}
                </button>
              ))}
            </div>
          </div>

          <div>
            <label htmlFor="job-title" className="block text-xs font-bold uppercase tracking-wider text-slate-700 mb-2">
              Título Oficial de la Vacante
            </label>
            <input
              id="job-title"
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Ej. Data Engineer Senior, Subgerente Comercial, Analista Financiero..."
              required
              className="w-full px-4 py-3 bg-slate-50 border border-slate-300 rounded-xl text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-pink-500/25 focus:border-pink-500 focus:bg-white transition"
            />
          </div>

          <div>
            <div className="flex items-center justify-between mb-2">
              <label htmlFor="job-description" className="block text-xs font-bold uppercase tracking-wider text-slate-700">
                Descripción del Cargo, Responsabilidades y Requisitos
              </label>
              <span className="text-[11px] text-slate-400 tabular-nums">
                {rawDescription.length} caracteres
              </span>
            </div>
            <textarea
              id="job-description"
              rows={7}
              value={rawDescription}
              onChange={(e) => setRawDescription(e.target.value)}
              placeholder="Pega aquí el aviso o perfil completo de la posición: años de experiencia, herramientas excluyentes, estudios, idiomas y deseables..."
              required
              className="w-full px-4 py-3 bg-slate-50 border border-slate-300 rounded-xl text-xs sm:text-sm leading-relaxed text-slate-800 focus:outline-none focus:ring-2 focus:ring-pink-500/25 focus:border-pink-500 focus:bg-white font-mono transition"
            />
          </div>

          <button
            type="submit"
            disabled={parsing}
            className="w-full py-3.5 bg-slate-900 hover:bg-pink-600 text-white rounded-xl text-sm font-bold shadow-sm hover:shadow-md transition-all disabled:opacity-50 flex items-center justify-center gap-2"
          >
            {parsing ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                <span>Estructurando matriz de criterios con Gemini AI...</span>
              </>
            ) : (
              <>
                <Sparkles className="w-4 h-4 text-pink-300" />
                <span>
                  {profile
                    ? 'Volver a generar matriz con IA'
                    : 'Estructurar Requisitos con Inteligencia Artificial'}
                </span>
              </>
            )}
          </button>
        </form>
      </div>

      {/* Step 2: Review and Edit AI Structured Criteria */}
      {profile && (
        <div className="bg-white border-2 border-pink-200/80 rounded-2xl p-6 sm:p-8 shadow-elevated space-y-7 animate-slide-up">
          <div className="border-b border-slate-100 pb-5 flex flex-wrap items-start justify-between gap-4">
            <div>
              <span className="inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-pink-700 bg-pink-50 border border-pink-200 px-3 py-1 rounded-full">
                <CheckCircle2 className="w-3.5 h-3.5" />
                Paso 2: Validación Humana de Matriz
              </span>
              <h2 className="text-xl font-extrabold text-slate-900 mt-3">
                Matriz de Evaluación: {profile.jobTitle}
              </h2>
              <p className="text-xs text-slate-500 mt-1">
                Personaliza los criterios excluyentes y deseables. Cada CV será auditado contra esta
                matriz exacta con citas textuales.
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            {/* Must Have Criteria */}
            <div className="bg-rose-50/30 border border-rose-200/70 rounded-2xl p-5 space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="text-xs font-extrabold text-rose-950 uppercase tracking-wider flex items-center gap-2">
                  <span className="w-2.5 h-2.5 rounded-full bg-rose-500" />
                  Obligatorios · Must-Have
                </h3>
                <span className="text-[11px] font-bold px-2 py-0.5 rounded-full bg-rose-100 text-rose-800">
                  Peso 40%
                </span>
              </div>
              <p className="text-xs text-slate-500">
                Competencias indispensables para ejercer el cargo con éxito.
              </p>

              <div className="space-y-2 pt-1">
                {profile.mustHave.map((item) => (
                  <div
                    key={item.id}
                    className="flex items-start justify-between gap-2 p-3 bg-white border border-slate-200/90 rounded-xl text-xs shadow-sm"
                  >
                    <div>
                      <span className="font-bold text-slate-900 block">{item.label}</span>
                      <span className="text-[11px] text-slate-500 leading-snug block mt-0.5">
                        {item.description}
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleRemoveMustHave(item.id)}
                      className="p-1 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 transition shrink-0"
                      title="Quitar requisito"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}

                <div className="flex gap-2 pt-2">
                  <input
                    type="text"
                    placeholder="Añadir requisito excluyente..."
                    value={newMustHave}
                    onChange={(e) => setNewMustHave(e.target.value)}
                    className="flex-1 px-3 py-2 bg-white border border-slate-300 rounded-xl text-xs focus:ring-2 focus:ring-pink-500/25 focus:border-pink-500 outline-none"
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        handleAddMustHave();
                      }
                    }}
                  />
                  <button
                    type="button"
                    onClick={handleAddMustHave}
                    className="px-3 py-2 bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold rounded-xl inline-flex items-center gap-1 transition"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Agregar</span>
                  </button>
                </div>
              </div>
            </div>

            {/* Nice to Have Criteria */}
            <div className="bg-pink-50/30 border border-pink-200/70 rounded-2xl p-5 space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="text-xs font-extrabold text-pink-950 uppercase tracking-wider flex items-center gap-2">
                  <span className="w-2.5 h-2.5 rounded-full bg-pink-500" />
                  Deseables · Nice-To-Have
                </h3>
                <span className="text-[11px] font-bold px-2 py-0.5 rounded-full bg-pink-100 text-pink-800">
                  Peso 15%
                </span>
              </div>
              <p className="text-xs text-slate-500">
                Diferenciadores técnicos o sectoriales que suman puntaje adicional.
              </p>

              <div className="space-y-2 pt-1">
                {profile.niceToHave.map((item) => (
                  <div
                    key={item.id}
                    className="flex items-start justify-between gap-2 p-3 bg-white border border-slate-200/90 rounded-xl text-xs shadow-sm"
                  >
                    <div>
                      <span className="font-bold text-slate-900 block">{item.label}</span>
                      <span className="text-[11px] text-slate-500 leading-snug block mt-0.5">
                        {item.description}
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleRemoveNiceToHave(item.id)}
                      className="p-1 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 transition shrink-0"
                      title="Quitar deseable"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}

                <div className="flex gap-2 pt-2">
                  <input
                    type="text"
                    placeholder="Añadir requisito deseable..."
                    value={newNiceToHave}
                    onChange={(e) => setNewNiceToHave(e.target.value)}
                    className="flex-1 px-3 py-2 bg-white border border-slate-300 rounded-xl text-xs focus:ring-2 focus:ring-pink-500/25 focus:border-pink-500 outline-none"
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        handleAddNiceToHave();
                      }
                    }}
                  />
                  <button
                    type="button"
                    onClick={handleAddNiceToHave}
                    className="px-3 py-2 bg-pink-600 hover:bg-pink-700 text-white text-xs font-bold rounded-xl inline-flex items-center gap-1 transition"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Agregar</span>
                  </button>
                </div>
              </div>
            </div>
          </div>

          {/* Experience & Language details */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="bg-slate-50 p-4 rounded-2xl border border-slate-200/90 flex items-start gap-3">
              <div className="w-9 h-9 rounded-xl bg-white border border-slate-200 text-pink-600 flex items-center justify-center shrink-0">
                <Clock className="w-4 h-4" />
              </div>
              <div className="flex-1">
                <span className="text-xs font-bold text-slate-800 block mb-1.5">
                  Experiencia Mínima Exigida
                </span>
                <div className="flex items-center gap-2">
                  <input
                    type="number"
                    aria-label="Experiencia mínima exigida en años"
                    min={0}
                    max={30}
                    value={profile.experienceRequirements.minYears}
                    onChange={(e) =>
                      setProfile({
                        ...profile,
                        experienceRequirements: {
                          ...profile.experienceRequirements,
                          minYears: parseInt(e.target.value, 10) || 0,
                        },
                      })
                    }
                    className="w-20 px-3 py-1.5 bg-white border border-slate-300 rounded-lg text-sm font-black text-slate-900 tabular-nums text-center focus:ring-2 focus:ring-pink-500/25 outline-none"
                  />
                  <span className="text-xs font-medium text-slate-600">años en roles afines</span>
                </div>
                <p className="text-[11px] text-slate-400 mt-1.5">
                  {profile.experienceRequirements.description}
                </p>
              </div>
            </div>

            <div className="bg-slate-50 p-4 rounded-2xl border border-slate-200/90 flex items-start gap-3">
              <div className="w-9 h-9 rounded-xl bg-white border border-slate-200 text-pink-600 flex items-center justify-center shrink-0">
                <Globe className="w-4 h-4" />
              </div>
              <div className="flex-1">
                <span className="text-xs font-bold text-slate-800 block mb-1.5">
                  Requisitos de Idioma Detectados
                </span>
                {profile.languageRequirements.length > 0 ? (
                  <div className="flex flex-wrap gap-1.5">
                    {profile.languageRequirements.map((l, i) => (
                      <span
                        key={i}
                        className="px-2.5 py-1 rounded-lg bg-white border border-slate-200 text-xs text-slate-700 font-semibold"
                      >
                        {l.language}: <span className="text-pink-600">{l.minLevel}</span>
                      </span>
                    ))}
                  </div>
                ) : (
                  <span className="text-xs text-slate-400">
                    Sin requisitos de idioma explícitos
                  </span>
                )}
              </div>
            </div>
          </div>

          <div className="pt-5 border-t border-slate-100 flex items-center justify-end gap-3">
            <button
              type="button"
              disabled={saving}
              onClick={handleSaveAndProceed}
              className="px-6 py-3 bg-pink-600 hover:bg-pink-700 text-white rounded-xl text-sm font-bold shadow-md hover:shadow-lg transition-all disabled:opacity-50 inline-flex items-center gap-2 group"
            >
              {saving ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>Guardando configuración...</span>
                </>
              ) : (
                <>
                  <span>Confirmar matriz e ir a preselección</span>
                  <ArrowRight className="w-4 h-4 group-hover:translate-x-0.5 transition-transform" />
                </>
              )}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
