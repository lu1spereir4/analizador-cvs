'use client';

import React, { useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  ArrowRight,
  Eye,
  EyeOff,
  FileCheck2,
  Layers,
  Loader2,
  Lock,
  Mic,
  Scale,
  ShieldCheck,
} from 'lucide-react';

export default function LoginPage() {
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const router = useRouter();

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError('');

    try {
      const res = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password }),
      });

      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Error al iniciar sesión');
      }

      router.push('/jobs');
      router.refresh();
    } catch (err: unknown) {
      setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-[85vh] flex items-center justify-center py-6">
      <div className="w-full max-w-5xl rounded-3xl overflow-hidden border border-slate-200/90 shadow-elevated bg-white grid grid-cols-1 lg:grid-cols-12 animate-fade-in">
        {/* Left Showcase Panel */}
        <div className="lg:col-span-7 bg-dark-mesh text-white p-8 sm:p-12 flex flex-col justify-between relative overflow-hidden">
          <div className="relative z-10">
            <div className="inline-flex items-center gap-2.5 mb-8">
              <div className="w-10 h-10 rounded-xl bg-white/10 backdrop-blur border border-white/15 flex items-center justify-center">
                <Layers className="w-5 h-5 text-indigo-300" />
              </div>
              <div>
                <span className="font-extrabold text-lg tracking-tight text-white">
                  TalentRank <span className="text-indigo-400">AI</span>
                </span>
                <span className="block text-[11px] text-slate-400 font-medium -mt-0.5">
                  Talent Intelligence Suite 360°
                </span>
              </div>
            </div>

            <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-indigo-500/15 border border-indigo-400/25 text-indigo-200 text-xs font-semibold mb-4">
              <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
              Evaluación Masiva Auditada • 200 a 500 CVs por Vacante
            </div>

            <h1 className="text-3xl sm:text-4xl font-black tracking-tight text-white leading-[1.15]">
              Selección ejecutiva basada en{' '}
              <span className="text-transparent bg-clip-text bg-gradient-to-r from-indigo-300 via-sky-300 to-emerald-300">
                evidencia verificable
              </span>
              .
            </h1>
            <p className="text-sm text-slate-300/90 mt-4 leading-relaxed max-w-xl">
              Combina extracción estructurada por IA, algoritmos matemáticos transparentes y
              evaluación conductual STAR en audio para identificar al talento ideal con trazabilidad
              completa.
            </p>

            {/* Pillars */}
            <div className="mt-8 space-y-3.5">
              <div className="flex items-start gap-3.5 p-3.5 rounded-2xl bg-white/[0.04] border border-white/10 backdrop-blur-sm">
                <div className="w-9 h-9 rounded-xl bg-indigo-500/20 border border-indigo-400/30 flex items-center justify-center shrink-0 mt-0.5">
                  <Scale className="w-4 h-4 text-indigo-300" />
                </div>
                <div>
                  <h3 className="text-xs font-bold text-white uppercase tracking-wider">
                    Scoring Determinista Separado de la IA
                  </h3>
                  <p className="text-xs text-slate-300/80 mt-0.5 leading-relaxed">
                    Ponderaciones ajustables en vivo para requisitos obligatorios, experiencia,
                    estabilidad laboral y deseables sin sesgos de caja negra.
                  </p>
                </div>
              </div>

              <div className="flex items-start gap-3.5 p-3.5 rounded-2xl bg-white/[0.04] border border-white/10 backdrop-blur-sm">
                <div className="w-9 h-9 rounded-xl bg-emerald-500/20 border border-emerald-400/30 flex items-center justify-center shrink-0 mt-0.5">
                  <Mic className="w-4 h-4 text-emerald-300" />
                </div>
                <div>
                  <h3 className="text-xs font-bold text-white uppercase tracking-wider">
                    Cruce 360° CV ↔ Entrevistas de Audio STAR
                  </h3>
                  <p className="text-xs text-slate-300/80 mt-0.5 leading-relaxed">
                    Soporte nativo hasta 200 MB vía Google File API, generación de Pauta de 8
                    competencias, Guía de Entrevista por brechas e Informes One-Pager PDF.
                  </p>
                </div>
              </div>

              <div className="flex items-start gap-3.5 p-3.5 rounded-2xl bg-white/[0.04] border border-white/10 backdrop-blur-sm">
                <div className="w-9 h-9 rounded-xl bg-sky-500/20 border border-sky-400/30 flex items-center justify-center shrink-0 mt-0.5">
                  <ShieldCheck className="w-4 h-4 text-sky-300" />
                </div>
                <div>
                  <h3 className="text-xs font-bold text-white uppercase tracking-wider">
                    Blindaje Anti-Prompt Injection & Deduplicación SHA-256
                  </h3>
                  <p className="text-xs text-slate-300/80 mt-0.5 leading-relaxed">
                    Sanitización contra instrucciones ocultas en CVs y ahorro operativo con Context
                    Caching.
                  </p>
                </div>
              </div>
            </div>
          </div>

          <div className="relative z-10 pt-8 mt-8 border-t border-white/10 flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-400">
            <span className="inline-flex items-center gap-1.5">
              <FileCheck2 className="w-3.5 h-3.5 text-emerald-400" />
              Exportación ejecutiva PDF · XLSX · ZIP · CSV
            </span>
            <span>TalentRank Enterprise v2.0</span>
          </div>
        </div>

        {/* Right Access Form Panel */}
        <div className="lg:col-span-5 p-8 sm:p-12 flex flex-col justify-center bg-white">
          <div className="max-w-sm w-full mx-auto">
            <div className="w-12 h-12 rounded-2xl bg-indigo-50 border border-indigo-100 text-indigo-600 flex items-center justify-center mb-5 shadow-sm">
              <Lock className="w-5 h-5" />
            </div>

            <h2 className="text-2xl font-extrabold text-slate-900 tracking-tight">
              Acceso a la Plataforma
            </h2>
            <p className="text-sm text-slate-500 mt-1.5">
              Ingresa tu credencial corporativa para gestionar vacantes y comités de selección.
            </p>

            {error && (
              <div className="mt-5 p-3.5 bg-rose-50 border border-rose-200 rounded-xl text-xs font-medium text-rose-700">
                {error}
              </div>
            )}

            <form onSubmit={handleLogin} className="mt-6 space-y-5">
              <div>
                <label className="block text-xs font-bold uppercase tracking-wider text-slate-700 mb-2">
                  Contraseña de Acceso
                </label>
                <div className="relative">
                  <input
                    type={showPassword ? 'text' : 'password'}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Ingresa tu clave de acceso..."
                    required
                    autoFocus
                    className="w-full pl-4 pr-11 py-3 bg-slate-50 border border-slate-300 rounded-xl text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-indigo-500/30 focus:border-indigo-500 focus:bg-white transition"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword(!showPassword)}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 p-1 rounded-md transition"
                    tabIndex={-1}
                    title={showPassword ? 'Ocultar contraseña' : 'Mostrar contraseña'}
                  >
                    {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              <button
                type="submit"
                disabled={loading}
                className="w-full py-3 px-4 bg-slate-900 hover:bg-indigo-600 text-white rounded-xl text-sm font-bold shadow-sm hover:shadow-md transition-all duration-200 disabled:opacity-50 inline-flex items-center justify-center gap-2 group"
              >
                {loading ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>Verificando acceso...</span>
                  </>
                ) : (
                  <>
                    <span>Ingresar al Centro de Selección</span>
                    <ArrowRight className="w-4 h-4 group-hover:translate-x-0.5 transition-transform" />
                  </>
                )}
              </button>
            </form>

            <div className="mt-8 pt-6 border-t border-slate-100 flex items-center justify-center gap-2 text-xs text-slate-400">
              <ShieldCheck className="w-4 h-4 text-emerald-500 shrink-0" />
              <span>Sesión protegida mediante cookies firmadas HttpOnly</span>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
