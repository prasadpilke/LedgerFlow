import { Check } from 'lucide-react';
import type { RoleRow } from './staffTypes';

/** What each ready-made role is for, before anybody changes it. */
const ROLE_JOBS: Record<string, string> = {
  business_owner: 'Can see and change everything. This cannot be cut down.',
  business_admin: 'Runs the business and its staff together with the owner.',
  manager: 'Runs the daily work in sales, buying, stock and money, but not the staff or the settings.',
  accountant: 'Keeps payments, expenses, purchases, returns and the books, and reads the reports.',
  cashier: 'Makes bills, quotations and orders, and takes payments.',
  stock_manager: 'Looks after products, warehouses, stock counts, transfers and what is bought.',
};

const ORDER = Object.keys(ROLE_JOBS);

/** The roles side by side, so the job can be read before it is chosen. */
export function JobCards({
  roles,
  value,
  onChange,
}: {
  roles: RoleRow[];
  value?: string;
  onChange: (roleId: string) => void;
}) {
  return (
    <div role="radiogroup" aria-label="Job" className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,210px),1fr))] gap-3">
      {[...roles].sort((a, b) => ORDER.indexOf(a.code) - ORDER.indexOf(b.code)).map((r) => {
        const chosen = r.id === value;
        return (
          <button
            key={r.id}
            type="button"
            role="radio"
            aria-checked={chosen}
            onClick={() => onChange(r.id)}
            className={`px-4 py-3 flex flex-col text-left rounded-md border-[1.5px] transition-colors ${
              chosen ? 'border-brand bg-brand-light' : 'border-line-strong hover:border-brand'
            }`}
          >
            <span className="w-full flex items-center justify-between gap-2 text-base font-bold text-ink">
              {r.name}
              {chosen && <Check className="h-5 w-5 shrink-0 text-brand" strokeWidth={2.5} />}
            </span>
            <span className="mt-0.5 text-sm text-ink-secondary">{ROLE_JOBS[r.code] ?? r.description}</span>
          </button>
        );
      })}
    </div>
  );
}
