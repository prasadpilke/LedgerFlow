import { useState } from 'react';
import { areasFor } from '../../config/appNavigation';
import { AreaTile } from '../layout/AreaTile';

const views = (...features: string[]) => features.map((f) => `${f}:view`);
const SALES = ['invoices', 'pos', 'delivery_challans', 'proforma', 'recurring_job_work', 'credit_notes', 'payment_receipts', 'customers', 'price_lists'];
const STOCK = ['products', 'stock', 'warehouses'];

/** What the ready-made roles open (backend: DEFAULT_ROLE_TEMPLATES), limited to the codes the menu asks for. */
const ROLES = [
  {
    id: 'cashier',
    label: 'Cashier',
    note: 'Makes bills and takes payments. What you paid for the goods, and your profit, stay hidden.',
    codes: ['dashboard:view', 'invoices:create', ...views(...SALES, ...STOCK, 'quotations', 'sales_orders')],
  },
  {
    id: 'stock',
    label: 'Stock manager',
    note: 'Orders, receives, moves and counts goods. Sales bills and money received stay hidden.',
    codes: [
      'dashboard:view',
      'purchase_bills:create',
      ...views(...STOCK, 'stock_adjustments', 'warehouse_transfers', 'purchase_bills', 'purchase_orders', 'goods_receipts', 'vendors', 'debit_notes'),
    ],
  },
  {
    id: 'accountant',
    label: 'Accountant',
    note: 'Keeps payments, expenses, GST and the books. Can open sales bills but not make them.',
    codes: [
      'dashboard:view',
      'purchase_bills:create',
      ...views(...SALES, ...STOCK, 'stock_adjustments', 'warehouse_transfers', 'purchase_bills', 'purchase_orders', 'goods_receipts'),
      ...views('debit_notes', 'expenses', 'vendors', 'payments_made', 'books', 'bank_accounts', 'reports', 'gst_reports'),
    ],
  },
  { id: 'manager', label: 'Manager', note: 'Runs the whole shop, except staff and business settings.', codes: null },
  { id: 'owner', label: 'Owner', note: 'Everything, in every business you add.', codes: null },
] as const;

type RoleId = (typeof ROLES)[number]['id'];

/** The app's own menu, as each role sees it. */
export function RoleView() {
  const [roleId, setRoleId] = useState<RoleId>('cashier');
  const role = ROLES.find((r) => r.id === roleId)!;
  const areas = areasFor((...codes) =>
    role.codes
      ? codes.some((c) => (role.codes as readonly string[]).includes(c))
      : role.id === 'owner' || !codes.some((c) => /^(settings|staff):/.test(c)),
  );

  return (
    <div>
      <div role="radiogroup" aria-label="Job" className="flex flex-wrap gap-1.5">
        {ROLES.map((r) => (
          <button
            key={r.id}
            type="button"
            role="radio"
            aria-checked={r.id === roleId}
            onClick={() => setRoleId(r.id)}
            className={`h-11 px-4 rounded-md border text-base font-semibold transition-colors ${
              r.id === roleId
                ? 'bg-brand text-brand-on border-brand'
                : 'bg-surface text-ink border-line-strong hover:border-brand hover:text-brand'
            }`}
          >
            {r.label}
          </button>
        ))}
      </div>
      <p className="mt-3 text-base text-ink-secondary" aria-live="polite">
        {role.note}
      </p>

      <div className="mt-5 border border-line-strong bg-surface">
        <div className="bg-bar text-bar-on px-3 sm:px-5 py-2 flex flex-wrap gap-x-5 gap-y-1">
          {areas.map((a) => (
            <span key={a.id} className="h-10 inline-flex items-center gap-2 text-base font-semibold">
              <AreaTile area={a.id} />
              {a.label}
            </span>
          ))}
        </div>
        <div className="p-4 sm:p-5 grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-x-6 gap-y-7">
          {areas.map((a) => {
            const long = a.links.length > 9;
            return (
              <div key={a.id} className={`border-t-2 border-brand pt-2 ${long ? 'col-span-2' : ''}`}>
                <h3 className="text-sm font-semibold text-brand">{a.label}</h3>
                <ul className={`mt-1 text-sm text-ink-secondary ${long ? 'columns-2 gap-x-6' : ''}`}>
                  {a.links.map((l) => (
                    <li key={l.to} className="py-0.5 break-inside-avoid">
                      {l.label}
                    </li>
                  ))}
                </ul>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
