import { useId } from 'react';
import type { SalaryBasis, SalaryContext, SalaryPeriod } from '@/lib/preselection/types';
import { inputClass, labelClass, type SalaryBandDraft } from './presentation';

export function SalaryContextFields({
  value,
  onChange,
  emptyLabel = 'Por confirmar',
}: {
  value: SalaryContext;
  onChange: (value: SalaryContext) => void;
  emptyLabel?: string;
}) {
  const id = useId();
  return (
    <>
      <label className={labelClass}>
        Moneda ISO
        <input
          type="text"
          value={value.currency ?? ''}
          maxLength={3}
          placeholder="CLP"
          className={inputClass}
          onChange={(event) => onChange({ ...value, currency: event.target.value.toUpperCase() || null })}
        />
      </label>
      <div className={labelClass}>
        <label htmlFor={`${id}-period`}>Período</label>
        <select
          id={`${id}-period`}
          value={value.period ?? ''}
          className={inputClass}
          onChange={(event) => onChange({ ...value, period: (event.target.value || null) as SalaryPeriod | null })}
        >
          <option value="">{emptyLabel}</option>
          <option value="monthly">Mensual</option>
          <option value="annual">Anual</option>
        </select>
      </div>
      <div className={labelClass}>
        <label htmlFor={`${id}-basis`}>Base</label>
        <select
          id={`${id}-basis`}
          value={value.basis ?? ''}
          className={inputClass}
          onChange={(event) => onChange({ ...value, basis: (event.target.value || null) as SalaryBasis | null })}
        >
          <option value="">{emptyLabel}</option>
          <option value="net">Líquida</option>
          <option value="gross">Bruta</option>
        </select>
      </div>
    </>
  );
}

export function SalaryBandFields({
  value,
  onChange,
}: {
  value: SalaryBandDraft;
  onChange: (value: SalaryBandDraft) => void;
}) {
  return (
    <>
      <label className={labelClass}>
        Mínimo
        <input
          type="number"
          min={0.01}
          step="any"
          inputMode="decimal"
          value={value.minimum}
          className={`${inputClass} tabular-nums`}
          onChange={(event) => onChange({ ...value, minimum: event.target.value })}
        />
      </label>
      <label className={labelClass}>
        Máximo
        <input
          type="number"
          min={0.01}
          step="any"
          inputMode="decimal"
          value={value.maximum}
          className={`${inputClass} tabular-nums`}
          onChange={(event) => onChange({ ...value, maximum: event.target.value })}
        />
      </label>
      <SalaryContextFields value={value} onChange={(context) => onChange({ ...value, ...context })} />
    </>
  );
}
