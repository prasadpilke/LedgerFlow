import { ArrowRight, CheckCircle2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { HERO_PHRASES } from './content';
import { SectionLabel } from './ui';

const PHRASE_MS = 3300;

export function HeroCopy() {
  const [index, setIndex] = useState(0);
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const paused = hovered || focused;

  useEffect(() => {
    if (paused || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return undefined;
    const timer = window.setTimeout(() => setIndex((i) => (i + 1) % HERO_PHRASES.length), PHRASE_MS);
    return () => window.clearTimeout(timer);
  }, [index, paused]);

  return (
    <div
      className="space-y-6 lg:space-y-7"
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      onFocus={() => setFocused(true)}
      onBlur={() => setFocused(false)}
    >
      <SectionLabel>Inventory, GST Billing &amp; Multi-Warehouse Control</SectionLabel>

      <h1 className="text-3xl sm:text-5xl xl:text-[3.35rem] font-semibold text-ink tracking-tight leading-[1.09]">
        Everything Your Business Needs.
        <span className="sr-only"> {HERO_PHRASES.join(', ')}.</span>
        <span
          aria-hidden="true"
          className="mt-3 grid text-brand text-[1.45rem] sm:text-4xl lg:text-[1.85rem] xl:text-[2.3rem] leading-[1.25]"
        >
          {HERO_PHRASES.map((phrase, i) => (
            <span
              key={phrase}
              data-state={
                i === index ? 'active' : i === (index + HERO_PHRASES.length - 1) % HERO_PHRASES.length ? 'past' : 'next'
              }
              className="lf-phrase [grid-area:1/1]"
            >
              {phrase}
            </span>
          ))}
        </span>
      </h1>

      <p className="text-base sm:text-lg lg:text-[1.1875rem] text-ink-secondary leading-relaxed max-w-xl">
        <span className="font-medium text-ink">Inventory to Invoice.</span> Manage inventory, purchases, billing, GST
        invoices and multi-warehouse operations from one connected ledger.
      </p>

      <div className="flex flex-wrap items-center gap-3.5 pt-1">
        <Link
          to="/login"
          className="inline-flex items-center gap-2 h-12 px-7 rounded-md bg-brand text-brand-on text-sm sm:text-base font-medium hover:bg-brand-hover whitespace-nowrap transition-colors"
        >
          Start Free with Mobile OTP
          <ArrowRight className="lf-arrow h-4 w-4" strokeWidth={1.75} />
        </Link>
        <Link
          to="/features"
          className="inline-flex items-center gap-2 h-12 px-6 rounded-md border border-line-strong bg-surface text-sm sm:text-base font-medium text-ink hover:bg-surface-subtle whitespace-nowrap transition-colors"
        >
          Explore Features
        </Link>
      </div>

      <ul className="pt-4 border-t border-line grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-xs sm:text-sm text-ink-secondary">
        {['Shared org inventory', 'GST & Non-GST invoices', 'Role-scoped team logins'].map((point) => (
          <li key={point} className="flex items-center gap-1.5">
            <CheckCircle2 className="h-4 w-4 text-brand shrink-0" strokeWidth={1.75} />
            {point}
          </li>
        ))}
      </ul>
    </div>
  );
}
