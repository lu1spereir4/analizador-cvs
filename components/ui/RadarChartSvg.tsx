'use client';

import React from 'react';

export interface RadarSeries {
  id: string;
  label: string;
  /** 5 values (0-100) matching axes order */
  values: [number, number, number, number, number];
  color?: string;
}

interface RadarChartSvgProps {
  axes?: [string, string, string, string, string];
  series: RadarSeries[];
  size?: number;
  showLegend?: boolean;
}

const DEFAULT_AXES: [string, string, string, string, string] = [
  'Must-Have',
  'Experiencia',
  'Estabilidad',
  'Deseables',
  'Ajuste / 360°',
];

const PALETTE = [
  { stroke: '#4f46e5', fill: 'rgba(79, 70, 229, 0.18)', badge: 'bg-indigo-600' },
  { stroke: '#059669', fill: 'rgba(5, 150, 105, 0.16)', badge: 'bg-emerald-600' },
  { stroke: '#d97706', fill: 'rgba(217, 119, 6, 0.15)', badge: 'bg-amber-500' },
  { stroke: '#e11d48', fill: 'rgba(225, 29, 72, 0.14)', badge: 'bg-rose-600' },
];

export default function RadarChartSvg({
  axes = DEFAULT_AXES,
  series,
  size = 240,
  showLegend = false,
}: RadarChartSvgProps) {
  const cx = size / 2;
  const cy = size / 2 + 4;
  const radius = size * 0.33;
  const levels = [0.25, 0.5, 0.75, 1];

  const getPoint = (axisIndex: number, normalizedValue: number) => {
    const angle = -Math.PI / 2 + (axisIndex * 2 * Math.PI) / 5;
    const r = radius * Math.max(0.04, Math.min(1, normalizedValue));
    return {
      x: cx + r * Math.cos(angle),
      y: cy + r * Math.sin(angle),
    };
  };

  return (
    <div className="flex flex-col items-center">
      <svg
        width={size}
        height={size}
        viewBox={`0 0 ${size} ${size}`}
        className="overflow-visible select-none"
      >
        {/* Concentric pentagon grid */}
        {levels.map((lvl) => {
          const pts = [0, 1, 2, 3, 4]
            .map((i) => {
              const p = getPoint(i, lvl);
              return `${p.x.toFixed(1)},${p.y.toFixed(1)}`;
            })
            .join(' ');
          return (
            <polygon
              key={lvl}
              points={pts}
              fill={lvl === 1 ? 'rgba(248, 250, 252, 0.7)' : 'none'}
              stroke={lvl === 1 ? '#cbd5e1' : '#e2e8f0'}
              strokeWidth={lvl === 1 ? 1.25 : 1}
              strokeDasharray={lvl < 1 ? '2 2' : undefined}
            />
          );
        })}

        {/* Axis spokes */}
        {[0, 1, 2, 3, 4].map((i) => {
          const outer = getPoint(i, 1);
          return (
            <line
              key={i}
              x1={cx}
              y1={cy}
              x2={outer.x}
              y2={outer.y}
              stroke="#e2e8f0"
              strokeWidth={1}
            />
          );
        })}

        {/* Candidate polygons */}
        {series.map((s, sIdx) => {
          const palette = PALETTE[sIdx % PALETTE.length];
          const strokeColor = s.color || palette.stroke;
          const coords = s.values.map((v, i) =>
            getPoint(i, Math.max(0, Math.min(100, Number(v) || 0)) / 100)
          );
          const polyPoints = coords.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ');

          return (
            <g key={s.id}>
              <polygon
                points={polyPoints}
                fill={palette.fill}
                stroke={strokeColor}
                strokeWidth={2.2}
                strokeLinejoin="round"
              />
              {coords.map((p, idx) => (
                <circle
                  key={idx}
                  cx={p.x}
                  cy={p.y}
                  r={3.2}
                  fill="#ffffff"
                  stroke={strokeColor}
                  strokeWidth={2}
                />
              ))}
            </g>
          );
        })}

        {/* Axis labels */}
        {axes.map((label, i) => {
          const angle = -Math.PI / 2 + (i * 2 * Math.PI) / 5;
          const labelR = radius + 22;
          const lx = cx + labelR * Math.cos(angle);
          const ly = cy + labelR * Math.sin(angle);
          const anchor =
            Math.abs(Math.cos(angle)) < 0.2
              ? 'middle'
              : Math.cos(angle) > 0
              ? 'start'
              : 'end';

          const primaryVal =
            series.length === 1
              ? `${Math.round(Math.max(0, Math.min(100, Number(series[0].values[i]) || 0)))}%`
              : null;

          return (
            <g key={i}>
              <text
                x={lx}
                y={ly}
                textAnchor={anchor}
                dominantBaseline="middle"
                className="fill-slate-600 text-[10px] font-bold"
              >
                {label}
              </text>
              {primaryVal && (
                <text
                  x={lx}
                  y={ly + 11}
                  textAnchor={anchor}
                  dominantBaseline="middle"
                  className="fill-indigo-600 text-[9.5px] font-extrabold tabular-nums"
                >
                  {primaryVal}
                </text>
              )}
            </g>
          );
        })}
      </svg>

      {showLegend && series.length > 0 && (
        <div className="flex flex-wrap items-center justify-center gap-3 mt-2">
          {series.map((s, idx) => {
            const palette = PALETTE[idx % PALETTE.length];
            return (
              <div key={s.id} className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-slate-700">
                <span className={`w-2.5 h-2.5 rounded-full ${palette.badge}`} />
                <span className="truncate max-w-[140px]">{s.label}</span>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
