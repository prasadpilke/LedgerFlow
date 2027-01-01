/** The sheets that hold the content of a page, and lists of facts. */

import React from 'react';
import { ArrowLeft } from 'lucide-react';
import { Link } from 'react-router-dom';

export function Card({
  children,
  className = '',
}: {
  children?: React.ReactNode;
  className?: string;
}) {
  return (
    <div className={`bg-surface border border-line rounded-lg shadow-card ${className}`}>
      {children}
    </div>
  );
}

/** One part of a page: its name, a navy rule, and the content below it. */
export function Sheet({
  title,
  action,
  children,
  className = '',
}: {
  title: string;
  action?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <section className={`min-w-0 ${className}`}>
      <div className="mb-2 flex flex-wrap items-end justify-between gap-x-3">
        <h2 className="text-lg font-bold text-ink">{title}</h2>
        {action}
      </div>
      <div className="bg-surface border border-line border-t-2 border-t-brand rounded-b-lg shadow-card overflow-hidden">{children}</div>
    </section>
  );
}

export interface Total {
  label: string;
  value: string | number;
  note?: React.ReactNode;
  tone?: 'success' | 'warning' | 'error';
}

const TOTAL_TONES = {
  success: 'text-status-successText',
  warning: 'text-status-warningText',
  error: 'text-status-errorText',
};

/** The totals of a page on one ruled strip, like the foot of an account page. `large` is for the overview. */
export function Totals({ items, large = false }: { items: Total[]; large?: boolean }) {
  return (
    <dl className="flex flex-wrap gap-px bg-line border border-line border-t-2 border-t-brand rounded-b-lg shadow-card overflow-hidden">
      {items.map((t) => (
        <div
          key={t.label}
          className={`flex-1 basis-[150px] sm:basis-[190px] bg-surface px-3 sm:px-5 ${large ? 'py-5' : 'py-3.5'}`}
        >
          <dt className="text-sm text-ink-secondary">{t.label}</dt>
          <dd
            className={`font-display font-bold tracking-[-0.01em] break-words ${large ? 'text-xl sm:text-[1.625rem] sm:leading-9 min-[1400px]:text-2xl' : 'text-xl'} ${
              t.tone ? TOTAL_TONES[t.tone] : 'text-ink'
            }`}
          >
            {t.value}
          </dd>
          {t.note && <dd className="text-xs text-ink-secondary">{t.note}</dd>}
        </div>
      ))}
    </dl>
  );
}

/** The sums at the foot of a bill. */
export function Sums({
  rows,
}: {
  rows: Array<{ label: string; value: React.ReactNode; tone?: Total['tone']; total?: boolean }>;
}) {
  return (
    <dl className="w-full max-w-xs ml-auto space-y-1.5 print:space-y-0.5 text-sm print:text-xs break-inside-avoid">
      {rows.map((r) => (
        <div
          key={r.label}
          className={`flex items-center justify-between gap-4 ${
            // Two lines under a total: the old sign of bookkeepers for a finished sum.
            r.total ? 'pt-2 pb-1.5 border-t border-t-line-strong border-b-[3px] border-double border-b-ink text-lg print:text-base font-display font-bold' : ''
          }`}
        >
          <dt className={r.total ? 'text-ink' : 'text-ink-secondary'}>{r.label}</dt>
          <dd className={r.tone ? `font-semibold ${TOTAL_TONES[r.tone]}` : 'text-ink'}>{r.value}</dd>
        </div>
      ))}
    </dl>
  );
}

/** Short facts about one document, such as who it is for and where it stands. */
export function Facts({ items }: { items: Array<{ label: string; value: React.ReactNode }> }) {
  return (
    <dl className="flex flex-wrap gap-x-8 gap-y-3">
      {items.map((f) => (
        <div key={f.label} className="min-w-0 max-w-full [overflow-wrap:anywhere]">
          <dt className="text-sm text-ink-secondary">{f.label}</dt>
          <dd className="font-semibold text-ink break-words">{f.value}</dd>
        </div>
      ))}
    </dl>
  );
}

/** States whose stored code does not say enough by itself. */
const STATUS_WORDS: Record<string, string> = {
  finalized: 'not paid',
  partially_paid: 'partly paid',
  partially_received: 'partly received',
  partially_fulfilled: 'partly billed',
  fulfilled: 'billed',
  partially_applied: 'partly used',
  applied: 'used',
  issued: 'not used yet',
  pending_approval: 'waiting for approval',
  in_process: 'in work',
};

const STAMP_INKS: Array<[ink: string, states: string[]]> = [
  [
    'text-status-successText',
    ['active', 'paid', 'received', 'incoming', 'approved', 'applied', 'fulfilled', 'accepted', 'converted', 'completed', 'confirmed'],
  ],
  [
    'text-status-warningText',
    [
      'finalized',
      'partially_paid',
      'partially_received',
      'partially_fulfilled',
      'partially_applied',
      'pending',
      'pending_approval',
      'submitted',
      'in_transit',
      'dispatched',
      'ordered',
      'sent',
      'issued',
      'open',
      'in_process',
      'low_stock',
      'warning',
    ],
  ],
  [
    'text-status-errorText',
    ['cancelled', 'archived', 'rejected', 'expired', 'error', 'outgoing', 'inactive'],
  ],
];

/** A document's state, like the rubber stamp on a paper bill: green is settled, amber is open, red has ended. */
export function StatusBadge({ status }: { status: string }) {
  const code = status.toLowerCase();
  const ink = STAMP_INKS.find(([, states]) => states.includes(code))?.[0] ?? 'text-ink-secondary';
  return (
    <span
      className={`inline-block px-2 rounded bg-surface text-xs leading-[1.375rem] font-semibold whitespace-nowrap border border-current first-letter:uppercase ${ink}`}
    >
      {STATUS_WORDS[code] ?? status.replace(/_/g, ' ')}
    </span>
  );
}

export function PageHeader({
  title,
  subtitle,
  actions,
  back,
}: {
  title: string;
  subtitle?: string;
  actions?: React.ReactNode;
  /** The list this page was opened from. */
  back?: { to: string; label: string };
}) {
  return (
    <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-3 mb-6">
      <div className="min-w-0">
        {back && (
          <Link
            to={back.to}
            className="no-print inline-flex items-center gap-1 mb-1 text-sm font-medium text-brand hover:underline underline-offset-4"
          >
            <ArrowLeft className="h-4 w-4" strokeWidth={1.75} />
            {back.label}
          </Link>
        )}
        <h1 className="text-2xl font-bold text-ink">{title}</h1>
        {subtitle && <p className="text-base text-ink-secondary mt-1 max-w-[70ch] [overflow-wrap:anywhere]">{subtitle}</p>}
      </div>
      {actions && <div className="flex items-center gap-2 flex-wrap">{actions}</div>}
    </div>
  );
}
