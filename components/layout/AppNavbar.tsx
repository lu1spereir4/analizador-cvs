'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import {
  Briefcase,
  Layers,
  LogOut,
  Plus,
  ShieldCheck,
  Sparkles,
} from 'lucide-react';

export default function AppNavbar() {
  const pathname = usePathname();
  const router = useRouter();
  const [loggingOut, setLoggingOut] = useState(false);
  const isLogin = pathname === '/login';

  if (isLogin) {
    return null;
  }

  const handleLogout = async () => {
    setLoggingOut(true);
    try {
      await fetch('/api/auth/logout', {
        method: 'POST',
        headers: { Accept: 'application/json' },
      });
    } finally {
      router.push('/login');
      router.refresh();
      setLoggingOut(false);
    }
  };

  const isJobsList = pathname === '/jobs';
  const isNewJob = pathname === '/jobs/new';

  return (
    <header className="sticky top-0 z-30 border-b border-slate-200/80 glass-surface shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between gap-2 sm:gap-4">
        {/* Brand Identity */}
        <div className="flex items-center gap-3.5">
          <Link href="/jobs" className="flex items-center gap-2.5 group">
            <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-slate-900 via-indigo-950 to-indigo-700 flex items-center justify-center text-white shadow-sm ring-1 ring-slate-900/10 group-hover:shadow-md transition">
              <Layers className="w-4 h-4 text-indigo-300" strokeWidth={2.2} />
            </div>
            <div className="leading-tight">
              <div className="flex items-center gap-1.5">
                <span className="font-extrabold text-slate-900 text-base tracking-tight">
                  TalentRank
                </span>
                <span className="font-extrabold text-transparent bg-clip-text bg-gradient-to-r from-indigo-600 to-violet-600 text-base tracking-tight">
                  AI
                </span>
              </div>
              <span className="text-[10px] font-medium text-slate-400 hidden sm:block -mt-0.5">
                Evaluación Ejecutiva 360°
              </span>
            </div>
          </Link>

          <div className="hidden md:flex items-center gap-1.5 pl-3 border-l border-slate-200">
            <span className="inline-flex items-center gap-1.5 text-[11px] bg-slate-100/90 text-slate-700 px-2.5 py-1 rounded-full border border-slate-200/80 font-semibold">
              <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />
              Motor Determinista + Gemini
            </span>
          </div>
        </div>

        {/* Navigation & Actions */}
        <nav className="flex items-center gap-2 sm:gap-3">
          <Link
            href="/jobs"
            aria-label="Procesos"
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs sm:text-sm font-semibold transition ${
              isJobsList
                ? 'bg-slate-900/5 text-slate-900'
                : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100/70'
            }`}
          >
            <Briefcase className="w-4 h-4 text-slate-500" />
            <span className="hidden sm:inline">Procesos</span>
          </Link>

          <Link
            href="/jobs/new"
            aria-label="Nuevo proceso"
            className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs sm:text-sm font-semibold transition shadow-sm ${
              isNewJob
                ? 'bg-indigo-700 text-white ring-2 ring-indigo-200'
                : 'bg-indigo-600 text-white hover:bg-indigo-700'
            }`}
          >
            <Plus className="w-4 h-4" strokeWidth={2.5} />
            <span className="whitespace-nowrap">Nuevo<span className="hidden sm:inline"> Proceso</span></span>
          </Link>

          <div className="h-5 w-px bg-slate-200 mx-0.5 hidden sm:block" />

          <button
            type="button"
            disabled={loggingOut}
            onClick={handleLogout}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium text-slate-500 hover:text-rose-600 hover:bg-rose-50 transition disabled:opacity-50"
            title="Cerrar sesión segura"
          >
            <LogOut className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">{loggingOut ? 'Saliendo...' : 'Salir'}</span>
          </button>
        </nav>
      </div>
    </header>
  );
}

export function AppFooter() {
  const pathname = usePathname();
  if (pathname === '/login') return null;

  return (
    <footer className="border-t border-slate-200/80 bg-white/80 backdrop-blur-sm py-4 mt-auto">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 flex flex-col sm:flex-row items-center justify-between gap-2 text-xs text-slate-500">
        <div className="flex items-center gap-2">
          <ShieldCheck className="w-4 h-4 text-emerald-600 shrink-0" />
          <span>
            Auditoría con trazabilidad documental y blindaje anti-prompt injection.
          </span>
        </div>
        <div className="flex items-center gap-1.5 text-slate-400">
          <Sparkles className="w-3.5 h-3.5 text-indigo-500 shrink-0" />
          <span>Sistema de apoyo analítico • La decisión final corresponde al comité humano.</span>
        </div>
      </div>
    </footer>
  );
}
