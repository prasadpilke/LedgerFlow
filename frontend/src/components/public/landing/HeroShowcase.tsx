import { CheckCircle2, FileText } from 'lucide-react';
import { useState } from 'react';
import { formatCurrency } from '../../../utils/format';
import { buildWhatsAppDocumentMessage } from '../../../utils/whatsapp';
import { LedgerFlowLogo } from '../../ui/Logo';
import { AnimatedNumber } from './motion';
import { Stepper, TabPanel, Tabs } from './ui';

const RATE = 750;
const OPENING_STOCK = 120;

const VIEWS = [
  { id: 'bill', label: 'Create Bill' },
  { id: 'stock', label: 'Live Stock' },
  { id: 'share', label: 'WhatsApp Share' },
];

const pieces = (n: number) => `${Math.round(n)} PCS`;

/** Hero workspace on sample data. All three tabs share one bill, so finalizing it moves stock and the message too. */
export function HeroShowcase() {
  const [view, setView] = useState('bill');
  const [quantity, setQuantity] = useState(24);
  const [finalized, setFinalized] = useState(false);
  const taxable = quantity * RATE;
  const halfTax = taxable * 0.09;
  const total = taxable + halfTax * 2;
  const stock = OPENING_STOCK - (finalized ? quantity : 0);

  const movements = [
    {
      title: 'INV-2026-0142',
      note: finalized ? 'Stock deducted from Main Warehouse' : 'Draft. Stock moves when you finalize',
      change: finalized ? `−${quantity} PCS` : 'Draft',
    },
    { title: 'GRN Received (PO-008)', note: 'Weighted average cost recalculated', change: '+24 PCS' },
    { title: 'Stock Transfer #TRF-12', note: 'Main Warehouse to Store Branch', change: 'Received' },
  ];

  const message = buildWhatsAppDocumentMessage({
    customerName: 'Apex Enterprises',
    documentLabel: 'Invoice',
    documentNumber: 'INV-2026-0142',
    businessName: 'Hardware Shop',
    totalAmount: total,
    shareUrl: 'https://ledgerflow.example/share/…',
  }).replace(/\*/g, '');

  return (
    <div className="bg-surface border border-line-strong rounded-md overflow-hidden">
      <div className="px-4 sm:px-5 py-3 border-b border-line flex items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 min-w-0">
          <LedgerFlowLogo size="sm" />
          <div className="min-w-0">
            <p className="text-sm font-semibold text-ink truncate">LedgerFlow Workspace</p>
            <p className="text-xs text-ink-secondary truncate">Multi-Warehouse View | Hardware Shop</p>
          </div>
        </div>
        <span className="text-xs text-ink-secondary shrink-0">Sample data</span>
      </div>

      <Tabs
        idPrefix="hero"
        label="Product preview"
        variant="underline"
        items={VIEWS}
        value={view}
        onChange={setView}
        className="px-4 sm:px-5"
      />

      <div className="grid p-4 sm:p-5">
        <TabPanel idPrefix="hero" id="bill" active={view === 'bill'}>
          <div className="flex items-start justify-between gap-3 pb-3 border-b border-line">
            <div>
              <p className="text-sm font-semibold text-ink">INV-2026-0142</p>
              <p className="text-xs text-ink-secondary">Apex Enterprises, Bengaluru</p>
            </div>
            <p className={`text-sm font-medium ${finalized ? 'text-status-successText' : 'text-ink-secondary'}`}>
              {finalized ? 'Finalized' : 'Draft'}
            </p>
          </div>

          <div className="py-4 flex flex-wrap items-center justify-between gap-3 border-b border-line">
            <div>
              <p className="text-sm font-medium text-ink">Wireless Mouse</p>
              <p className="text-xs text-ink-secondary">HSN 8471, {formatCurrency(RATE)} each, GST 18%</p>
            </div>
            <Stepper
              label="quantity"
              value={quantity}
              min={4}
              max={60}
              step={4}
              onChange={(q) => {
                setQuantity(q);
                setFinalized(false);
              }}
            />
          </div>

          <dl className="py-4 space-y-1.5 text-sm">
            {(
              [
                ['Taxable value', taxable],
                ['CGST (9%)', halfTax],
                ['SGST (9%)', halfTax],
              ] as const
            ).map(([label, amount]) => (
              <div key={label} className="flex justify-between text-ink-secondary">
                <dt>{label}</dt>
                <dd className="font-medium text-ink">
                  <AnimatedNumber value={amount} format={formatCurrency} play={view === 'bill'} />
                </dd>
              </div>
            ))}
            <div className="pt-2.5 mt-2.5 border-t border-line flex items-baseline justify-between text-ink">
              <dt className="font-semibold">Invoice Total</dt>
              <dd className="text-xl font-semibold">
                <AnimatedNumber value={total} format={formatCurrency} play={view === 'bill'} />
              </dd>
            </div>
          </dl>

          {/* Fixed height: the button and the confirmation take the same space */}
          <div className="h-11 flex items-center">
            {finalized ? (
              <p role="status" className="lf-swap flex items-center gap-2 text-sm font-medium text-status-successText">
                <CheckCircle2 className="h-4 w-4" strokeWidth={1.75} />
                Main Warehouse is now at {pieces(stock)}
              </p>
            ) : (
              <button
                type="button"
                onClick={() => setFinalized(true)}
                className="h-11 w-full rounded-md bg-brand text-brand-on text-sm font-medium hover:bg-brand-hover transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-brand/40 focus-visible:ring-offset-2"
              >
                Finalize bill
              </button>
            )}
          </div>
        </TabPanel>

        <TabPanel idPrefix="hero" id="stock" active={view === 'stock'}>
          <dl className="grid grid-cols-3 divide-x divide-line pb-4 border-b border-line">
            <div className="pr-3 min-w-0">
              <dt className="text-xs text-ink-secondary">Active Catalog</dt>
              <dd className="mt-0.5 text-sm sm:text-base font-semibold text-ink">
                <AnimatedNumber value={248} format={(n) => `${Math.round(n)} SKUs`} play={view === 'stock'} />
              </dd>
            </div>
            <div className="px-3 min-w-0">
              <dt className="text-xs text-ink-secondary">Warehouses</dt>
              <dd className="mt-0.5 text-sm sm:text-base font-semibold text-ink">Main + Store</dd>
            </div>
            <div className="pl-3 min-w-0">
              <dt className="text-xs text-ink-secondary">Team Access</dt>
              <dd className="mt-0.5 text-sm sm:text-base font-semibold text-ink">EMP-0002</dd>
            </div>
          </dl>
          <div className="py-4 flex items-baseline justify-between gap-3 border-b border-line">
            <p className="text-sm text-ink-secondary">Wireless Mouse in Main Warehouse</p>
            <p className="text-xl font-semibold text-ink">
              <AnimatedNumber value={stock} format={pieces} play={view === 'stock'} />
            </p>
          </div>
          <ul className="divide-y divide-line">
            {movements.map((m) => (
              <li key={m.title} className="py-3 flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-sm font-medium text-ink truncate">{m.title}</p>
                  <p className="text-xs text-ink-secondary truncate">{m.note}</p>
                </div>
                <span className="text-sm font-medium text-ink tabular-nums shrink-0">{m.change}</span>
              </li>
            ))}
          </ul>
          <p className="pt-3 border-t border-line text-xs text-ink-secondary leading-snug">
            Staff access shared inventory with cost &amp; owner profit protected server-side.
          </p>
        </TabPanel>

        <TabPanel idPrefix="hero" id="share" active={view === 'share'}>
          <div className="flex items-center justify-between gap-3 pb-4 border-b border-line">
            <span className="flex items-center gap-2.5 min-w-0">
              <FileText className="h-5 w-5 shrink-0 text-brand" strokeWidth={1.75} />
              <span className="text-sm font-medium text-ink truncate">INV-2026-0142.pdf</span>
            </span>
            <span className="text-xl font-semibold text-ink shrink-0">
              <AnimatedNumber value={total} format={formatCurrency} play={view === 'share'} />
            </span>
          </div>
          <p className="mt-4 border-l-2 border-brand bg-brand-light px-4 py-3 text-sm text-ink whitespace-pre-line break-words">
            {message}
          </p>
          <p className="mt-4 text-xs text-ink-secondary">
            LedgerFlow writes the message. You check it in WhatsApp and press send.
          </p>
        </TabPanel>
      </div>
    </div>
  );
}
