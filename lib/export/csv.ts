import { CandidateAnalysisRecord, DocumentRecord } from '../db/types';

const FORMULA_PREFIX_REGEX = /^[=+\-@\t\r]/;
const PURE_NUMBER_REGEX = /^[+-]?\d+(?:\.\d+)?%?$/;

export function escapeCsvField(val: unknown): string {
  if (val === null || val === undefined) return '""';
  let str = String(val);
  // Neutralize spreadsheet formula injection (=, +, -, @, tab, CR) while preserving pure numeric cells
  if (FORMULA_PREFIX_REGEX.test(str) && !PURE_NUMBER_REGEX.test(str.trim())) {
    str = `'${str}`;
  }
  const escaped = str.replace(/"/g, '""');
  return `"${escaped}"`;
}

export function generateRankingCsv(
  rankedCandidates: Array<{
    analysis: CandidateAnalysisRecord;
    document?: DocumentRecord;
  }>
): string {
  const headers = [
    'Ranking',
    'Nombre',
    'Puntaje',
    'Cobertura Requisitos Obligatorios (%)',
    'Años Experiencia Relevante',
    'Fortalezas',
    'Brechas',
    'No Evidenciado',
    'Razón de Ranking',
    'Archivo Original',
    'Archivo Normalizado',
  ];

  const rows = rankedCandidates.map(({ analysis, document }) => {
    const profile = analysis.candidate_profile;
    const evalResult = analysis.criterion_evaluation;

    return [
      analysis.rank || '',
      profile.fullName || 'Candidato sin nombre',
      Number(analysis.score || 0).toFixed(1),
      `${Number(analysis.must_have_coverage || 0).toFixed(1)}%`,
      Number(analysis.relevant_experience || 0).toFixed(1),
      (evalResult.strengths || []).join(' | '),
      (evalResult.gaps || []).join(' | '),
      (evalResult.notEvidenced || []).join(' | '),
      analysis.reason_for_rank || '',
      document?.original_filename || '',
      document?.normalized_filename || '',
    ]
      .map(escapeCsvField)
      .join(',');
  });

  // UTF-8 BOM so Excel opens with proper accent encoding
  return '\uFEFF' + [headers.join(','), ...rows].join('\n');
}
