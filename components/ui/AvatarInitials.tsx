'use client';

import React from 'react';

interface AvatarInitialsProps {
  name?: string | null;
  size?: 'xs' | 'sm' | 'md' | 'lg';
  highlight?: 'gold' | 'silver' | 'bronze' | 'default';
  className?: string;
}

const AVATAR_STYLES = [
  'bg-indigo-100 text-indigo-700 border-indigo-200',
  'bg-emerald-100 text-emerald-700 border-emerald-200',
  'bg-sky-100 text-sky-700 border-sky-200',
  'bg-violet-100 text-violet-700 border-violet-200',
  'bg-teal-100 text-teal-700 border-teal-200',
  'bg-amber-100 text-amber-800 border-amber-200',
];

const SIZE_CLASSES = {
  xs: 'w-7 h-7 text-[10px] rounded-lg',
  sm: 'w-9 h-9 text-xs rounded-xl',
  md: 'w-11 h-11 text-sm rounded-xl',
  lg: 'w-12 h-12 text-base rounded-2xl',
};

export default function AvatarInitials({
  name,
  size = 'sm',
  highlight = 'default',
  className = '',
}: AvatarInitialsProps) {
  const clean = (name || 'Candidato').trim();
  const parts = clean.split(/\s+/).filter(Boolean);
  const initials =
    parts.length >= 2
      ? `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase()
      : clean.slice(0, 2).toUpperCase();

  let hash = 0;
  for (let i = 0; i < clean.length; i++) {
    hash = clean.charCodeAt(i) + ((hash << 5) - hash);
  }
  const autoStyle = AVATAR_STYLES[Math.abs(hash) % AVATAR_STYLES.length];

  const highlightStyle =
    highlight === 'gold'
      ? 'bg-gradient-to-br from-amber-300 to-amber-500 text-amber-950 border-amber-400 shadow-sm'
      : highlight === 'silver'
      ? 'bg-gradient-to-br from-slate-200 to-slate-300 text-slate-800 border-slate-300'
      : highlight === 'bronze'
      ? 'bg-gradient-to-br from-orange-200 to-amber-600/80 text-amber-950 border-amber-400/60'
      : autoStyle;

  return (
    <div
      className={`inline-flex items-center justify-center font-extrabold tracking-tight border shrink-0 select-none ${SIZE_CLASSES[size]} ${highlightStyle} ${className}`}
    >
      {initials}
    </div>
  );
}
