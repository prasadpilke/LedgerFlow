import type { StockUnits } from '../utils/stockUnits';

/**
 * The unit of a bill line, under its quantity. When the product is also sold in pieces, people pick
 * the full unit or the piece; otherwise the unit is just written there.
 */
export function UnitChoice({
  item,
  unit,
  loose,
  onChange,
  itemLabel,
}: {
  item: StockUnits | undefined;
  /** Shown when the product has one unit, or is not known any more. */
  unit: string;
  loose: boolean;
  onChange: (loose: boolean) => void;
  itemLabel: string;
}) {
  if (!item?.looseUnitShortName || !item.piecesPerUnit) {
    return unit ? <p className="mt-1 text-xs text-ink-secondary">{unit}</p> : null;
  }
  return (
    <div role="radiogroup" aria-label={`Unit for ${itemLabel}`} className="mt-1 flex overflow-hidden rounded border border-line-strong">
      {[
        { value: false, label: item.unitShortName },
        { value: true, label: item.looseUnitShortName },
      ].map((o) => (
        <button
          key={o.label}
          type="button"
          role="radio"
          aria-checked={o.value === loose}
          onClick={() => o.value !== loose && onChange(o.value)}
          className={`h-7 flex-1 border-l border-line-strong px-1.5 text-xs font-semibold first:border-l-0 focus-visible:outline-offset-[-2px] ${
            o.value === loose ? 'bg-brand text-brand-on' : 'bg-surface text-ink hover:bg-brand-light'
          }`}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}
