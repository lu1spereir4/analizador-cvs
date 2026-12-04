import { ChevronLeft, ChevronRight, FileCheck2 } from 'lucide-react';
import type { DocumentStatus } from '@/lib/db/types';
import { ORIENTATION_LABELS, SALARY_COMPATIBILITY_LABELS, type ApplicantView } from '@/lib/preselection/types';
import LinkedInProfileLink from './LinkedInProfileLink';
import { bandTone, buttonClass, formatSalaryAmount, formatSalaryContext, orientationTone, pillClass } from './presentation';

const pageSize = 25;
const documentLabels: Record<DocumentStatus, string> = {
  uploaded: 'CV vinculado',
  queued: 'CV en cola',
  processing: 'CV en análisis',
  retrying: 'CV en reintento',
  completed: 'CV analizado',
  needs_review: 'CV por revisar',
  failed: 'Error de análisis',
  duplicate: 'CV duplicado',
};

interface Props {
  rows: ApplicantView[];
  positions: Map<string, number>;
  showSelectionActions: boolean;
  emptyMessage?: string;
  busy: boolean;
  page: number;
  onPage: (value: number) => void;
  onToggle: (id: string) => void;
  onReview: (id: string) => void;
}

export default function ApplicantTable({
  rows, positions, showSelectionActions, emptyMessage, busy, page, onPage, onToggle, onReview,
}: Props) {
  const pageCount = Math.max(1, Math.ceil(rows.length / pageSize));
  const currentPage = Math.min(page, pageCount);
  const start = (currentPage - 1) * pageSize;
  const items = rows.slice(start, start + pageSize);

  if (items.length === 0) return (
    <p className="rounded-lg border border-slate-200 p-4 text-sm text-slate-600">
      {emptyMessage ?? 'Ninguna postulación coincide con estos filtros.'}
    </p>
  );

  return (
    <>
      <div className="relative overflow-x-auto rounded-xl border border-slate-200">
        <table className="w-full min-w-[52rem] table-fixed text-left text-sm">
          <caption className="sr-only">Postulantes del reporte de LinkedIn Recruiter</caption>
          <thead className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
            <tr>
              <th scope="col" className="w-24 px-3 py-2.5">Top</th>
              <th scope="col" className="w-[28%] px-3 py-2.5">Postulante</th>
              <th scope="col" className="w-28 px-3 py-2.5">Ajuste inicial</th>
              <th scope="col" className="w-[21%] px-3 py-2.5">Renta declarada</th>
              <th scope="col" className="w-[27%] px-3 py-2.5">Perfil y evidencia</th>
              <th scope="col" className="w-20 px-3 py-2.5"><span className="sr-only">Revisión</span></th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {items.map((applicant) => {
              const position = positions.get(applicant.id);
              const money = formatSalaryAmount(applicant.effectiveSalary);
              const context = formatSalaryContext(applicant.effectiveSalary);
              return (
                <tr key={applicant.id} className={position ? 'bg-indigo-50/35' : 'hover:bg-slate-50'}>
                  <td className="px-3 py-2.5 align-top">
                    <div className="flex w-fit items-center gap-1.5 text-xs font-bold text-indigo-800 tabular-nums">
                      {showSelectionActions && (
                        <input
                          type="checkbox"
                          checked={Boolean(position)}
                          disabled={busy || !applicant.eligibleForTop}
                          aria-label={`Incluir a ${applicant.name} en el Top`}
                          onChange={() => onToggle(applicant.id)}
                          className="size-4 accent-indigo-600 disabled:cursor-not-allowed"
                        />
                      )}
                      {position ? `#${position}` : null}
                    </div>
                  </td>
                  <td className="px-3 py-2.5 align-top">
                    <p className="break-words text-sm font-bold text-slate-900">{applicant.name}</p>
                    <p className="mt-0.5 line-clamp-2 break-words text-xs text-slate-600">
                      {[applicant.currentRole || applicant.headline, applicant.company].filter(Boolean).join(' · ')}
                    </p>
                    <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1">
                      {position && (applicant.linkedinUrl
                        ? <LinkedInProfileLink href={applicant.linkedinUrl} />
                        : <span className="text-xs text-slate-500">Sin URL directa</span>)}
                      {applicant.documentId && (
                        <span className={`inline-flex items-center gap-1 text-xs font-semibold ${applicant.documentStatus === 'failed' ? 'text-rose-800' : 'text-emerald-800'}`}>
                          <FileCheck2 size={13} strokeWidth={1.75} aria-hidden="true" />
                          {applicant.documentStatus ? documentLabels[applicant.documentStatus] : 'CV vinculado'}
                        </span>
                      )}
                    </div>
                  </td>
                  <td className="px-3 py-2.5 align-top tabular-nums">
                    <p className="font-bold text-slate-900">{applicant.score === null ? 'Pendiente' : `${applicant.score} / 100`}</p>
                    {applicant.criteriaTotal > 0 && (
                      <p className="mt-0.5 text-xs text-slate-500">{applicant.criteriaMatched}/{applicant.criteriaTotal} criterios</p>
                    )}
                  </td>
                  <td className="px-3 py-2.5 align-top">
                    <p className="break-words text-xs font-semibold text-slate-900 tabular-nums">{money || 'Monto por confirmar'}</p>
                    {context && <p className="mt-0.5 text-xs text-slate-600">{context}</p>}
                    <span className={`${pillClass} mt-1 ${bandTone[applicant.compatibility]}`}>
                      {SALARY_COMPATIBILITY_LABELS[applicant.compatibility]}
                    </span>
                  </td>
                  <td className="px-3 py-2.5 align-top">
                    <span className={`${pillClass} ${orientationTone[applicant.orientation]}`}>{ORIENTATION_LABELS[applicant.orientation]}</span>
                    <p className="mt-1 line-clamp-2 break-words text-xs leading-relaxed text-slate-600">{applicant.reason}</p>
                  </td>
                  <td className="px-3 py-2.5 text-right align-top">
                    <button
                      type="button"
                      aria-label={showSelectionActions || applicant.documentId
                        ? `Revisar postulación de ${applicant.name}`
                        : `Vincular CV de ${applicant.name}`}
                      disabled={busy}
                      onClick={() => onReview(applicant.id)}
                      className="rounded text-xs font-bold text-indigo-700 hover:underline"
                    >
                      {showSelectionActions || applicant.documentId ? 'Revisar' : 'Vincular CV'}
                    </button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600 tabular-nums">
        <p>Mostrando {start + 1}–{start + items.length} de {rows.length}</p>
        {pageCount > 1 && (
          <div className="flex items-center gap-2">
            <button type="button" aria-label="Página anterior" onClick={() => onPage(currentPage - 1)}
              disabled={currentPage === 1} className={buttonClass}>
              <ChevronLeft size={15} strokeWidth={1.75} aria-hidden="true" />
            </button>
            <span>{currentPage} / {pageCount}</span>
            <button type="button" aria-label="Página siguiente" onClick={() => onPage(currentPage + 1)}
              disabled={currentPage === pageCount} className={buttonClass}>
              <ChevronRight size={15} strokeWidth={1.75} aria-hidden="true" />
            </button>
          </div>
        )}
      </div>
    </>
  );
}
