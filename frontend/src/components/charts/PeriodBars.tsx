import { useEffect, useRef, useState } from 'react';
import { formatCurrency, formatShortAmount } from '../../utils/format';

export interface BarSeries {
  label: string;
  color: string;
}

export interface BarPoint {
  /** Under the bars, such as "15" or "Apr" */
  label: string;
  /** In full, such as "Tue, 15 Dec" */
  title: string;
  /** One amount for each series, in the same order */
  values: number[];
}

/** The next round number, so the scale reads ₹50K and not ₹47,312. */
function roundUp(n: number): number {
  const power = 10 ** Math.floor(Math.log10(n));
  return ([1, 2, 5, 10].find((step) => step * power >= n) ?? 10) * power;
}

/**
 * Thin bars side by side for each day or month. The line of amounts above them shows the whole
 * period, or the day being pointed at or tapped.
 */
export function PeriodBars({
  caption,
  series,
  points,
  currency,
}: {
  caption: string;
  series: BarSeries[];
  points: BarPoint[];
  currency: string;
}) {
  const [active, setActive] = useState<number | null>(null);
  const scroller = useRef<HTMLDivElement>(null);

  // On a phone a month is wider than the screen, so start at the latest day.
  useEffect(() => {
    if (scroller.current) scroller.current.scrollLeft = scroller.current.scrollWidth;
  }, [points.length]);

  const top = roundUp(Math.max(...points.flatMap((p) => p.values), 1));
  const shown = active === null ? undefined : points[active];
  const amounts =
    shown?.values ?? series.map((_, i) => points.reduce((sum, p) => sum + (p.values[i] ?? 0), 0));
  const minWidth = points.length * 17;

  return (
    <div className="relative p-4">
      <p className="text-sm text-ink-secondary">{shown?.title ?? caption}</p>
      <ul className="mt-1 flex flex-wrap gap-x-6 gap-y-1">
        {series.map((s, i) => (
          <li key={s.label} className="flex items-baseline gap-2 text-sm text-ink-secondary">
            <span className="h-2.5 w-2.5 rounded-sm" style={{ backgroundColor: s.color }} />
            {s.label}
            <span className="text-base font-semibold text-ink">{formatCurrency(amounts[i], currency)}</span>
          </li>
        ))}
      </ul>

      <div aria-hidden="true" className="mt-5 flex gap-2 text-xs text-ink-muted">
        <div className="h-48 w-12 shrink-0 flex flex-col justify-between text-right">
          <span className="-mt-2.5">{formatShortAmount(top, currency)}</span>
          <span>{formatShortAmount(top / 2, currency)}</span>
          <span className="-mb-2.5">0</span>
        </div>
        <div
          ref={scroller}
          className="flex-1 min-w-0 overflow-x-auto"
          onPointerLeave={(e) => e.pointerType === 'mouse' && setActive(null)}
        >
          <div className="relative h-48 flex" style={{ minWidth }}>
            {['top-0', 'top-1/2', 'bottom-0'].map((at) => (
              <span
                key={at}
                className={`absolute inset-x-0 border-t ${at}`}
                style={{ borderColor: 'var(--chart-grid)' }}
              />
            ))}
            {points.map((p, i) => (
              <div
                key={p.title}
                onPointerEnter={() => setActive(i)}
                className={`relative flex-1 px-0.5 flex items-end justify-center gap-0.5 ${
                  i === active ? 'bg-brand/10' : ''
                }`}
              >
                {p.values.map((v, j) => (
                  <span
                    key={series[j]?.label}
                    className="flex-1 max-w-[14px] rounded-t"
                    style={{
                      height: `${(v / top) * 100}%`,
                      minHeight: v > 0 ? 2 : 0,
                      backgroundColor: series[j]?.color,
                    }}
                  />
                ))}
              </div>
            ))}
          </div>
          <div className="flex pt-1.5" style={{ minWidth }}>
            {points.map((p) => (
              <span key={p.title} className="flex-1 text-center">
                {p.label}
              </span>
            ))}
          </div>
        </div>
      </div>

      <table className="sr-only">
        <caption>{caption}</caption>
        <thead>
          <tr>
            <th scope="col">Date</th>
            {series.map((s) => (
              <th key={s.label} scope="col">
                {s.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {points.map((p) => (
            <tr key={p.title}>
              <th scope="row">{p.title}</th>
              {p.values.map((v, j) => (
                <td key={series[j]?.label}>{formatCurrency(v, currency)}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
