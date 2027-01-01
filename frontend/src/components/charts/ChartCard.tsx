import type { ReactNode } from 'react';
import { formatWholeRupees } from '../../utils/format';
import { Sheet } from '../ui/Card';

/** A colour stands for the same thing on every page (see styles/tokens.css). */
export const CHART_COLORS = {
  sales: 'var(--chart-1)',
  purchases: 'var(--chart-2)',
  expenses: 'var(--chart-3)',
  profit: 'var(--chart-4)',
  dues: 'var(--chart-5)',
  stock: 'var(--chart-5)',
  grid: 'var(--chart-grid)',
  axis: 'var(--color-text-secondary)',
};

/** A chart on its own sheet, with something to read while it loads or when it is empty. */
export function ChartCard({
  title,
  note,
  isLoading = false,
  isEmpty = false,
  emptyMessage = 'Nothing was recorded in this period.',
  action,
  className,
  children,
}: {
  title: string;
  note?: string;
  isLoading?: boolean;
  isEmpty?: boolean;
  emptyMessage?: string;
  action?: ReactNode;
  className?: string;
  children: ReactNode;
}) {
  return (
    <Sheet title={title} action={action} className={className}>
      {isLoading ? (
        <div className="p-4">
          <p className="sr-only">Loading…</p>
          <div className="h-40 lf-skeleton" />
        </div>
      ) : isEmpty ? (
        <p className="px-4 py-6 text-sm text-ink-secondary">{emptyMessage}</p>
      ) : (
        <div className="lf-fade-in">
          {note && <p className="px-4 pt-3 text-sm text-ink-secondary">{note}</p>}
          {children}
        </div>
      )}
    </Sheet>
  );
}

/** Names with an amount and a thin bar each. */
export function BarList({
  items,
  color,
  format,
}: {
  items: Array<{ label: string; value: number; note?: string }>;
  color: string;
  format: (value: number) => string;
}) {
  const top = Math.max(...items.map((i) => i.value), 1);
  return (
    <ul className="px-4 py-3 space-y-3">
      {items.map((item, i) => (
        <li key={`${item.label}-${i}`}>
          <span className="flex justify-between gap-3 text-sm">
            <span className="min-w-0 truncate text-ink">
              {item.label}
              {item.note && <span className="text-ink-secondary">, {item.note}</span>}
            </span>
            <span className="shrink-0 font-semibold text-ink">{format(item.value)}</span>
          </span>
          <span
            className="mt-1 block h-2 rounded-r"
            style={{
              width: `${(Math.max(item.value, 0) / top) * 100}%`,
              minWidth: item.value > 0 ? 2 : 0,
              backgroundColor: color,
            }}
          />
        </li>
      ))}
    </ul>
  );
}

/** Legend words stay in the text colour; the mark beside them carries the series colour. */
export const legendText = (name: string) => <span className="text-sm text-ink-secondary">{name}</span>;

export function ChartTooltip({
  active,
  payload,
  label,
}: {
  active?: boolean;
  payload?: Array<{ name?: string; value?: number | string; color?: string }>;
  label?: string;
}) {
  if (!active || !payload || payload.length === 0) return null;

  return (
    <div className="bg-surface border border-line-strong rounded-md px-3 py-2 shadow-modal text-sm">
      {label && <p className="font-semibold text-ink mb-1">{label}</p>}
      {payload.map((entry) => (
        <p key={entry.name} className="flex items-center justify-between gap-4 text-ink-secondary">
          <span className="flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-sm" style={{ backgroundColor: entry.color }} />
            {entry.name}
          </span>
          <span className="font-semibold text-ink">{formatWholeRupees(entry.value)}</span>
        </p>
      ))}
    </div>
  );
}
