import { ChevronDown } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { findPlace, type AreaLink } from '../../config/appNavigation';
import { useDismiss } from '../../hooks/useDismiss';
import { useWorkAreas } from '../../hooks/useWorkAreas';

const linkClass = (active: boolean) =>
  `h-12 px-3.5 inline-flex items-center border-b-2 text-sm font-medium whitespace-nowrap transition-colors focus-visible:outline-offset-[-3px] ${
    active ? 'border-accent-ink text-brand' : 'border-transparent text-ink-secondary hover:text-brand hover:border-line-strong'
  }`;

/** Second row: the pages of the work area that is open. */
export function AreaStrip() {
  const { pathname } = useLocation();
  const areas = useWorkAreas();
  const place = findPlace(pathname);
  const links = areas.find((a) => a.id === place.area.id)?.links ?? [];
  const [moreOpen, setMoreOpen] = useState(false);
  const moreRef = useRef<HTMLDivElement>(null);
  const activeRef = useRef<HTMLAnchorElement>(null);
  useDismiss(moreRef, moreOpen, () => setMoreOpen(false));

  // On a phone the row scrolls sideways; keep the current page in view.
  useEffect(() => {
    activeRef.current?.scrollIntoView?.({ block: 'nearest', inline: 'center' });
  }, [pathname]);

  const everyday = links.filter((l) => !l.more);
  const rest = links.filter((l) => l.more);
  // A page opened from "More" joins the row, so the row always shows where you are.
  const extra = rest.find((l) => l.to === place.link?.to);

  const row = (items: AreaLink[], className = '') =>
    items.map((l) => {
      const active = l.to === place.link?.to;
      return (
        <Link
          key={l.to}
          to={l.to}
          ref={active ? activeRef : undefined}
          aria-current={active ? 'page' : undefined}
          title={l.hint}
          className={`${linkClass(active)} ${className}`}
        >
          {l.label}
        </Link>
      );
    });

  return (
    <nav aria-label={`${place.area.label} pages`} className="bg-surface border-b border-line no-print">
      <div className="max-w-[1440px] mx-auto px-1 sm:px-3 flex">
        <div className="flex overflow-x-auto lg:overflow-visible [scrollbar-width:none]">
          {row(everyday)}
          {extra && row([extra], 'hidden lg:inline-flex')}
          {/* Phones have room to scroll, so nothing needs to hide behind "More" there. */}
          {row(rest, 'lg:hidden')}
        </div>
        {rest.length > 0 && (
          <div ref={moreRef} className="relative hidden lg:block">
            <button
              type="button"
              aria-haspopup="menu"
              aria-expanded={moreOpen}
              onClick={() => setMoreOpen((o) => !o)}
              className={`${linkClass(false)} gap-1`}
            >
              More
              <ChevronDown className="h-4 w-4" strokeWidth={1.75} />
            </button>
            {moreOpen && (
              <div
                role="menu"
                aria-label={`More ${place.area.label} pages`}
                className="absolute right-0 xl:right-auto xl:left-0 top-full z-50 w-[620px] py-2 grid grid-cols-2 bg-surface-elevated border border-line rounded-b-md shadow-modal lf-pop-in"
              >
                {rest.map((l) => (
                  <Link
                    key={l.to}
                    to={l.to}
                    role="menuitem"
                    onClick={() => setMoreOpen(false)}
                    className="flex gap-3 px-4 py-2.5 text-ink hover:bg-brand-light transition-colors focus-visible:outline-offset-[-2px]"
                  >
                    <l.icon className="h-5 w-5 mt-0.5 shrink-0 text-accent-ink" strokeWidth={2} />
                    <span>
                      <span className="block text-sm font-semibold">{l.label}</span>
                      <span className="block text-xs text-ink-secondary">{l.hint}</span>
                    </span>
                  </Link>
                ))}
              </div>
            )}
          </div>
        )}
      </div>
    </nav>
  );
}
