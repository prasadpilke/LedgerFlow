import { LogOut, Menu, Plus, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { Link, useLocation } from 'react-router-dom';
import { findPlace } from '../../config/appNavigation';
import { useQuickCreate, useWorkAreas } from '../../hooks/useWorkAreas';
import { useOverlayLayer } from '../ui/Modal';
import { AreaTile } from './AreaTile';
import { QuickCreateSlips } from './QuickCreateMenu';

type Sheet = 'new' | 'menu' | null;

const barItem = 'flex flex-col items-center justify-center gap-0.5 text-xs min-w-0 focus-visible:outline-offset-[-2px]';

/** Phone navigation: the three areas used most, a New button, and a full menu. */
export function MobileNav({ onLogout }: { onLogout: () => void }) {
  const { pathname } = useLocation();
  const areas = useWorkAreas();
  const canCreate = useQuickCreate().length > 0;
  const [sheet, setSheet] = useState<Sheet>(null);
  const zIndex = useOverlayLayer(sheet !== null, () => setSheet(null));
  const currentArea = findPlace(pathname).area.id;

  useEffect(() => setSheet(null), [pathname]);

  // New sits in the middle, with the areas around it.
  const shortcuts = areas.slice(0, canCreate ? 3 : 4);
  const areaButton = (a: (typeof areas)[number]) => (
    <Link
      key={a.id}
      to={a.links[0]!.to}
      aria-current={a.id === currentArea ? 'page' : undefined}
      className={`${barItem} ${a.id === currentArea ? 'text-brand font-bold shadow-[inset_0_3px_0_0_var(--color-accent-ink)]' : 'text-ink-secondary'}`}
    >
      <AreaTile area={a.id} />
      {a.label}
    </Link>
  );

  return (
    <>
      <nav
        aria-label="Main"
        className="lf-phone-nav lg:hidden fixed bottom-0 inset-x-0 z-30 bg-surface border-t border-line-strong no-print pb-[env(safe-area-inset-bottom)]"
      >
        <div className="grid grid-flow-col auto-cols-fr h-[60px]">
          {shortcuts.slice(0, 2).map(areaButton)}
          {canCreate && (
            <button type="button" onClick={() => setSheet('new')} className={`${barItem} text-ink font-semibold`}>
              <span className="h-7 w-10 inline-flex items-center justify-center rounded-md bg-brand text-brand-on">
                <Plus className="h-5 w-5" strokeWidth={2.25} />
              </span>
              New
            </button>
          )}
          {shortcuts.slice(2).map(areaButton)}
          <button type="button" onClick={() => setSheet('menu')} className={`${barItem} text-ink-secondary`}>
            <Menu className="h-5 w-5" strokeWidth={1.75} />
            Menu
          </button>
        </div>
      </nav>

      {sheet &&
        createPortal(
          <div
            style={{ zIndex }}
            role="dialog"
            aria-modal="true"
            aria-label={sheet === 'new' ? 'Create new' : 'All pages'}
            className="lg:hidden fixed inset-0 bg-surface-bg overflow-y-auto lf-fade-in no-print"
          >
            <div className="sticky top-0 z-10 h-14 px-4 flex items-center justify-between bg-bar text-bar-on">
              <span className="text-lg font-semibold">{sheet === 'new' ? 'Create new' : 'All pages'}</span>
              <button
                type="button"
                onClick={() => setSheet(null)}
                aria-label="Close menu"
                className="h-11 w-11 -mr-2 inline-flex items-center justify-center"
              >
                <X className="h-6 w-6" strokeWidth={1.75} />
              </button>
            </div>
            {sheet === 'new' ? (
              <QuickCreateSlips onPick={() => setSheet(null)} />
            ) : (
              <>
                {areas.map((a) => (
                  <section key={a.id} data-area={a.id} aria-label={a.label} className="py-2 border-b border-line">
                    <h2 className="px-4 pt-2 pb-1 flex items-center gap-2 text-base font-bold">
                      <AreaTile area={a.id} />
                      {a.label}
                    </h2>
                    <div className="grid grid-cols-2">
                      {a.links.map((l) => (
                        <Link
                          key={l.to}
                          to={l.to}
                          onClick={() => setSheet(null)}
                          className="flex items-center gap-2.5 px-4 min-h-12 text-sm text-ink focus-visible:outline-offset-[-2px]"
                        >
                          <l.icon className="h-[18px] w-[18px] shrink-0 text-accent-ink" strokeWidth={2} />
                          {l.label}
                        </Link>
                      ))}
                    </div>
                  </section>
                ))}
                <button
                  type="button"
                  onClick={() => {
                    setSheet(null);
                    onLogout();
                  }}
                  className="w-full flex items-center gap-2.5 px-4 min-h-14 text-sm text-status-errorText"
                >
                  <LogOut className="h-[18px] w-[18px]" strokeWidth={1.75} />
                  Log out
                </button>
              </>
            )}
          </div>,
          document.body,
        )}
    </>
  );
}
