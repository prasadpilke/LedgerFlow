import { Zap } from 'lucide-react';
import { useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { QUICK_CREATE_GROUPS } from '../../config/appNavigation';
import { useDismiss } from '../../hooks/useDismiss';
import { useAuth } from '../../providers/AuthProvider';

/** Header button that opens a categorised grid of everything the user may create. */
export function QuickCreateMenu() {
  const { hasPermission } = useAuth();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useDismiss(ref, open, () => setOpen(false));

  const groups = QUICK_CREATE_GROUPS.map((g) => ({
    ...g,
    items: g.items.filter((i) => hasPermission(...i.permission)),
  })).filter((g) => g.items.length > 0);
  if (groups.length === 0) return null;

  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        aria-label="Quick create"
        aria-haspopup="dialog"
        aria-expanded={open}
        title="Quick create"
        onClick={() => setOpen((o) => !o)}
        className="h-9 w-9 inline-flex items-center justify-center rounded-md bg-brand text-brand-on hover:bg-brand-hover transition-colors shrink-0 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand/40"
      >
        <Zap className="h-4 w-4" strokeWidth={2} fill="currentColor" />
      </button>
      {open && (
        <div
          role="dialog"
          aria-label="Create new"
          className="fixed inset-x-3 top-[68px] sm:absolute sm:inset-x-auto sm:right-0 sm:top-full sm:mt-1.5 z-50 max-h-[calc(100vh-84px)] overflow-y-auto rounded-lg border border-line bg-surface-elevated shadow-modal p-4 lf-pop-in"
        >
          <div className="flex flex-col sm:flex-row gap-4">
            {groups.map((g) => (
              <div key={g.heading} className="sm:w-48">
                <p className="px-2 mb-1.5 text-[11px] font-semibold uppercase tracking-wider text-ink-muted">
                  {g.heading}
                </p>
                <div className="grid grid-cols-2 sm:grid-cols-1">
                  {g.items.map((item) => (
                    <Link
                      key={item.label}
                      to={item.to}
                      onClick={() => setOpen(false)}
                      className="flex items-center gap-2.5 px-2 py-2 rounded-md text-sm text-ink hover:bg-brand-light hover:text-brand transition-colors"
                    >
                      <item.icon className="h-4 w-4 shrink-0 text-ink-secondary" strokeWidth={1.75} />
                      {item.label}
                    </Link>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
