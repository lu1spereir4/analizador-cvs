import {
  CandidateAnalysisRecord,
  CandidateInterviewGuide,
  JobRecord,
  MatchStatus,
} from '../db/types';
import { analyzeCareerStability } from '../analysis/experience';
import { LinkedAudioSummary, computeCombined360Score } from '../analysis/audioMatching';
import {
  buildDeterministicInterviewGuide,
  resolveCriterionMeta,
} from '../analysis/interviewGuideClient';

const PAGE_W = 595.28; // A4 width in pt
const PAGE_H = 841.89; // A4 height in pt

type RGB = [number, number, number]; // 0..1 each
type FontKey = 'F1' | 'F2' | 'F3'; // F1=Regular, F2=Bold, F3=Oblique

// Exact Unicode -> Windows-1252 (WinAnsiEncoding) map for characters outside 0x20..0x7E & 0xA0..0xFF
const WIN_ANSI_EXTRAS: Record<number, number> = {
  0x20ac: 0x80, // €
  0x201a: 0x82, // ‚
  0x201e: 0x84, // „
  0x2026: 0x85, // …
  0x2020: 0x86, // †
  0x2021: 0x87, // ‡
  0x02c6: 0x88, // ˆ
  0x2030: 0x89, // ‰
  0x0160: 0x8a, // Š
  0x2039: 0x8b, // ‹
  0x0152: 0x8c, // Œ
  0x017d: 0x8e, // Ž
  0x2018: 0x91, // ‘
  0x2019: 0x92, // ’
  0x201c: 0x93, // “
  0x201d: 0x94, // ”
  0x2022: 0x95, // •
  0x2013: 0x96, // –
  0x2014: 0x97, // —
  0x02dc: 0x98, // ˜
  0x2122: 0x99, // ™
  0x0161: 0x9a, // š
  0x203a: 0x9b, // ›
  0x0153: 0x9c, // œ
  0x017e: 0x9e, // ž
  0x0178: 0x9f, // Ÿ
};

/**
 * Sanitizes & encodes UTF-16 JS string into 7-bit ASCII PDF literal string (...) using WinAnsi octal escapes.
 * Preserves Spanish accents (áéíóúÁÉÍÓÚñÑüÜ¿¡°•—) natively while keeping exact ASCII byte counts.
 */
export function encodeWinAnsiPdfString(input: string): string {
  const cleaned = (input || '')
    .replace(/\r?\n/g, ' ')
    .replace(/\t/g, ' ')
    .replace(/✓|✔/g, '+')
    .replace(/✗|✘/g, 'x')
    .replace(/→/g, '->')
    .replace(/≥/g, '>=')
    .replace(/≤/g, '<=');

  let out = '(';
  for (let i = 0; i < cleaned.length; i++) {
    const code = cleaned.charCodeAt(i);

    // Surrogate pairs (emojis etc.) -> skip cleanly
    if (code >= 0xd800 && code <= 0xdfff) {
      continue;
    }

    let byte: number | null = null;
    if (code >= 0x20 && code <= 0x7e) {
      if (code === 0x28 || code === 0x29 || code === 0x5c) {
        // Escape (, ), \
        out += '\\' + String.fromCharCode(code);
        continue;
      }
      out += String.fromCharCode(code);
      continue;
    } else if (code >= 0xa0 && code <= 0xff) {
      // Direct ISO-8859-1 / WinAnsi match (includes áéíóúÁÉÍÓÚñÑüÜ¿¡°«»%)
      byte = code;
    } else if (WIN_ANSI_EXTRAS[code] !== undefined) {
      byte = WIN_ANSI_EXTRAS[code];
    }

    if (byte !== null) {
      out += '\\' + byte.toString(8).padStart(3, '0');
    }
  }
  out += ')';
  return out;
}

function rgbStr([r, g, b]: RGB): string {
  return `${r.toFixed(3)} ${g.toFixed(3)} ${b.toFixed(3)}`;
}

function hexToRgb(hex: string): RGB {
  const h = hex.replace('#', '');
  const n = parseInt(h, 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

class PdfPageCanvas {
  private ops: string[] = [];

  private toPdfY(topY: number): number {
    return PAGE_H - topY;
  }

  rect(
    x: number,
    topY: number,
    w: number,
    h: number,
    options: { fill?: RGB; stroke?: RGB; lineWidth?: number } = {}
  ): void {
    const pdfY = PAGE_H - topY - h;
    const cmds: string[] = ['q'];
    if (options.lineWidth) cmds.push(`${options.lineWidth.toFixed(2)} w`);
    if (options.fill) cmds.push(`${rgbStr(options.fill)} rg`);
    if (options.stroke) cmds.push(`${rgbStr(options.stroke)} RG`);
    cmds.push(`${x.toFixed(2)} ${pdfY.toFixed(2)} ${w.toFixed(2)} ${h.toFixed(2)} re`);
    if (options.fill && options.stroke) cmds.push('B');
    else if (options.fill) cmds.push('f');
    else if (options.stroke) cmds.push('S');
    cmds.push('Q');
    this.ops.push(cmds.join(' '));
  }

  line(x1: number, topY1: number, x2: number, topY2: number, stroke: RGB, lineWidth = 0.75): void {
    const y1 = this.toPdfY(topY1);
    const y2 = this.toPdfY(topY2);
    this.ops.push(
      `q ${lineWidth.toFixed(2)} w ${rgbStr(stroke)} RG ${x1.toFixed(2)} ${y1.toFixed(2)} m ${x2.toFixed(2)} ${y2.toFixed(2)} l S Q`
    );
  }

  polygon(
    points: Array<[number, number]>,
    options: { fill?: RGB; stroke?: RGB; lineWidth?: number } = {}
  ): void {
    if (points.length < 3) return;
    const cmds: string[] = ['q'];
    if (options.lineWidth) cmds.push(`${options.lineWidth.toFixed(2)} w`);
    if (options.fill) cmds.push(`${rgbStr(options.fill)} rg`);
    if (options.stroke) cmds.push(`${rgbStr(options.stroke)} RG`);

    const [firstX, firstTopY] = points[0];
    cmds.push(`${firstX.toFixed(2)} ${this.toPdfY(firstTopY).toFixed(2)} m`);
    for (let i = 1; i < points.length; i++) {
      const [px, pTopY] = points[i];
      cmds.push(`${px.toFixed(2)} ${this.toPdfY(pTopY).toFixed(2)} l`);
    }
    cmds.push('h');
    if (options.fill && options.stroke) cmds.push('B');
    else if (options.fill) cmds.push('f');
    else if (options.stroke) cmds.push('S');
    cmds.push('Q');
    this.ops.push(cmds.join(' '));
  }

  circle(cx: number, topCy: number, r: number, fill: RGB): void {
    const cy = this.toPdfY(topCy);
    const k = 0.5522847498 * r;
    const cmds = [
      'q',
      `${rgbStr(fill)} rg`,
      `${(cx + r).toFixed(2)} ${cy.toFixed(2)} m`,
      `${(cx + r).toFixed(2)} ${(cy + k).toFixed(2)} ${(cx + k).toFixed(2)} ${(cy + r).toFixed(2)} ${cx.toFixed(2)} ${(cy + r).toFixed(2)} c`,
      `${(cx - k).toFixed(2)} ${(cy + r).toFixed(2)} ${(cx - r).toFixed(2)} ${(cy + k).toFixed(2)} ${(cx - r).toFixed(2)} ${cy.toFixed(2)} c`,
      `${(cx - r).toFixed(2)} ${(cy - k).toFixed(2)} ${(cx - k).toFixed(2)} ${(cy - r).toFixed(2)} ${cx.toFixed(2)} ${(cy - r).toFixed(2)} c`,
      `${(cx + k).toFixed(2)} ${(cy - r).toFixed(2)} ${(cx + r).toFixed(2)} ${(cy - k).toFixed(2)} ${(cx + r).toFixed(2)} ${cy.toFixed(2)} c`,
      'f Q',
    ];
    this.ops.push(cmds.join(' '));
  }

  text(
    str: string,
    x: number,
    topBaselineY: number,
    options: { font?: FontKey; size?: number; color?: RGB } = {}
  ): void {
    const font = options.font || 'F1';
    const size = options.size || 9;
    const color = options.color || COLORS.slate800;
    const pdfY = this.toPdfY(topBaselineY);
    const encoded = encodeWinAnsiPdfString(str);
    this.ops.push(
      `BT /${font} ${size.toFixed(1)} Tf ${rgbStr(color)} rg 1 0 0 1 ${x.toFixed(2)} ${pdfY.toFixed(2)} Tm ${encoded} Tj ET`
    );
  }

  getStream(): string {
    return this.ops.join('\n');
  }
}

const COLORS = {
  navy950: hexToRgb('#0f172a'),
  indigo600: hexToRgb('#4f46e5'),
  indigo100: hexToRgb('#e0e7ff'),
  indigo50: hexToRgb('#eef2ff'),
  emerald700: hexToRgb('#047857'),
  emerald500: hexToRgb('#10b981'),
  emerald50: hexToRgb('#ecfdf5'),
  amber700: hexToRgb('#b45309'),
  amber500: hexToRgb('#f59e0b'),
  amber50: hexToRgb('#fffbeb'),
  rose700: hexToRgb('#be123c'),
  rose500: hexToRgb('#f43f5e'),
  rose50: hexToRgb('#fff1f2'),
  slate900: hexToRgb('#0f172a'),
  slate800: hexToRgb('#1e293b'),
  slate600: hexToRgb('#475569'),
  slate400: hexToRgb('#94a3b8'),
  slate200: hexToRgb('#e2e8f0'),
  slate100: hexToRgb('#f1f5f9'),
  slate50: hexToRgb('#f8fafc'),
  white: hexToRgb('#ffffff'),
};

function wrapLines(text: string, maxChars: number, maxLines: number): string[] {
  const words = (text || '').trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return [];
  const lines: string[] = [];
  let current = '';

  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word;
    if (candidate.length <= maxChars) {
      current = candidate;
    } else {
      if (current) lines.push(current);
      current = word.length > maxChars ? word.slice(0, maxChars - 1) + '…' : word;
      if (lines.length >= maxLines) {
        lines[maxLines - 1] = lines[maxLines - 1].slice(0, Math.max(0, maxChars - 2)) + '…';
        return lines.slice(0, maxLines);
      }
    }
  }
  if (current && lines.length < maxLines) {
    lines.push(current);
  } else if (current && lines.length === maxLines) {
    lines[maxLines - 1] = lines[maxLines - 1].slice(0, Math.max(0, maxChars - 2)) + '…';
  }
  return lines;
}

/**
 * Compiles an array of PdfPageCanvas objects into a valid PDF 1.4 binary Buffer
 */
function compilePdfDocument(pages: PdfPageCanvas[], title: string): Buffer {
  // Object IDs:
  // 1: Catalog
  // 2: Pages
  // 3: Font Helvetica (/F1)
  // 4: Font Helvetica-Bold (/F2)
  // 5: Font Helvetica-Oblique (/F3)
  // 6: Info dictionary
  // For each page i (0..N-1):
  //   pageObjId = 7 + i * 2
  //   contentObjId = 8 + i * 2
  const objects: Map<number, string> = new Map();
  const pageObjIds: number[] = [];

  for (let i = 0; i < pages.length; i++) {
    const pageObjId = 7 + i * 2;
    const contentObjId = 8 + i * 2;
    pageObjIds.push(pageObjId);

    const stream = pages[i].getStream();
    const streamByteLen = Buffer.byteLength(stream, 'ascii');

    objects.set(
      contentObjId,
      `<< /Length ${streamByteLen} >>\nstream\n${stream}\nendstream`
    );

    objects.set(
      pageObjId,
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PAGE_W.toFixed(2)} ${PAGE_H.toFixed(2)}] /Resources << /Font << /F1 3 0 R /F2 4 0 R /F3 5 0 R >> >> /Contents ${contentObjId} 0 R >>`
    );
  }

  objects.set(1, `<< /Type /Catalog /Pages 2 0 R >>`);
  objects.set(
    2,
    `<< /Type /Pages /Kids [${pageObjIds.map((id) => `${id} 0 R`).join(' ')}] /Count ${pages.length} >>`
  );
  objects.set(
    3,
    `<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>`
  );
  objects.set(
    4,
    `<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>`
  );
  objects.set(
    5,
    `<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Oblique /Encoding /WinAnsiEncoding >>`
  );
  objects.set(
    6,
    `<< /Title ${encodeWinAnsiPdfString(title)} /Creator (Analizador IA de CVs) /Producer (Analizador IA PDF Engine) >>`
  );

  const totalObjects = 6 + pages.length * 2;
  const chunks: Buffer[] = [];
  const offsets: number[] = new Array(totalObjects + 1).fill(0);
  let bytePos = 0;

  const pushBuf = (buf: Buffer) => {
    chunks.push(buf);
    bytePos += buf.length;
  };

  pushBuf(Buffer.from('%PDF-1.4\n%\xE2\xE3\xCF\xD3\n', 'binary'));

  for (let id = 1; id <= totalObjects; id++) {
    offsets[id] = bytePos;
    const body = objects.get(id) || 'null';
    pushBuf(Buffer.from(`${id} 0 obj\n${body}\nendobj\n`, 'ascii'));
  }

  const xrefOffset = bytePos;
  const xrefLines = [`xref`, `0 ${totalObjects + 1}`, `0000000000 65535 f `];
  for (let id = 1; id <= totalObjects; id++) {
    xrefLines.push(`${String(offsets[id]).padStart(10, '0')} 00000 n `);
  }
  xrefLines.push(
    `trailer`,
    `<< /Size ${totalObjects + 1} /Root 1 0 R /Info 6 0 R >>`,
    `startxref`,
    `${xrefOffset}`,
    `%%EOF\n`
  );
  pushBuf(Buffer.from(xrefLines.join('\n'), 'ascii'));

  return Buffer.concat(chunks);
}

/**
 * Draws a 5-axis vector Radar Chart on the PDF canvas
 */
function drawCompetencyRadarChart(
  canvas: PdfPageCanvas,
  cx: number,
  cy: number,
  radius: number,
  axes: Array<{ label: string; value: number }>
): void {
  const n = axes.length;
  const angleFor = (i: number) => -Math.PI / 2 + (2 * Math.PI * i) / n;

  // Concentric pentagon rings (33%, 66%, 100%)
  for (const level of [0.33, 0.66, 1.0]) {
    const ringPts: Array<[number, number]> = axes.map((_, i) => {
      const a = angleFor(i);
      return [cx + Math.cos(a) * radius * level, cy + Math.sin(a) * radius * level];
    });
    canvas.polygon(ringPts, {
      stroke: level === 1.0 ? COLORS.slate400 : COLORS.slate200,
      fill: level === 1.0 ? undefined : undefined,
      lineWidth: level === 1.0 ? 0.7 : 0.4,
    });
  }

  // Radial spokes
  axes.forEach((_, i) => {
    const a = angleFor(i);
    canvas.line(
      cx,
      cy,
      cx + Math.cos(a) * radius,
      cy + Math.sin(a) * radius,
      COLORS.slate200,
      0.5
    );
  });

  // Candidate data polygon
  const dataPts: Array<[number, number]> = axes.map((axis, i) => {
    const norm = Math.max(0.08, Math.min(1, (axis.value || 0) / 100));
    const a = angleFor(i);
    return [cx + Math.cos(a) * radius * norm, cy + Math.sin(a) * radius * norm];
  });

  canvas.polygon(dataPts, {
    fill: COLORS.indigo100,
    stroke: COLORS.indigo600,
    lineWidth: 1.4,
  });

  // Vertices & Axis Labels
  axes.forEach((axis, i) => {
    const [vx, vy] = dataPts[i];
    canvas.circle(vx, vy, 2.2, COLORS.indigo600);

    const a = angleFor(i);
    const labelDist = radius + 12;
    const lx = cx + Math.cos(a) * labelDist;
    const ly = cy + Math.sin(a) * labelDist;
    const text = `${axis.label} (${Math.round(axis.value)}%)`;
    const offsetX =
      Math.cos(a) < -0.25 ? -text.length * 3.1 : Math.cos(a) > 0.25 ? 2 : -(text.length * 1.55);
    canvas.text(text, lx + offsetX, ly + 2.5, {
      font: 'F2',
      size: 6.5,
      color: COLORS.slate600,
    });
  });
}

function computeNiceToHavePct(
  candidate: CandidateAnalysisRecord,
  job: JobRecord
): number {
  const niceIds = new Set((job.structured_profile?.niceToHave || []).map((n) => n.id));
  if (niceIds.size === 0) return Math.min(100, Math.round(Number(candidate.score)));

  const items = (candidate.criterion_evaluation?.criteria || []).filter((c) =>
    niceIds.has(c.criterionId)
  );
  if (items.length === 0) return 50;

  const weights: Record<MatchStatus, number> = {
    VERIFIED_MATCH: 1,
    PARTIAL_MATCH: 0.6,
    RELATED_MATCH: 0.35,
    NOT_EVIDENCED: 0,
    CONTRADICTED: 0,
  };
  const sum = items.reduce((acc, it) => acc + (weights[it.status] ?? 0), 0);
  return Math.round((sum / niceIds.size) * 100);
}

export interface OnePagerCandidateInput {
  candidate: CandidateAnalysisRecord;
  linkedAudio?: LinkedAudioSummary | null;
  interviewGuide?: CandidateInterviewGuide | null;
}

function renderCandidateOnePagerCanvas(params: {
  job: JobRecord;
  item: OnePagerCandidateInput;
  pageNumber: number;
  totalPages: number;
}): PdfPageCanvas {
  const { job, item, pageNumber, totalPages } = params;
  const { candidate, linkedAudio } = item;
  const profile = candidate.candidate_profile;
  const evalResult = candidate.criterion_evaluation;
  const stability =
    candidate.stability_analysis ||
    analyzeCareerStability(profile?.experience || [], profile?.totalExperienceYears);

  const guide =
    item.interviewGuide ||
    candidate.interview_guide ||
    evalResult?.interviewGuide ||
    buildDeterministicInterviewGuide(candidate, job.structured_profile, job.title);

  const combinedScore =
    linkedAudio?.status === 'completed'
      ? computeCombined360Score(Number(candidate.score), linkedAudio.interview_score)
      : null;

  const canvas = new PdfPageCanvas();
  const margin = 32;
  const contentW = PAGE_W - margin * 2;

  // 1. CORPORATE HEADER BANNER
  canvas.rect(0, 0, PAGE_W, 86, { fill: COLORS.navy950 });
  canvas.rect(0, 86, PAGE_W, 4, { fill: COLORS.indigo600 });

  const rankBadge = candidate.rank ? `#${candidate.rank} RANKING` : 'EVALUADO';
  canvas.text(`INFORME EJECUTIVO DE CANDIDATO  •  ${rankBadge}`, margin, 22, {
    font: 'F2',
    size: 8,
    color: COLORS.indigo100,
  });

  const fullName = (profile?.fullName || 'Candidato Evaluado').slice(0, 42);
  canvas.text(fullName, margin, 43, {
    font: 'F2',
    size: 16,
    color: COLORS.white,
  });

  const subtitleParts = [
    profile?.currentRole || 'Perfil Profesional',
    profile?.estimatedSeniority ? `Seniority: ${profile.estimatedSeniority}` : null,
    profile?.location || null,
  ].filter(Boolean);
  canvas.text(subtitleParts.join('  |  ').slice(0, 75), margin, 59, {
    font: 'F1',
    size: 8.5,
    color: COLORS.slate200,
  });

  const dateStr = new Date().toLocaleDateString('es-CL');
  canvas.text(`Vacante: ${job.title.slice(0, 52)}  •  Fecha: ${dateStr}`, margin, 74, {
    font: 'F3',
    size: 8,
    color: COLORS.slate400,
  });

  // Right Score Box in Header
  const scoreBoxW = combinedScore !== null ? 148 : 96;
  const scoreBoxX = PAGE_W - margin - scoreBoxW;
  canvas.rect(scoreBoxX, 14, scoreBoxW, 58, {
    fill: COLORS.indigo600,
  });

  if (combinedScore !== null) {
    canvas.text('SCORE 360°', scoreBoxX + 10, 29, { font: 'F2', size: 7, color: COLORS.indigo100 });
    canvas.text(`${combinedScore}`, scoreBoxX + 10, 52, { font: 'F2', size: 20, color: COLORS.white });
    canvas.text('/ 100 global', scoreBoxX + 10, 64, { font: 'F1', size: 6.5, color: COLORS.indigo100 });

    canvas.line(scoreBoxX + 78, 20, scoreBoxX + 78, 66, COLORS.indigo100, 0.5);
    canvas.text(`CV: ${candidate.score}`, scoreBoxX + 85, 36, {
      font: 'F2',
      size: 8.5,
      color: COLORS.white,
    });
    canvas.text(`Audio: ${linkedAudio?.interview_score ?? '-'}`, scoreBoxX + 85, 52, {
      font: 'F2',
      size: 8.5,
      color: COLORS.white,
    });
  } else {
    canvas.text('SCORE GLOBAL CV', scoreBoxX + 10, 29, {
      font: 'F2',
      size: 7,
      color: COLORS.indigo100,
    });
    canvas.text(`${candidate.score}`, scoreBoxX + 12, 53, {
      font: 'F2',
      size: 21,
      color: COLORS.white,
    });
    canvas.text('/ 100 puntos', scoreBoxX + 12, 65, {
      font: 'F1',
      size: 7,
      color: COLORS.indigo100,
    });
  }

  // 2. KPI BARS + RADAR CHART SECTION (y = 100..236)
  canvas.rect(margin, 100, contentW, 134, {
    fill: COLORS.slate50,
    stroke: COLORS.slate200,
    lineWidth: 0.7,
  });

  canvas.text('INDICADORES CLAVE DE ADECUACIÓN', margin + 12, 116, {
    font: 'F2',
    size: 8.5,
    color: COLORS.slate800,
  });

  const minYearsReq = job.structured_profile?.experienceRequirements?.minYears || 2;
  const expPct = Math.min(
    100,
    Math.round((Number(candidate.relevant_experience || 0) / Math.max(1, minYearsReq)) * 100)
  );
  const nicePct = computeNiceToHavePct(candidate, job);
  const fifthAxisVal =
    linkedAudio?.status === 'completed' && typeof linkedAudio.interview_score === 'number'
      ? linkedAudio.interview_score
      : Number(candidate.score);
  const fifthAxisLabel =
    linkedAudio?.status === 'completed' ? 'Entrevista STAR' : 'Ajuste Global';

  const kpis = [
    {
      label: 'Cobertura Must-Have',
      valText: `${candidate.must_have_coverage}%`,
      pct: Number(candidate.must_have_coverage),
      color: COLORS.emerald500,
    },
    {
      label: `Experiencia Relevante (Mín. ${minYearsReq}a)`,
      valText: `${candidate.relevant_experience} años`,
      pct: expPct,
      color: COLORS.indigo600,
    },
    {
      label: `Estabilidad (${stability.level})`,
      valText: `${stability.score}/100`,
      pct: stability.score,
      color:
        stability.level === 'Saltos Frecuentes' ? COLORS.rose500 : COLORS.emerald500,
    },
    {
      label:
        linkedAudio?.status === 'completed'
          ? 'Entrevista Competencias (Audio)'
          : 'Requisitos Deseables (Nice-to-Have)',
      valText:
        linkedAudio?.status === 'completed'
          ? `${linkedAudio.interview_score}/100`
          : `${nicePct}%`,
      pct: linkedAudio?.status === 'completed' ? fifthAxisVal : nicePct,
      color: COLORS.amber500,
    },
  ];

  let barY = 130;
  const barW = 265;
  for (const kpi of kpis) {
    canvas.text(kpi.label, margin + 12, barY, { font: 'F1', size: 7.5, color: COLORS.slate600 });
    canvas.text(kpi.valText, margin + 12 + barW - 42, barY, {
      font: 'F2',
      size: 7.5,
      color: COLORS.slate900,
    });
    canvas.rect(margin + 12, barY + 4, barW, 6.5, { fill: COLORS.slate200 });
    const fillW = Math.max(3, (Math.min(100, Math.max(0, kpi.pct)) / 100) * barW);
    canvas.rect(margin + 12, barY + 4, fillW, 6.5, { fill: kpi.color });
    barY += 24;
  }

  // Right side: 5-axis Radar Chart
  drawCompetencyRadarChart(canvas, PAGE_W - margin - 115, 171, 44, [
    { label: 'Must-Have', value: Number(candidate.must_have_coverage) },
    { label: 'Experiencia', value: expPct },
    { label: 'Estabilidad', value: stability.score },
    { label: 'Deseables', value: nicePct },
    { label: fifthAxisLabel, value: fifthAxisVal },
  ]);

  // 3. EXECUTIVE RATIONALE CALLOUT (y = 242..298)
  canvas.rect(margin, 242, contentW, 54, {
    fill: COLORS.amber50,
    stroke: COLORS.amber500,
    lineWidth: 0.6,
  });
  canvas.text('DICTAMEN EJECUTIVO Y RAZÓN DE POSICIONAMIENTO', margin + 10, 255, {
    font: 'F2',
    size: 8,
    color: COLORS.amber700,
  });
  const rationaleText =
    candidate.reason_for_rank ||
    `Candidato evaluado con puntaje determinista ${candidate.score}/100 (${candidate.must_have_coverage}% de requisitos obligatorios verificados y ${candidate.relevant_experience} años de experiencia relevante).`;
  const rationaleLines = wrapLines(rationaleText, 102, 3);
  rationaleLines.forEach((line, i) => {
    canvas.text(line, margin + 10, 268 + i * 10.5, {
      font: 'F1',
      size: 7.8,
      color: COLORS.slate800,
    });
  });

  // 4. TWO-COLUMN STRENGTHS & GAPS (y = 304..438)
  const colGap = 12;
  const halfW = (contentW - colGap) / 2;

  canvas.rect(margin, 304, halfW, 132, {
    fill: COLORS.emerald50,
    stroke: COLORS.emerald500,
    lineWidth: 0.5,
  });
  canvas.text('+ FORTALEZAS DEMOSTRADAS EN CV', margin + 10, 318, {
    font: 'F2',
    size: 8,
    color: COLORS.emerald700,
  });

  const strengths = (evalResult?.strengths || []).slice(0, 4);
  let sy = 332;
  if (strengths.length === 0) {
    canvas.text('Sin fortalezas específicas registradas.', margin + 10, sy, {
      font: 'F3',
      size: 7.5,
      color: COLORS.slate600,
    });
  } else {
    for (const s of strengths) {
      const lines = wrapLines(`• ${s}`, 48, 2);
      for (const l of lines) {
        if (sy > 428) break;
        canvas.text(l, margin + 10, sy, { font: 'F1', size: 7.5, color: COLORS.slate800 });
        sy += 10;
      }
      sy += 3;
    }
  }

  const rightColX = margin + halfW + colGap;
  canvas.rect(rightColX, 304, halfW, 132, {
    fill: COLORS.rose50,
    stroke: COLORS.rose500,
    lineWidth: 0.5,
  });
  canvas.text('! BRECHAS Y PUNTOS NO EVIDENCIADOS', rightColX + 10, 318, {
    font: 'F2',
    size: 8,
    color: COLORS.rose700,
  });

  const combinedGaps = [
    ...(evalResult?.gaps || []),
    ...(evalResult?.notEvidenced || []).map((n) => `No evidenciado: ${n}`),
  ].slice(0, 4);

  let gy = 332;
  if (combinedGaps.length === 0) {
    canvas.text('No se detectaron brechas críticas documentales.', rightColX + 10, gy, {
      font: 'F3',
      size: 7.5,
      color: COLORS.slate600,
    });
  } else {
    for (const g of combinedGaps) {
      const lines = wrapLines(`• ${g}`, 48, 2);
      for (const l of lines) {
        if (gy > 428) break;
        canvas.text(l, rightColX + 10, gy, { font: 'F1', size: 7.5, color: COLORS.slate800 });
        gy += 10;
      }
      gy += 3;
    }
  }

  // 5. MUST-HAVE MATRIX + STABILITY & AUDIO 360 SUMMARY (y = 444..604)
  canvas.rect(margin, 444, halfW, 158, {
    fill: COLORS.white,
    stroke: COLORS.slate200,
    lineWidth: 0.6,
  });
  canvas.text('MATRIZ DE REQUISITOS PRINCIPALES', margin + 10, 458, {
    font: 'F2',
    size: 8,
    color: COLORS.slate800,
  });

  const criteriaToDisplay = (evalResult?.criteria || []).slice(0, 6);
  let cy = 474;
  if (criteriaToDisplay.length === 0) {
    canvas.text('Sin desglose individual de criterios.', margin + 10, cy, {
      font: 'F3',
      size: 7.5,
      color: COLORS.slate400,
    });
  } else {
    for (const c of criteriaToDisplay) {
      const meta = resolveCriterionMeta(c.criterionId, job.structured_profile);
      const statusMap: Record<MatchStatus, { label: string; color: RGB }> = {
        VERIFIED_MATCH: { label: 'VERIFICADO', color: COLORS.emerald700 },
        PARTIAL_MATCH: { label: 'PARCIAL', color: COLORS.amber700 },
        RELATED_MATCH: { label: 'RELACIONADO', color: COLORS.indigo600 },
        NOT_EVIDENCED: { label: 'NO EVID.', color: COLORS.slate600 },
        CONTRADICTED: { label: 'CONTRADICHO', color: COLORS.rose700 },
      };
      const st = statusMap[c.status] || statusMap.NOT_EVIDENCED;
      canvas.text(`• ${meta.label.slice(0, 30)}`, margin + 10, cy, {
        font: 'F1',
        size: 7.5,
        color: COLORS.slate800,
      });
      canvas.text(st.label, margin + halfW - 64, cy, {
        font: 'F2',
        size: 7,
        color: st.color,
      });
      cy += 20;
    }
  }

  // Right Box: Career Stability + Linked Audio Summary
  canvas.rect(rightColX, 444, halfW, 158, {
    fill: COLORS.white,
    stroke: COLORS.slate200,
    lineWidth: 0.6,
  });
  canvas.text('TRAYECTORIA & EVALUACIÓN ENTREVISTA 360°', rightColX + 10, 458, {
    font: 'F2',
    size: 8,
    color: COLORS.slate800,
  });

  canvas.text(
    `Permanencia prom.: ${stability.averageTenureYears} años  |  Saltos <1a: ${stability.shortTenureCount}`,
    rightColX + 10,
    473,
    { font: 'F2', size: 7.4, color: COLORS.slate600 }
  );
  const stabLines = wrapLines(stability.summary, 48, 2);
  stabLines.forEach((l, idx) => {
    canvas.text(l, rightColX + 10, 485 + idx * 9.5, {
      font: 'F1',
      size: 7.2,
      color: COLORS.slate600,
    });
  });

  canvas.line(rightColX + 10, 509, rightColX + halfW - 10, 509, COLORS.slate200, 0.5);

  if (linkedAudio && linkedAudio.status === 'completed') {
    canvas.text(
      `ENTREVISTA STAR VINCULADA: ${linkedAudio.interview_score ?? 0}/100 pts`,
      rightColX + 10,
      522,
      { font: 'F2', size: 7.8, color: COLORS.indigo600 }
    );
    if (linkedAudio.recomendacion) {
      canvas.text(`Recomendación: ${linkedAudio.recomendacion.slice(0, 44)}`, rightColX + 10, 534, {
        font: 'F2',
        size: 7.3,
        color: COLORS.emerald700,
      });
    }
    const audioLines = wrapLines(
      linkedAudio.resumen_ejecutivo || 'Entrevista por competencias completada.',
      48,
      5
    );
    audioLines.forEach((l, idx) => {
      canvas.text(l, rightColX + 10, 547 + idx * 9.5, {
        font: 'F1',
        size: 7.2,
        color: COLORS.slate800,
      });
    });
  } else {
    canvas.text('ENTREVISTA DE AUDIO (STAR): Pendiente / No vinculada', rightColX + 10, 524, {
      font: 'F2',
      size: 7.5,
      color: COLORS.slate400,
    });
    const skillsText =
      (profile?.technicalSkills || []).slice(0, 10).join(', ') || 'Sin skills listadas';
    canvas.text('Stack Técnico Detectado:', rightColX + 10, 542, {
      font: 'F2',
      size: 7.4,
      color: COLORS.slate800,
    });
    wrapLines(skillsText, 48, 4).forEach((l, idx) => {
      canvas.text(l, rightColX + 10, 554 + idx * 9.5, {
        font: 'F1',
        size: 7.2,
        color: COLORS.slate600,
      });
    });
  }

  // 6. SUGGESTED INTERVIEW GUIDE QUESTIONS (y = 610..792)
  canvas.rect(margin, 610, contentW, 182, {
    fill: COLORS.indigo50,
    stroke: COLORS.indigo100,
    lineWidth: 0.7,
  });
  canvas.text(
    'GUÍA DE PREGUNTAS SUGERIDAS PARA ENTREVISTA (SEGÚN BRECHAS DETECTADAS)',
    margin + 10,
    624,
    { font: 'F2', size: 8, color: COLORS.indigo600 }
  );

  const topQuestions = (guide?.questions || []).slice(0, 3);
  let qy = 639;
  for (let i = 0; i < topQuestions.length; i++) {
    const q = topQuestions[i];
    canvas.text(`${i + 1}. [${q.targetGap.slice(0, 68)}]`, margin + 10, qy, {
      font: 'F2',
      size: 7.4,
      color: COLORS.slate900,
    });
    qy += 10.5;
    const qLines = wrapLines(`"${q.question}"`, 104, 2);
    for (const ql of qLines) {
      canvas.text(ql, margin + 16, qy, { font: 'F3', size: 7.3, color: COLORS.slate800 });
      qy += 9.5;
    }
    const lookLines = wrapLines(`Qué validar: ${q.whatToLookFor}`, 104, 1);
    if (lookLines[0]) {
      canvas.text(lookLines[0], margin + 16, qy, {
        font: 'F1',
        size: 6.9,
        color: COLORS.slate600,
      });
      qy += 13;
    }
  }

  // 7. CORPORATE FOOTER
  canvas.line(margin, 804, PAGE_W - margin, 804, COLORS.slate200, 0.6);
  canvas.text(
    'Informe confidencial generado por Analizador y Ranking IA de CVs  •  Evaluación basada en evidencia verificable',
    margin,
    818,
    { font: 'F1', size: 7, color: COLORS.slate400 }
  );
  canvas.text(`Pág. ${pageNumber} / ${totalPages}`, PAGE_W - margin - 48, 818, {
    font: 'F2',
    size: 7,
    color: COLORS.slate600,
  });

  return canvas;
}

function renderExecutiveSummaryCoverCanvas(params: {
  job: JobRecord;
  items: OnePagerCandidateInput[];
  totalPages: number;
}): PdfPageCanvas {
  const { job, items, totalPages } = params;
  const canvas = new PdfPageCanvas();
  const margin = 32;
  const contentW = PAGE_W - margin * 2;

  canvas.rect(0, 0, PAGE_W, 96, { fill: COLORS.navy950 });
  canvas.rect(0, 96, PAGE_W, 4, { fill: COLORS.indigo600 });

  canvas.text('REPORTE EJECUTIVO CONSOLIDADO DE SELECCIÓN', margin, 28, {
    font: 'F2',
    size: 9,
    color: COLORS.indigo100,
  });
  canvas.text(job.title.slice(0, 50), margin, 52, {
    font: 'F2',
    size: 18,
    color: COLORS.white,
  });
  canvas.text(
    `Top ${items.length} Candidatos Finalistas  •  Generado el ${new Date().toLocaleDateString('es-CL')}`,
    margin,
    74,
    { font: 'F1', size: 9, color: COLORS.slate200 }
  );

  // Job Requirements Summary Box
  canvas.rect(margin, 114, contentW, 74, {
    fill: COLORS.slate50,
    stroke: COLORS.slate200,
    lineWidth: 0.7,
  });
  canvas.text('PERFIL ESTRUCTURADO DEL CARGO', margin + 12, 130, {
    font: 'F2',
    size: 8.5,
    color: COLORS.slate800,
  });
  const mustLabels =
    (job.structured_profile?.mustHave || []).map((m) => m.label).join(', ') || 'No especificados';
  const expReq = job.structured_profile?.experienceRequirements?.minYears || 0;
  wrapLines(`Requisitos Obligatorios (Must-Have): ${mustLabels}`, 98, 2).forEach((l, idx) => {
    canvas.text(l, margin + 12, 145 + idx * 11, {
      font: 'F1',
      size: 7.8,
      color: COLORS.slate600,
    });
  });
  canvas.text(`Experiencia mínima exigida: ${expReq} años`, margin + 12, 174, {
    font: 'F2',
    size: 7.8,
    color: COLORS.indigo600,
  });

  // Comparative Table
  canvas.text('TABLA COMPARATIVA DE FINALISTAS', margin, 210, {
    font: 'F2',
    size: 9.5,
    color: COLORS.slate900,
  });

  const tableTop = 220;
  canvas.rect(margin, tableTop, contentW, 22, { fill: COLORS.navy950 });
  const cols = [
    { label: '#', x: margin + 8 },
    { label: 'Candidato / Cargo Actual', x: margin + 32 },
    { label: 'Score CV', x: margin + 235 },
    { label: 'Audio / 360°', x: margin + 290 },
    { label: 'Must-Have', x: margin + 360 },
    { label: 'Exp.', x: margin + 420 },
    { label: 'Estabilidad', x: margin + 462 },
  ];
  for (const col of cols) {
    canvas.text(col.label, col.x, tableTop + 14, { font: 'F2', size: 7.5, color: COLORS.white });
  }

  let rowY = tableTop + 22;
  items.slice(0, 15).forEach((it, idx) => {
    const c = it.candidate;
    const p = c.candidate_profile;
    const stab =
      c.stability_analysis ||
      analyzeCareerStability(p?.experience || [], p?.totalExperienceYears);
    const comb =
      it.linkedAudio?.status === 'completed'
        ? computeCombined360Score(Number(c.score), it.linkedAudio.interview_score)
        : null;

    canvas.rect(margin, rowY, contentW, 34, {
      fill: idx % 2 === 0 ? COLORS.white : COLORS.slate50,
      stroke: COLORS.slate200,
      lineWidth: 0.4,
    });

    canvas.text(`#${c.rank || idx + 1}`, margin + 8, rowY + 15, {
      font: 'F2',
      size: 8,
      color: COLORS.indigo600,
    });
    canvas.text((p?.fullName || 'Candidato').slice(0, 34), margin + 32, rowY + 14, {
      font: 'F2',
      size: 8,
      color: COLORS.slate900,
    });
    canvas.text((p?.currentRole || 'Sin cargo').slice(0, 38), margin + 32, rowY + 25, {
      font: 'F1',
      size: 6.8,
      color: COLORS.slate600,
    });

    canvas.text(`${c.score}/100`, margin + 235, rowY + 19, {
      font: 'F2',
      size: 8,
      color: COLORS.slate900,
    });
    canvas.text(
      comb !== null ? `${comb} (A:${it.linkedAudio?.interview_score})` : '—',
      margin + 290,
      rowY + 19,
      { font: 'F2', size: 7.5, color: comb !== null ? COLORS.indigo600 : COLORS.slate400 }
    );
    canvas.text(`${c.must_have_coverage}%`, margin + 360, rowY + 19, {
      font: 'F2',
      size: 8,
      color: COLORS.emerald700,
    });
    canvas.text(`${c.relevant_experience}a`, margin + 420, rowY + 19, {
      font: 'F1',
      size: 8,
      color: COLORS.slate800,
    });
    canvas.text(
      stab.level === 'Alta Estabilidad'
        ? 'Alta'
        : stab.level === 'Saltos Frecuentes'
        ? 'Saltos'
        : 'Media',
      margin + 462,
      rowY + 19,
      {
        font: 'F2',
        size: 7.5,
        color:
          stab.level === 'Alta Estabilidad'
            ? COLORS.emerald700
            : stab.level === 'Saltos Frecuentes'
            ? COLORS.rose700
            : COLORS.amber700,
      }
    );

    rowY += 34;
  });

  canvas.line(margin, 804, PAGE_W - margin, 804, COLORS.slate200, 0.6);
  canvas.text(
    'Informe Ejecutivo Consolidado  •  Las páginas siguientes detallan el One-Pager individual de cada finalista.',
    margin,
    818,
    { font: 'F1', size: 7, color: COLORS.slate400 }
  );
  canvas.text(`Pág. 1 / ${totalPages}`, PAGE_W - margin - 48, 818, {
    font: 'F2',
    size: 7,
    color: COLORS.slate600,
  });

  return canvas;
}

/**
 * Generates a single-page corporate Executive PDF (One-Pager) for one candidate
 */
export function generateCandidateOnePagerPdf(params: {
  job: JobRecord;
  candidate: CandidateAnalysisRecord;
  linkedAudio?: LinkedAudioSummary | null;
  interviewGuide?: CandidateInterviewGuide | null;
}): Buffer {
  const { job, candidate, linkedAudio, interviewGuide } = params;
  const page = renderCandidateOnePagerCanvas({
    job,
    item: { candidate, linkedAudio, interviewGuide },
    pageNumber: 1,
    totalPages: 1,
  });

  const name = candidate.candidate_profile?.fullName || 'Candidato';
  return compilePdfDocument([page], `Informe Ejecutivo - ${name} - ${job.title}`);
}

/**
 * Generates a consolidated Executive PDF containing a Comparative Cover + Individual One-Pagers
 */
export function generateTopCandidatesExecutivePdf(params: {
  job: JobRecord;
  items: OnePagerCandidateInput[];
}): Buffer {
  const { job, items } = params;
  if (items.length === 0) {
    const emptyCanvas = new PdfPageCanvas();
    emptyCanvas.text('Sin candidatos analizados para exportar.', 40, 80, {
      font: 'F2',
      size: 12,
      color: COLORS.slate800,
    });
    return compilePdfDocument([emptyCanvas], `Informe Ejecutivo - ${job.title}`);
  }

  const totalPages = 1 + items.length;
  const pages: PdfPageCanvas[] = [
    renderExecutiveSummaryCoverCanvas({ job, items, totalPages }),
  ];

  items.forEach((item, idx) => {
    pages.push(
      renderCandidateOnePagerCanvas({
        job,
        item,
        pageNumber: idx + 2,
        totalPages,
      })
    );
  });

  return compilePdfDocument(pages, `Informe Ejecutivo Finalistas - ${job.title}`);
}
