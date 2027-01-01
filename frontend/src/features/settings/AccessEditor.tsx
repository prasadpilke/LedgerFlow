/** Chooses what a person may see, add, change and delete in each part of the app. */

import { AreaTile } from '../../components/layout/AreaTile';
import { areasFor, WORK_AREAS, type AreaId, type WorkArea } from '../../config/appNavigation';

export type PermissionAction = 'view' | 'create' | 'edit' | 'delete';

export interface PermissionFeature {
  key: string;
  group: string;
  label: string;
  actions: PermissionAction[];
}

const ACTIONS: PermissionAction[] = ['view', 'create', 'edit', 'delete'];
const ACTION_WORDS: Record<PermissionAction, string> = { view: 'See', create: 'Add', edit: 'Change', delete: 'Delete' };

/** Where each thing is in the menu, and what the menu calls it. The server has its own names, only seen here. */
const PLACES: Record<string, [area: AreaId, name: string]> = {
  dashboard: ['today', 'Overview'],
  approvals: ['today', 'Approvals'],
  invoices: ['sell', 'Invoices'],
  pos: ['sell', 'Counter sale'],
  quotations: ['sell', 'Quotations'],
  sales_orders: ['sell', 'Sales orders'],
  customers: ['sell', 'Customers'],
  credit_notes: ['sell', 'Returns and credit notes'],
  delivery_challans: ['sell', 'Delivery challans'],
  proforma: ['sell', 'Proforma invoices'],
  price_lists: ['sell', 'Price lists'],
  recurring_job_work: ['sell', 'Repeat invoices, job work'],
  purchase_bills: ['buy', 'Purchase bills'],
  purchase_orders: ['buy', 'Purchase orders'],
  goods_receipts: ['buy', 'Goods received'],
  vendors: ['buy', 'Suppliers'],
  debit_notes: ['buy', 'Returns and debit notes'],
  products: ['stock', 'Products and categories'],
  opening_stock: ['stock', 'Opening stock'],
  stock: ['stock', 'Stock in hand, history'],
  warehouse_transfers: ['stock', 'Transfers'],
  stock_adjustments: ['stock', 'Corrections and counts'],
  warehouses: ['stock', 'Warehouses'],
  payment_receipts: ['money', 'Payments from customers'],
  payments_made: ['money', 'Payments to suppliers'],
  expenses: ['money', 'Expenses'],
  bank_accounts: ['money', 'Bank accounts'],
  books: ['money', 'Ledgers and vouchers'],
  reports: ['reports', 'Business reports'],
  gst_reports: ['reports', 'GST reports'],
  settings: ['setup', 'Business settings'],
  staff: ['setup', 'Staff and roles'],
};

/** What someone with these codes finds in the menu. */
export function areasOpenTo(codes: string[]): WorkArea[] {
  return areasFor((...needed) => needed.some((c) => codes.includes(c)));
}

/** The same for the counterfoil: the modules that open, and the ones that stay closed. */
export function menuFacts(codes: string[]): Array<{ label: string; value: string }> {
  const open = areasOpenTo(codes).map((a) => a.label);
  const closed = WORK_AREAS.map((a) => a.label).filter((label) => !open.includes(label));
  return [
    { label: 'Can open', value: open.join(', ') },
    ...(closed.length > 0 ? [{ label: 'Stays closed', value: closed.join(', ') }] : []),
  ];
}

type Level = 'none' | 'look' | 'all';

/**
 * The app's own menu as a list. Behind each page stand the words for what may be done there: a word in a solid
 * frame is allowed, a word in a dashed frame is not.
 */
export function AccessEditor({
  features,
  value,
  onChange,
  disabled = false,
  canGrant = () => true,
}: {
  features: PermissionFeature[];
  value: string[];
  onChange: (next: string[]) => void;
  disabled?: boolean;
  canGrant?: (code: string) => boolean;
}) {
  const granted = new Set(value);

  const toggle = (feature: PermissionFeature, action: PermissionAction) => {
    const next = new Set(granted);
    const code = `${feature.key}:${action}`;
    if (next.has(code)) {
      next.delete(code);
      if (action === 'view') ACTIONS.forEach((a) => next.delete(`${feature.key}:${a}`));
    } else {
      next.add(code);
      // Nobody can add, change or delete what they cannot see.
      if (feature.actions.includes('view')) next.add(`${feature.key}:view`);
    }
    onChange([...next]);
  };

  return (
    <div className="lg:columns-2 gap-x-6">
      {WORK_AREAS.map((area) => {
        const rows = features.filter((f) => (PLACES[f.key]?.[0] ?? 'setup') === area.id);
        if (rows.length === 0) return null;

        const codes = rows.flatMap((f) => f.actions.map((a) => `${f.key}:${a}`));
        const mayGive = codes.filter(canGrant);
        const toLook = mayGive.filter((c) => c.endsWith(':view'));
        const codesFor: Record<Level, string[]> = { none: [], look: toLook, all: mayGive };
        const has = codes.filter((c) => granted.has(c));
        const isLevel = (level: Level) =>
          has.length === codesFor[level].length && codesFor[level].every((c) => granted.has(c));
        const levels: Array<[Level, string]> = [
          ['none', 'Nothing'],
          ...(toLook.length < mayGive.length ? [['look', 'Only see'] as [Level, string]] : []),
          ['all', 'Everything'],
        ];

        return (
          <section
            key={area.id}
            data-area={area.id}
            aria-label={area.label}
            className="mb-5 break-inside-avoid border border-line border-t-2 border-t-brand rounded-b-md"
          >
            <div className="pl-4 pr-2 py-1.5 flex flex-wrap items-center justify-between gap-x-3">
              <h3 className="flex items-center gap-2 text-base font-bold">
                <AreaTile area={area.id} />
                {area.label}
              </h3>
              {!disabled && mayGive.length > 0 && (
                <div role="radiogroup" aria-label={`${area.label}, all at once`} className="flex max-sm:-ml-2">
                  {levels.map(([level, word]) => {
                    const chosen = isLevel(level);
                    return (
                      <button
                        key={level}
                        type="button"
                        role="radio"
                        aria-checked={chosen}
                        onClick={() => onChange([...value.filter((c) => !mayGive.includes(c)), ...codesFor[level]])}
                        className={`h-9 px-2 text-sm underline-offset-[5px] decoration-2 ${
                          chosen
                            ? 'font-bold text-ink underline decoration-accent-ink'
                            : 'text-ink-secondary hover:text-brand hover:underline'
                        }`}
                      >
                        {word}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
            <ul className="border-t border-line divide-y divide-line">
              {rows.map((f) => {
                const name = PLACES[f.key]?.[1] ?? f.label;
                return (
                  <li key={f.key} className="px-4 py-2 flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5">
                    <span className="max-sm:w-full text-sm font-medium text-ink">{name}</span>
                    <span className="grid grid-cols-[3.25rem_3.25rem_4.75rem_4.5rem] gap-1.5">
                      {ACTIONS.map((action) => {
                        if (!f.actions.includes(action)) return <span key={action} />;
                        const code = `${f.key}:${action}`;
                        const allowed = granted.has(code);
                        // Approvals are not changed but answered.
                        const word = code === 'approvals:edit' ? 'Decide' : ACTION_WORDS[action];
                        return (
                          <button
                            key={action}
                            type="button"
                            aria-pressed={allowed}
                            aria-label={`${name}: ${word.toLowerCase()}`}
                            title={disabled || canGrant(code) ? undefined : 'You can only give what you may do yourself'}
                            disabled={disabled || !canGrant(code)}
                            onClick={() => toggle(f, action)}
                            className={`h-9 rounded border-[1.5px] text-sm transition-colors disabled:cursor-not-allowed ${
                              allowed
                                ? 'border-accent-ink text-accent-ink font-bold'
                                : 'border-dashed border-line-strong text-ink-muted enabled:hover:border-solid enabled:hover:border-accent-ink enabled:hover:text-accent-ink'
                            }`}
                          >
                            {word}
                          </button>
                        );
                      })}
                    </span>
                  </li>
                );
              })}
            </ul>
          </section>
        );
      })}
    </div>
  );
}
