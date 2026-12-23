import { ArrowRight, Building2, Check, FileText, Minus } from 'lucide-react';
import { useState } from 'react';
import { formatCurrency } from '../../../utils/format';
import { buildWhatsAppDocumentMessage } from '../../../utils/whatsapp';
import { AnimatedNumber } from './motion';
import { Choice, Stepper } from './ui';

/* Small working models of real screens, all on sample data. */

const BUSINESSES = [
  { id: 'hardware', name: 'Shree Hardware', city: 'Pune', products: 248, customers: 86, invoice: 'INV-2026-0142', due: 48200 },
  { id: 'electricals', name: 'Shree Electricals', city: 'Nashik', products: 112, customers: 41, invoice: 'INV-2026-0037', due: 15750 },
  { id: 'agency', name: 'Shree Paints Agency', city: 'Nagpur', products: 64, customers: 19, invoice: 'INV-2026-0009', due: 0 },
];

export function BusinessSwitcherPreview() {
  const [id, setId] = useState(BUSINESSES[0].id);
  const business = BUSINESSES.find((b) => b.id === id) ?? BUSINESSES[0];
  return (
    <div className="grid sm:grid-cols-2 gap-4">
      <div role="group" aria-label="Choose a business" className="space-y-1.5">
        {BUSINESSES.map((b) => (
          <button
            key={b.id}
            type="button"
            aria-pressed={b.id === id}
            onClick={() => setId(b.id)}
            className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-md border text-left transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-brand/40 ${
              b.id === id ? 'border-brand bg-brand-light' : 'border-line bg-surface hover:border-line-strong'
            }`}
          >
            <Building2 className="h-4 w-4 shrink-0 text-brand" strokeWidth={1.75} />
            <span className="flex-1 min-w-0">
              <span className="block text-sm font-medium text-ink truncate">{b.name}</span>
              <span className="block text-xs text-ink-secondary">{b.city}</span>
            </span>
            {b.id === id && <Check className="h-4 w-4 text-brand" strokeWidth={2} />}
          </button>
        ))}
      </div>
      <dl key={id} className="lf-swap rounded-md border border-line divide-y divide-line bg-surface text-sm">
        {[
          ['Products', business.products],
          ['Customers', business.customers],
          ['Last invoice', business.invoice],
          ['To collect', formatCurrency(business.due)],
        ].map(([label, value]) => (
          <div key={label} className="flex justify-between gap-3 px-3.5 py-2.5">
            <dt className="text-ink-secondary">{label}</dt>
            <dd className="font-medium text-ink tabular-nums">{value}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

const GODOWN_TOTAL = 180;

export function GodownPreview() {
  const [move, setMove] = useState(20);
  const [stage, setStage] = useState<'draft' | 'transit' | 'received'>('draft');
  const main = 140 - (stage === 'draft' ? 0 : move);
  const store = 40 + (stage === 'received' ? move : 0);
  const next = {
    draft: { label: 'Dispatch', to: 'transit' },
    transit: { label: 'Receive at Store Branch', to: 'received' },
    received: { label: 'Start again', to: 'draft' },
  } as const;
  const rows = [
    { name: 'Main Warehouse', units: main },
    { name: 'In transit', units: stage === 'transit' ? move : 0 },
    { name: 'Store Branch', units: store },
  ];
  return (
    <div className="space-y-5">
      <div className="space-y-3.5">
        {rows.map((r) => (
          <div key={r.name}>
            <div className="flex justify-between text-sm mb-1.5">
              <span className="text-ink-secondary">{r.name}</span>
              <span className="font-semibold text-ink">
                <AnimatedNumber value={r.units} format={(n) => `${Math.round(n)} PCS`} />
              </span>
            </div>
            <div className="h-2 bg-surface-subtle overflow-hidden">
              <div
                className="h-full w-full origin-left bg-brand transition-transform duration-500 ease-out motion-reduce:transition-none"
                style={{ transform: `scaleX(${r.units / GODOWN_TOTAL})` }}
              />
            </div>
          </div>
        ))}
      </div>
      <div className="flex flex-wrap items-center justify-between gap-3 pt-4 border-t border-line">
        {stage === 'draft' ? (
          <Stepper label="units to move" value={move} min={10} max={60} step={10} onChange={setMove} />
        ) : (
          <p role="status" className="text-sm text-ink-secondary">
            {stage === 'transit' ? `${move} PCS on the way` : `${move} PCS received`}
          </p>
        )}
        <button
          type="button"
          onClick={() => setStage(next[stage].to)}
          className="h-10 px-4 inline-flex items-center gap-2 rounded-md bg-brand text-brand-on text-sm font-medium hover:bg-brand-hover transition-colors"
        >
          {next[stage].label}
          {stage !== 'received' && <ArrowRight className="h-4 w-4" strokeWidth={1.75} />}
        </button>
      </div>
      <p className="text-xs text-ink-secondary">
        The total stays {GODOWN_TOTAL} PCS throughout. Units in transit cannot be sold from either godown.
      </p>
    </div>
  );
}

const BILL_VALUE = 10000;

export function GstPreview() {
  const [supply, setSupply] = useState<'same' | 'other'>('same');
  const [rate, setRate] = useState(18);
  const [pricing, setPricing] = useState<'exclusive' | 'inclusive'>('exclusive');
  const taxable = pricing === 'inclusive' ? BILL_VALUE / (1 + rate / 100) : BILL_VALUE;
  const tax = (taxable * rate) / 100;
  const lines: Array<[string, number]> =
    supply === 'same'
      ? [
          [`CGST (${rate / 2}%)`, tax / 2],
          [`SGST (${rate / 2}%)`, tax / 2],
        ]
      : [[`IGST (${rate}%)`, tax]];
  return (
    <div className="grid sm:grid-cols-2 gap-5">
      <div className="space-y-4">
        <Choice
          label="Your shop is in Maharashtra. Customer is in"
          value={supply}
          onChange={setSupply}
          options={[
            { value: 'same', label: 'Maharashtra' },
            { value: 'other', label: 'Karnataka' },
          ]}
        />
        <Choice label="GST rate" value={rate} onChange={setRate} options={[5, 18, 40].map((r) => ({ value: r, label: `${r}%` }))} />
        <Choice
          label={`${formatCurrency(BILL_VALUE)} is the price`}
          value={pricing}
          onChange={setPricing}
          options={[
            { value: 'exclusive', label: 'Before tax' },
            { value: 'inclusive', label: 'Including tax' },
          ]}
        />
      </div>
      <dl aria-live="polite" className="self-start rounded-md border border-line bg-surface p-4 space-y-2.5 text-sm">
        {[['Taxable value', taxable] as [string, number], ...lines].map(([label, amount]) => (
          <div key={label} className="flex justify-between gap-3">
            <dt className="text-ink-secondary">{label}</dt>
            <dd className="font-medium text-ink">
              <AnimatedNumber value={amount} format={formatCurrency} />
            </dd>
          </div>
        ))}
        <div className="flex justify-between gap-3 pt-2.5 border-t border-line text-base font-semibold text-ink">
          <dt>Bill total</dt>
          <dd>
            <AnimatedNumber value={taxable + tax} format={formatCurrency} />
          </dd>
        </div>
      </dl>
    </div>
  );
}

const ACTIONS = ['View', 'Create', 'Edit', 'Delete'] as const;
/** Mirrors the default role templates in the app: v = view, c = create, e = edit, d = delete. */
const ROLE_ACCESS = {
  Cashier: { Invoices: 'vce', Products: 'v', 'Purchase Bills': '', Expenses: '', 'Business Reports': '' },
  'Stock Manager': { Invoices: '', Products: 'vced', 'Purchase Bills': 'vced', Expenses: '', 'Business Reports': '' },
  Accountant: { Invoices: 'v', Products: 'v', 'Purchase Bills': 'vced', Expenses: 'vced', 'Business Reports': 'v' },
} as const;
type RoleName = keyof typeof ROLE_ACCESS;

export function StaffAccessPreview() {
  const [role, setRole] = useState<RoleName>('Cashier');
  return (
    <div className="space-y-4">
      <Choice
        label="Staff role"
        value={role}
        onChange={setRole}
        options={(Object.keys(ROLE_ACCESS) as RoleName[]).map((r) => ({ value: r, label: r }))}
      />
      <div className="rounded-md border border-line bg-surface overflow-hidden">
        <table className="w-full text-sm">
          <thead className="bg-surface-subtle text-xs text-ink-secondary">
            <tr>
              <th scope="col" className="px-3 py-2 text-left font-medium">
                Module
              </th>
              {ACTIONS.map((a) => (
                <th key={a} scope="col" className="px-1 sm:px-2 py-2 text-center font-medium">
                  {a}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {Object.entries(ROLE_ACCESS[role]).map(([module, access]) => (
              <tr key={module}>
                <th scope="row" className="px-3 py-2.5 text-left font-medium text-ink">
                  {module}
                </th>
                {ACTIONS.map((a) => {
                  const allowed = access.includes(a[0].toLowerCase());
                  const Mark = allowed ? Check : Minus;
                  return (
                    <td key={a} className="px-1 sm:px-2 py-2.5">
                      <Mark
                        role="img"
                        aria-label={allowed ? 'Allowed' : 'Not allowed'}
                        className={`mx-auto h-4 w-4 ${allowed ? 'text-brand' : 'text-line-strong'}`}
                        strokeWidth={allowed ? 2.5 : 1.75}
                      />
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

const SHARE_DOCS = [
  { value: 'Invoice', label: 'Invoice', number: 'INV-2026-0142' },
  { value: 'Quotation', label: 'Quotation', number: 'QTN-2026-0029' },
];

export function WhatsAppPreview() {
  const [doc, setDoc] = useState('Invoice');
  const [paid, setPaid] = useState<'due' | 'paid'>('due');
  const { number } = SHARE_DOCS.find((d) => d.value === doc) ?? SHARE_DOCS[0];
  const message = buildWhatsAppDocumentMessage({
    customerName: 'Meera',
    documentLabel: doc,
    documentNumber: number,
    businessName: 'Shree Hardware',
    totalAmount: 21240,
    balanceDue: doc === 'Invoice' && paid === 'due' ? 6240 : 0,
    shareUrl: 'https://ledgerflow.example/share/…',
  });
  return (
    <div className="grid sm:grid-cols-2 gap-5">
      <div className="space-y-4">
        <Choice label="Document" value={doc} onChange={setDoc} options={SHARE_DOCS} />
        {doc === 'Invoice' && (
          <Choice
            label="Payment"
            value={paid}
            onChange={setPaid}
            options={[
              { value: 'due', label: 'Part paid' },
              { value: 'paid', label: 'Fully paid' },
            ]}
          />
        )}
        <p className="text-sm text-ink-secondary">
          LedgerFlow writes the message. You check it in WhatsApp and press send.
        </p>
      </div>
      <div aria-live="polite" className="self-start border-l-2 border-brand bg-brand-light p-4">
        <div className="mb-3 flex items-center gap-2.5 rounded bg-surface p-2.5">
          <FileText className="h-5 w-5 shrink-0 text-brand" strokeWidth={1.75} />
          <span className="text-sm font-medium text-ink truncate">{number}.pdf</span>
        </div>
        <p className="text-sm text-ink whitespace-pre-line break-words">{message.replace(/\*/g, '')}</p>
      </div>
    </div>
  );
}
