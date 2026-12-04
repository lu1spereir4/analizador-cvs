import type { ProfileOrientation, Salary, SalaryBand, SalaryCompatibility, SalaryContext } from '@/lib/preselection/types';

export const panelClass = 'rounded-2xl border border-slate-200/90 bg-white p-5 sm:p-6';
export const inputClass = 'w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus-visible:outline focus-visible:outline-2 focus-visible:outline-indigo-600 disabled:bg-slate-100';
export const labelClass = 'grid content-start gap-1.5 text-xs font-semibold text-slate-700';
export const buttonClass = 'inline-flex min-h-9 items-center justify-center gap-2 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-700 transition hover:bg-slate-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-indigo-600 disabled:cursor-not-allowed disabled:opacity-45';
export const primaryButtonClass = 'inline-flex min-h-9 items-center justify-center gap-2 rounded-lg bg-indigo-600 px-3 py-2 text-xs font-bold text-white transition hover:bg-indigo-700 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-600 disabled:cursor-not-allowed disabled:opacity-45';

export const orientationTone: Record<ProfileOrientation, string> = {
  technical: 'border-indigo-200 bg-indigo-50 text-indigo-800',
  management: 'border-sky-200 bg-sky-50 text-sky-800',
  executive: 'border-violet-200 bg-violet-50 text-violet-800',
  mixed: 'border-slate-200 bg-slate-100 text-slate-700',
  unknown: 'border-slate-200 bg-white text-slate-500',
};

export const bandTone: Record<SalaryCompatibility, string> = {
  compatible: 'border-emerald-200 bg-emerald-50 text-emerald-800',
  overlaps: 'border-amber-200 bg-amber-50 text-amber-800',
  above: 'border-rose-200 bg-rose-50 text-rose-800',
  below: 'border-slate-200 bg-slate-100 text-slate-700',
  unknown: 'border-slate-200 bg-white text-slate-500',
};

export const pillClass = 'inline-flex w-fit items-center rounded-md border px-2 py-0.5 text-[11px] font-semibold';
const moneyFormat = new Intl.NumberFormat('es-CL', { maximumFractionDigits: 2 });

export function formatSalaryAmount(salary: Salary | SalaryBand) {
  if (salary.minimum === null) return null;
  const minimum = moneyFormat.format(salary.minimum);
  const maximum = salary.maximum !== null && salary.maximum !== salary.minimum
    ? moneyFormat.format(salary.maximum)
    : null;
  return [salary.currency, minimum + (maximum ? ` – ${maximum}` : '')].filter(Boolean).join(' ');
}

export function formatSalaryContext(salary: SalaryContext) {
  const period = salary.period === 'monthly' ? 'mensual' : salary.period === 'annual' ? 'anual' : null;
  const basis = salary.basis === 'net' ? 'líquida' : salary.basis === 'gross' ? 'bruta' : null;
  return [period, basis].filter(Boolean).join(' · ');
}

export interface SalaryBandDraft extends SalaryContext {
  minimum: string;
  maximum: string;
}

export const emptySalaryContext: SalaryContext = { currency: null, period: null, basis: null };

export function salaryBandDraft(band: SalaryBand | null | undefined): SalaryBandDraft {
  if (!band) return { ...emptySalaryContext, minimum: '', maximum: '' };
  return { ...band, minimum: String(band.minimum), maximum: String(band.maximum) };
}

export function parseSalaryBand(draft: SalaryBandDraft): SalaryBand | null {
  if (!draft.minimum && !draft.maximum) return null;
  const minimum = Number(draft.minimum || draft.maximum);
  const maximum = Number(draft.maximum || draft.minimum);
  const currency = draft.currency?.trim().toUpperCase();
  if (!Number.isFinite(minimum) || !Number.isFinite(maximum) || minimum <= 0 || maximum < minimum) {
    throw new Error('Ingresa montos positivos y un máximo igual o mayor que el mínimo.');
  }
  if (!currency || !/^[A-Z]{3}$/.test(currency) || !draft.period || !draft.basis) {
    throw new Error('Indica moneda, período y base para comparar la renta.');
  }
  return { minimum, maximum, currency, period: draft.period, basis: draft.basis };
}
