'use client';

import React from 'react';

interface ScoreRingProps {
  score: number;
  size?: 'xs' | 'sm' | 'md' | 'lg' | 'xl';
  variant?: 'auto' | 'indigo' | 'emerald' | 'violet';
  label?: string;
  showDenominator?: boolean;
  className?: string;
}

const SIZE_MAP = {
  xs: { px: 36, stroke: 3.5, text: 'text-[11px]', sub: 'text-[8px]' },
  sm: { px: 46, stroke: 4, text: 'text-sm', sub: 'text-[9px]' },
  md: { px: 60, stroke: 5, text: 'text-lg', sub: 'text-[10px]' },
  lg: { px: 76, stroke: 6, text: 'text-xl', sub: 'text-[10px]' },
  xl: { px: 92, stroke: 7, text: 'text-2xl', sub: 'text-[11px]' },
};

export default function ScoreRing({
  score,
  size = 'md',
  variant = 'auto',
  label,
  showDenominator = false,
  className = '',
}: ScoreRingProps) {
  const clamped = Math.max(0, Math.min(100, Math.round(Number(score) || 0)));
  const cfg = SIZE_MAP[size];
  const radius = (cfg.px - cfg.stroke * 2) / 2;
  const circumference = 2 * Math.PI * radius;
  const offset = circumference - (clamped / 100) * circumference;

  const getColors = () => {
    if (variant === 'indigo') {
      return { stroke: '#4f46e5', track: '#e0e7ff', text: 'text-indigo-950' };
    }
    if (variant === 'violet') {
      return { stroke: '#7c3aed', track: '#ede9fe', text: 'text-violet-950' };
    }
    if (variant === 'emerald') {
      return { stroke: '#059669', track: '#d1fae5', text: 'text-emerald-950' };
    }
    if (clamped >= 80) {
      return { stroke: '#059669', track: '#d1fae5', text: 'text-emerald-950' };
    }
    if (clamped >= 65) {
      return { stroke: '#4f46e5', track: '#e0e7ff', text: 'text-indigo-950' };
    }
    if (clamped >= 45) {
      return { stroke: '#d97706', track: '#fef3c7', text: 'text-amber-950' };
    }
    return { stroke: '#e11d48', track: '#ffe4e6', text: 'text-rose-950' };
  };

  const colors = getColors();

  return (
    <div className={`inline-flex flex-col items-center ${className}`}>
      <div
        className="relative inline-flex items-center justify-center shrink-0"
        style={{ width: cfg.px, height: cfg.px }}
      >
        <svg
          width={cfg.px}
          height={cfg.px}
          viewBox={`0 0 ${cfg.px} ${cfg.px}`}
          className="-rotate-90 transform"
        >
          <circle
            cx={cfg.px / 2}
            cy={cfg.px / 2}
            r={radius}
            fill="transparent"
            stroke={colors.track}
            strokeWidth={cfg.stroke}
          />
          <circle
            cx={cfg.px / 2}
            cy={cfg.px / 2}
            r={radius}
            fill="transparent"
            stroke={colors.stroke}
            strokeWidth={cfg.stroke}
            strokeDasharray={circumference}
            strokeDashoffset={offset}
            strokeLinecap="round"
            className="transition-all duration-500 ease-out"
          />
        </svg>
        <div className="absolute inset-0 flex flex-col items-center justify-center leading-none">
          <span className={`font-black tabular-nums tracking-tight ${cfg.text} ${colors.text}`}>
            {clamped}
          </span>
          {showDenominator && (
            <span className={`${cfg.sub} font-semibold text-slate-400 mt-0.5`}>/100</span>
          )}
        </div>
      </div>
      {label && (
        <span className="mt-1 text-[10px] font-bold uppercase tracking-wider text-slate-500">
          {label}
        </span>
      )}
    </div>
  );
}
