export type DiscountType = 'percent' | 'amount';

/** Explains why a line discount is not possible, or returns null when it is fine. */
export function discountProblem(type: DiscountType, value: string, gross: number): string | null {
  const discount = Number(value || 0);
  if (discount < 0) return 'Cannot be negative';
  if (type === 'percent') return discount > 100 ? 'At most 100%' : null;
  return discount > gross ? 'More than the item amount' : null;
}

/** Item discount as a percentage or a fixed amount; the button switches between the two. */
export function DiscountInput({
  type,
  value,
  onChange,
  itemLabel,
}: {
  type: DiscountType;
  value: string;
  onChange: (patch: { discountType?: DiscountType; discount?: string }) => void;
  itemLabel: string;
}) {
  const isPercent = type === 'percent';
  return (
    <div className="flex">
      <input
        type="number"
        min="0"
        max={isPercent ? '100' : undefined}
        step="0.01"
        aria-label={`Discount for ${itemLabel}`}
        value={value}
        onChange={(e) => onChange({ discount: e.target.value })}
        className="w-full min-w-0 h-11 px-3 rounded-l-md border border-r-0 border-line-strong bg-surface text-ink text-sm focus:outline-none focus:ring-2 focus:ring-brand/20 focus:border-brand"
      />
      <button
        type="button"
        aria-label={`Discount for ${itemLabel} is in ${isPercent ? 'percent' : 'rupees'}, switch to ${isPercent ? 'rupees' : 'percent'}`}
        title={isPercent ? 'Switch to ₹' : 'Switch to %'}
        onClick={() => onChange({ discountType: isPercent ? 'amount' : 'percent' })}
        className="h-11 w-10 shrink-0 rounded-r-md border border-line-strong bg-surface-subtle text-sm font-semibold text-ink hover:border-brand hover:text-brand"
      >
        {isPercent ? '%' : '₹'}
      </button>
    </div>
  );
}
