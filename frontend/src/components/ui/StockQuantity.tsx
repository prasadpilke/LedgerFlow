import { useId } from 'react';
import { stockProblem, type StockUnits } from '../../utils/stockUnits';
import { quantityInputProps } from '../../utils/unitPrecision';

/**
 * A stock quantity with its unit beside it. Goods that are also counted in loose pieces get a second
 * box for the pieces. The value is the text of `utils/stockUnits`: "4", or "4+3" for 4 boxes and 3 pieces.
 */
export function StockQuantity({
  label,
  item,
  value,
  onChange,
  allowZero = false,
  required = false,
  showProblem = true,
  description,
  hideLabel = false,
}: {
  label: string;
  item: StockUnits | undefined;
  value: string;
  onChange: (value: string) => void;
  allowZero?: boolean;
  required?: boolean;
  showProblem?: boolean;
  description?: string;
  hideLabel?: boolean;
}) {
  const id = useId();
  const [units = '', pieces = ''] = value.split('+');
  const loose = item?.looseUnitShortName && item.piecesPerUnit ? item.looseUnitShortName : null;
  const problem = showProblem ? stockProblem(value, item, { allowZero }) : null;
  const join = (a: string, b: string) => onChange(b === '' ? a : `${a}+${b}`);

  const box = (part: 'units' | 'pieces', unit: string | undefined) => (
    <div
      className={`flex h-11 min-w-0 flex-1 items-center rounded-md border bg-surface focus-within:border-brand focus-within:ring-[3px] focus-within:ring-brand/25 ${
        problem ? 'border-status-errorText' : 'border-line-strong'
      }`}
    >
      <input
        id={part === 'units' ? id : undefined}
        aria-label={part === 'pieces' || hideLabel ? `${label}, ${unit ?? 'units'}` : undefined}
        className="h-full w-full min-w-0 rounded-md bg-transparent pl-3 pr-1 text-sm text-ink focus:outline-none"
        {...quantityInputProps(unit, { allowZero: allowZero || Boolean(loose) })}
        value={part === 'units' ? units : pieces}
        onChange={(e) => (part === 'units' ? join(e.target.value, pieces) : join(units, e.target.value))}
        required={required && part === 'units' && pieces === ''}
      />
      {unit && <span className="shrink-0 pr-2.5 text-xs font-semibold text-ink-secondary">{unit}</span>}
    </div>
  );

  return (
    <div className="w-full">
      {!hideLabel && (
        <label htmlFor={id} className="mb-1 block text-sm font-semibold text-ink">
          {label}
          {required && <span className="ml-0.5 text-status-errorText">*</span>}
        </label>
      )}
      <div className="flex gap-2">
        {box('units', item?.unitShortName)}
        {loose && box('pieces', loose)}
      </div>
      {problem ? (
        <p className="mt-1 text-xs text-status-errorText">{problem}</p>
      ) : (
        description && <p className="mt-1 text-xs text-ink-secondary">{description}</p>
      )}
    </div>
  );
}
