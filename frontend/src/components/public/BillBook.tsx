import { Minus, Plus } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { formatCurrency } from '../../utils/format';

/** A made-up bill. The sums follow the same rules as the app: GST on top, split in two within a state. */
const ITEMS = [
  { name: 'PVC pipe, 1 inch', rate: 210, stock: 64, reorderAt: 45 },
  { name: 'White paint, 10 litre', rate: 1850, stock: 9, reorderAt: 6 },
];
const HALF_GST = 0.09;
const OWED_BEFORE = 4200;
const GST_BEFORE = 18240;

/** Fades in again whenever its text changes, like ink arriving on a carbon copy. */
function Ink({ children, className = '' }: { children: string | number; className?: string }) {
  return (
    <span key={children} className={`lf-ink whitespace-nowrap ${className}`}>
      {children}
    </span>
  );
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <p className="flex items-baseline justify-between gap-4 text-sm">
      <span className="min-w-0">{label}</span>
      {children}
    </p>
  );
}

function Copy({ title, className, children }: { title: string; className: string; children: ReactNode }) {
  return (
    <section className={`bg-brand-light text-ink border border-line px-4 py-3 lg:pl-9 ${className}`}>
      <h3 className="mb-1 font-display text-base font-bold text-brand">{title}</h3>
      {children}
    </section>
  );
}

/** The hero: a bill to play with, and the copies that fill themselves in from it. */
export function BillBook() {
  const [quantities, setQuantities] = useState([12, 2]);
  const lines = ITEMS.map((item, i) => {
    const qty = quantities[i] ?? 0;
    return { ...item, qty, amount: item.rate * qty, left: item.stock - qty };
  });
  const taxable = lines.reduce((sum, l) => sum + l.amount, 0);
  const halfGst = taxable * HALF_GST;
  const total = taxable + halfGst * 2;
  const toBuy = lines.filter((l) => l.left <= l.reorderAt);

  const change = (index: number, by: number) =>
    setQuantities((all) =>
      all.map((q, i) => (i === index ? Math.min(lines[i]!.stock, Math.max(0, q + by)) : q)),
    );

  const stepClass =
    'h-10 w-10 inline-flex items-center justify-center text-ink hover:bg-surface-subtle disabled:opacity-35 focus-visible:outline-offset-[-2px]';

  return (
    <div className="grid lg:grid-cols-[minmax(0,13fr)_minmax(0,10fr)] items-center">
      <div className="relative z-10 bg-surface border border-line-strong shadow-modal">
        <div className="flex items-baseline justify-between gap-3 px-4 sm:px-5 py-3 bg-bar text-bar-on">
          <h2 className="text-lg font-bold text-bar-on">Invoice 108</h2>
          <span className="text-sm">Kulkarni Builders</span>
        </div>

        <ul className="px-4 sm:px-5">
          {lines.map((l, i) => (
            <li key={l.name} className="py-3 border-b border-line grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-1.5">
              <span className="text-base font-semibold text-ink">{l.name}</span>
              <span className="text-right text-base text-ink">
                <Ink>{formatCurrency(l.amount)}</Ink>
              </span>
              <span className="text-sm text-ink-secondary">{formatCurrency(l.rate)} each</span>
              <span className="justify-self-end inline-flex items-center rounded-md border border-line-strong">
                <button type="button" aria-label={`One less ${l.name}`} disabled={l.qty === 0} onClick={() => change(i, -1)} className={stepClass}>
                  <Minus className="h-4 w-4" />
                </button>
                <span className="w-9 text-center text-base font-semibold text-ink">{l.qty}</span>
                <button type="button" aria-label={`One more ${l.name}`} disabled={l.left === 0} onClick={() => change(i, 1)} className={stepClass}>
                  <Plus className="h-4 w-4" />
                </button>
              </span>
            </li>
          ))}
        </ul>

        <div className="px-4 sm:px-5 py-3 space-y-1 text-ink-secondary">
          <Row label="CGST 9%">
            <Ink>{formatCurrency(halfGst)}</Ink>
          </Row>
          <Row label="SGST 9%">
            <Ink>{formatCurrency(halfGst)}</Ink>
          </Row>
          <p className="flex items-baseline justify-between gap-4 !mt-2 pt-2 pb-1.5 border-t border-t-line-strong border-b-[3px] border-double border-b-ink font-display text-xl font-bold text-ink" aria-live="polite">
            <span>Total</span>
            <Ink>{formatCurrency(total)}</Ink>
          </p>
        </div>
        <p className="px-4 sm:px-5 py-2.5 border-t border-line text-sm text-ink-secondary">
          Press + or − and watch the copies fill in.
        </p>
      </div>

      <div className="lg:-ml-5 flex flex-col gap-1.5 pt-1.5 lg:pt-0">
        <Copy title="Stock" className="lg:mr-9">
          {lines.map((l) => (
            <Row key={l.name} label={l.name}>
              <Ink className="font-semibold">{`${l.left} left`}</Ink>
            </Row>
          ))}
        </Copy>
        <Copy title="Buy soon" className="lg:mr-6">
          {toBuy.length === 0 ? (
            <Row label="Nothing yet">{null}</Row>
          ) : (
            toBuy.map((l) => (
              <Row key={l.name} label={l.name}>
                <Ink className="font-semibold">{`reorder at ${l.reorderAt}`}</Ink>
              </Row>
            ))
          )}
        </Copy>
        <Copy title="Kulkarni Builders’ account" className="lg:mr-3">
          <Row label="Owed before">
            <span>{formatCurrency(OWED_BEFORE)}</span>
          </Row>
          <Row label="Owes now">
            <Ink className="font-semibold">{formatCurrency(OWED_BEFORE + total)}</Ink>
          </Row>
        </Copy>
        <Copy title="GST this month" className="">
          <Row label="Collected so far">
            <Ink className="font-semibold">{formatCurrency(GST_BEFORE + halfGst * 2)}</Ink>
          </Row>
        </Copy>
      </div>
    </div>
  );
}
