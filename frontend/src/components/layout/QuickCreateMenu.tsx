import { Plus } from 'lucide-react';
import { useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useDismiss } from '../../hooks/useDismiss';
import { useQuickCreate } from '../../hooks/useWorkAreas';
import { AreaTile } from './AreaTile';

/** Everything the person may create, one column for each kind of work. Shared by the header button and the phone menu. */
export function QuickCreateSlips({ onPick }: { onPick: () => void }) {
  const groups = useQuickCreate();
  return (
    <div className="flex flex-col sm:flex-row sm:items-stretch max-sm:divide-y sm:divide-x divide-line bg-surface-elevated text-ink">
      {groups.map((g) => (
        <section key={g.area} data-area={g.area} aria-label={g.heading} className="sm:w-52 pb-3">
          <h2 className="px-4 pt-4 pb-1.5 flex items-center gap-2 text-base font-bold">
            <AreaTile area={g.area} />
            {g.heading}
          </h2>
          <div className="grid grid-cols-2 sm:grid-cols-1">
            {g.items.map((item) => (
              <Link
                key={item.label}
                to={item.to}
                onClick={onPick}
                className="flex items-center gap-2.5 px-4 min-h-11 sm:min-h-10 text-sm font-medium hover:bg-brand-light transition-colors focus-visible:outline-offset-[-2px]"
              >
                <item.icon className="h-[18px] w-[18px] shrink-0 text-accent-ink" strokeWidth={2} />
                {item.label}
              </Link>
            ))}
          </div>
        </section>
      ))}
    </div>
  );
}

/** Header button that starts any new document. */
export function QuickCreateMenu() {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const groups = useQuickCreate();
  useDismiss(ref, open, () => setOpen(false));

  if (groups.length === 0) return null;

  return (
    <div ref={ref} className="relative hidden lg:block">
      <button
        type="button"
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
        className="h-10 px-3.5 inline-flex items-center gap-1.5 rounded-md bg-[#FFFFFF] text-[#183B56] text-sm font-semibold hover:bg-[#E8EFF5] transition-colors"
      >
        <Plus className="h-4 w-4" strokeWidth={2.5} />
        New
      </button>
      {open && (
        <div
          role="dialog"
          aria-label="Create new"
          className="absolute right-0 top-full mt-2 z-50 max-h-[calc(100vh-84px)] overflow-y-auto rounded-md border border-line shadow-modal lf-pop-in"
        >
          <QuickCreateSlips onPick={() => setOpen(false)} />
        </div>
      )}
    </div>
  );
}
