import type { ReactNode } from 'react';
import type { DocumentSignatory } from '../types/api';
import { formatCurrency, formatDate, formatNumber } from '../utils/format';
import { resolveImageUrl } from '../utils/imageUrl';
import { SignatoryBlock } from './SignatoryBlock';
import { StatusBadge, Sums } from './ui/Card';

export type PaperSize = 'A4' | 'A5' | 'thermal_80mm';
export type BillDesign = 'classic' | 'compact' | 'modern' | 'detailed';

export interface BillItem {
  name: string;
  code?: string | null;
  hsnSac?: string | null;
  unit: string;
  quantity: string;
  unitPrice: string;
  discountAmount: string;
  taxRate: string;
  taxAmount: string;
  lineTotal: string;
  /** The batches these goods came from, for goods with an expiry date. */
  batches?: Array<{ batchNumber: string | null; expiryDate: string | null }>;
}

interface BillPaperProps {
  title: string;
  /** Stamped on the paper when it says something the customer should know. */
  status: string;
  business: {
    name: string;
    logoUrl?: string | null;
    address?: string | null;
    phone?: string | null;
    email?: string | null;
    gstin?: string | null;
  };
  partyLabel?: string;
  party: {
    name: string;
    phone?: string | null;
    email?: string | null;
    address?: string | null;
    gstin?: string | null;
    logoUrl?: string | null;
  };
  /** Number, date and so on. The ones without a value are left out. */
  facts: Array<{ label: string; value: string | null | undefined }>;
  items: BillItem[];
  /** A receipt only lists the bills it pays, without quantities. */
  isReceipt?: boolean;
  withGst: boolean;
  sums: {
    subtotal: string;
    discountAmount: string;
    cgstAmount: string;
    sgstAmount: string;
    igstAmount: string;
    taxAmount: string;
    shippingCharges?: string;
    packagingCharges?: string;
    additionalCharges?: string;
    roundOff?: string;
    grandTotal: string;
    paidAmount: string;
    /** The part of the paid amount that is no money: returned goods and TDS. */
    creditedAmount?: string;
    balanceDue: string;
  };
  /** What the last two sums are called. A credit note is used up, not paid. */
  balanceWords?: { paid: string; left: string };
  currency: string;
  /** Notes, bank details, terms. The ones without a text are left out. */
  remarks: Array<{ label: string; text: string | null | undefined }>;
  footerText?: string | null;
  signatory?: DocumentSignatory | null;
  paper?: PaperSize;
  design?: BillDesign;
  /** Columns the business has switched off. */
  show?: { hsn?: boolean; discount?: boolean; batch?: boolean };
}

const STAMPS = ['draft', 'paid', 'partially_paid', 'cancelled', 'expired', 'rejected'];

const WIDTHS: Record<PaperSize, string> = { A4: '', A5: 'max-w-2xl', thermal_80mm: 'max-w-[300px]' };

/**
 * On paper too narrow for them, such as A5, a till roll or a phone, the middle columns move into a line under
 * the item. What counts is the width of the paper, not of the screen.
 */
const COLUMNS = {
  few: {
    wide: 'hidden [@container_(min-width:34rem)]:table-cell print:[@container_(min-width:27rem)]:table-cell',
    narrow: '[@container_(min-width:34rem)]:hidden print:[@container_(min-width:27rem)]:hidden',
  },
  many: {
    wide: 'hidden [@container_(min-width:47rem)]:table-cell print:[@container_(min-width:38rem)]:table-cell',
    narrow: '[@container_(min-width:47rem)]:hidden print:[@container_(min-width:38rem)]:hidden',
  },
};

/**
 * A bill on paper, ruled like a page of an Indian bill book. Printing, shared links and the preview
 * in the settings all use it, so a bill looks the same everywhere.
 */
export function BillPaper({
  title,
  status,
  business,
  partyLabel = 'Bill to',
  party,
  facts,
  items,
  isReceipt = false,
  withGst,
  sums,
  balanceWords = { paid: 'Paid', left: 'Still to pay' },
  currency,
  remarks,
  footerText,
  signatory,
  paper = 'A4',
  design = 'classic',
  show = {},
}: BillPaperProps) {
  const roll = paper === 'thermal_80mm';
  const money = (amount: string | number) => formatCurrency(amount, currency);
  const taxable = (it: BillItem) => Number(it.lineTotal) - Number(it.taxAmount);
  const has = (amount: string | undefined) => Number(amount ?? 0) > 0;
  const withDiscount = show.discount !== false && items.some((it) => has(it.discountAmount));
  const withHsn = show.hsn !== false && !roll && !isReceipt && items.some((it) => it.hsnSac);
  // Next to a discount there is no room left for a column of its own, so the code goes below the name of the item
  const hsnBelowName = withHsn && withDiscount;

  const columns: Array<{ head: string; value: (it: BillItem) => ReactNode }> =
    roll || isReceipt
      ? []
      : [
          ...(withHsn && !hsnBelowName
            ? [{ head: 'HSN/SAC', value: (it: BillItem) => it.hsnSac || '-' }]
            : []),
          { head: 'Qty', value: (it) => `${formatNumber(it.quantity, 3)} ${it.unit}` },
          { head: 'Rate', value: (it) => money(it.unitPrice) },
          ...(withDiscount
            ? [{ head: 'Discount', value: (it: BillItem) => money(it.discountAmount) }]
            : []),
          ...(withGst
            ? [
                { head: 'Taxable value', value: (it: BillItem) => money(taxable(it)) },
                {
                  head: 'GST',
                  value: (it: BillItem) => `${money(it.taxAmount)} (${formatNumber(it.taxRate)}%)`,
                },
              ]
            : []),
        ];

  const many = columns.length > 3;
  const only = many ? COLUMNS.many : COLUMNS.few;
  const cell =
    roll || design === 'compact' ? 'px-2 py-1' : many ? 'px-2 py-2 print:px-1.5' : 'px-3 py-2 print:px-2';

  const inOneLine = (it: BillItem) =>
    [
      `${formatNumber(it.quantity, 3)} ${it.unit} x ${money(it.unitPrice)}`,
      show.discount !== false && has(it.discountAmount) && `less ${money(it.discountAmount)}`,
      withGst && `GST ${formatNumber(it.taxRate)}%`,
    ]
      .filter(Boolean)
      .join(', ');

  const paidInMoney = Number(sums.paidAmount) - Number(sums.creditedAmount ?? 0);
  const splitGst = has(sums.cgstAmount) || has(sums.sgstAmount) || has(sums.igstAmount);
  const sumRows = isReceipt
    ? [{ label: 'Amount', value: money(sums.grandTotal), total: true }]
    : [
        { label: 'Items', value: money(sums.subtotal) },
        ...(has(sums.discountAmount) ? [{ label: 'Discount', value: `-${money(sums.discountAmount)}` }] : []),
        ...(has(sums.cgstAmount) ? [{ label: 'CGST', value: money(sums.cgstAmount) }] : []),
        ...(has(sums.sgstAmount) ? [{ label: 'SGST', value: money(sums.sgstAmount) }] : []),
        ...(has(sums.igstAmount) ? [{ label: 'IGST', value: money(sums.igstAmount) }] : []),
        ...(!splitGst && has(sums.taxAmount) ? [{ label: 'GST', value: money(sums.taxAmount) }] : []),
        ...(has(sums.shippingCharges) ? [{ label: 'Delivery', value: money(sums.shippingCharges!) }] : []),
        ...(has(sums.packagingCharges) ? [{ label: 'Packing', value: money(sums.packagingCharges!) }] : []),
        ...(has(sums.additionalCharges)
          ? [{ label: 'Other charges', value: money(sums.additionalCharges!) }]
          : []),
        ...(Number(sums.roundOff ?? 0) !== 0 ? [{ label: 'Round off', value: money(sums.roundOff!) }] : []),
        { label: 'Total', value: money(sums.grandTotal), total: true },
        ...(paidInMoney > 0 ? [{ label: balanceWords.paid, value: money(paidInMoney) }] : []),
        ...(has(sums.creditedAmount) ? [{ label: 'Returns and TDS', value: money(sums.creditedAmount!) }] : []),
        ...(has(sums.balanceDue)
          ? [{ label: balanceWords.left, value: <strong className="font-semibold">{money(sums.balanceDue)}</strong> }]
          : []),
      ];

  const gstRates = [...new Set(items.map((it) => Number(it.taxRate)))].sort((a, b) => a - b);
  const sumAt = (rate: number, amount: (it: BillItem) => number) =>
    items.filter((it) => Number(it.taxRate) === rate).reduce((sum, it) => sum + amount(it), 0);

  const shownRemarks = remarks.filter((r) => r.text);
  const shownFacts = facts.filter((f) => f.value);

  return (
    <article
      className={`print-only-container [container-type:inline-size] w-full mx-auto bg-surface border border-line shadow-card p-3 text-ink ${WIDTHS[paper]} ${
        roll ? 'text-xs' : 'sm:p-8 text-sm print:text-xs print:leading-snug'
      }`}
    >
      <div className="border border-brand">
        <header
          className={`relative px-4 text-center border-b-[3px] border-double border-brand ${roll ? 'py-3' : 'py-5 print:py-2.5 print:leading-snug'} ${
            design === 'modern' ? 'bg-surface-subtle [print-color-adjust:exact]' : ''
          }`}
        >
          <p className={`font-display font-bold text-brand ${roll ? 'text-sm' : 'text-base print:text-sm'}`}>{title}</p>
          {business.logoUrl && (
            <img
              src={resolveImageUrl(business.logoUrl)}
              alt=""
              className={`mx-auto my-1 object-contain ${roll ? 'h-10 max-w-[140px]' : 'h-14 print:h-12 max-w-[220px]'}`}
            />
          )}
          <h2 className={roll ? 'text-lg font-bold' : 'text-3xl print:text-2xl font-semibold'}>{business.name}</h2>
          {business.address && <p className="text-ink-secondary">{business.address}</p>}
          {(business.phone || business.email) && (
            <p className="text-ink-secondary">{[business.phone, business.email].filter(Boolean).join(', ')}</p>
          )}
          {business.gstin && <p className="font-medium">GSTIN: {business.gstin}</p>}
          {STAMPS.includes(status) && (
            <p className={roll ? 'mt-1' : 'mt-2 sm:mt-0 print:mt-0 sm:absolute print:absolute right-4 top-4'}>
              <StatusBadge status={status} />
            </p>
          )}
        </header>

        <div className={roll ? '' : 'sm:grid sm:grid-cols-2 print:grid print:grid-cols-2'}>
          <div
            className={`min-w-0 [overflow-wrap:anywhere] px-4 py-3 print:py-2 border-b border-line-strong ${
              roll ? '' : 'sm:border-b-0 print:border-b-0 sm:border-r print:border-r'
            }`}
          >
            <p className="text-ink-secondary">{partyLabel}</p>
            {party.logoUrl && (
              <img
                src={resolveImageUrl(party.logoUrl)}
                alt={`${party.name} logo`}
                className="h-12 max-w-[160px] object-contain my-1"
              />
            )}
            <p className="font-display text-lg print:text-base font-bold">{party.name}</p>
            {party.address && <p>{party.address}</p>}
            {(party.phone || party.email) && <p>{[party.phone, party.email].filter(Boolean).join(', ')}</p>}
            {party.gstin && <p className="font-medium">GSTIN: {party.gstin}</p>}
          </div>
          <dl className="px-4 py-3 print:py-2 space-y-0.5">
            {shownFacts.map((f) => (
              <div key={f.label} className="flex justify-between gap-4">
                <dt className="text-ink-secondary">{f.label}</dt>
                <dd className="font-medium text-right break-words min-w-0">{f.value}</dd>
              </div>
            ))}
          </dl>
        </div>

        {items.length > 0 && (
          <table className="w-full border-collapse border-y border-line-strong">
            <thead>
              <tr className="border-b border-line-strong text-left align-bottom bg-surface-subtle text-brand [print-color-adjust:exact]">
                {!roll && <th className={`${cell} ${only.wide} font-semibold`}>No.</th>}
                <th className={`${cell} ${many ? 'min-w-[9rem]' : ''} font-semibold`}>{isReceipt ? 'For' : 'Item'}</th>
                {columns.map((c) => (
                  <th key={c.head} className={`${cell} ${only.wide} font-semibold text-right`}>
                    {c.head}
                  </th>
                ))}
                <th className={`${cell} font-semibold text-right`}>Amount</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line print:leading-snug">
              {items.map((it, idx) => (
                <tr key={idx} className="align-top break-inside-avoid">
                  {!roll && <td className={`${cell} ${only.wide} text-ink-secondary`}>{idx + 1}</td>}
                  <td className={cell}>
                    <p className="font-medium">{it.name}</p>
                    {it.code && !roll && <p className="text-xs text-ink-secondary">{it.code}</p>}
                    {hsnBelowName && it.hsnSac && <p className="text-xs text-ink-secondary">HSN/SAC {it.hsnSac}</p>}
                    {show.batch !== false &&
                      it.batches?.map((x) => (
                        <p key={x.batchNumber} className="text-xs text-ink-secondary">
                          {[
                            x.batchNumber && `Batch ${x.batchNumber}`,
                            x.expiryDate && `Expires ${formatDate(x.expiryDate)}`,
                          ]
                            .filter(Boolean)
                            .join(', ')}
                        </p>
                      ))}
                    {!isReceipt && (
                      <p className={`text-ink-secondary ${roll ? '' : only.narrow}`}>{inOneLine(it)}</p>
                    )}
                  </td>
                  {columns.map((c) => (
                    <td key={c.head} className={`${cell} ${only.wide} text-right`}>
                      {c.value(it)}
                    </td>
                  ))}
                  <td className={`${cell} text-right font-medium whitespace-nowrap`}>{money(it.lineTotal)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}

        <div
          className={`px-4 py-3 print:py-2 ${roll ? 'space-y-3' : 'flex flex-col-reverse gap-5 sm:flex-row print:flex-row sm:justify-between print:justify-between'}`}
        >
          <div className="min-w-0 max-w-md space-y-2.5 break-words">
            {shownRemarks.map((r) => (
              <div key={r.label}>
                <p className="font-semibold">{r.label}</p>
                <p className="text-ink-secondary whitespace-pre-line">{r.text}</p>
              </div>
            ))}
            {design === 'detailed' && withGst && !isReceipt && (
              <table className="border-collapse border border-line-strong">
                <thead>
                  <tr className="border-b border-line-strong text-left">
                    <th className="px-2 py-1 font-semibold">GST rate</th>
                    <th className="px-2 py-1 font-semibold text-right">Taxable value</th>
                    <th className="px-2 py-1 font-semibold text-right">GST</th>
                  </tr>
                </thead>
                <tbody>
                  {gstRates.map((rate) => (
                    <tr key={rate}>
                      <td className="px-2 py-0.5">{formatNumber(rate)}%</td>
                      <td className="px-2 py-0.5 text-right">{money(sumAt(rate, taxable))}</td>
                      <td className="px-2 py-0.5 text-right">{money(sumAt(rate, (it) => Number(it.taxAmount)))}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
          <div className="w-full sm:w-72 print:w-72 shrink-0 max-w-full">
            <Sums rows={sumRows} />
          </div>
        </div>

        {(footerText || signatory) && (
          <footer
            className={`break-inside-avoid px-4 py-3 print:py-2 border-t border-line-strong gap-4 ${
              roll ? 'space-y-3' : 'flex flex-col sm:flex-row print:flex-row sm:items-end print:items-end'
            }`}
          >
            {footerText && <p className="text-ink-secondary whitespace-pre-line">{footerText}</p>}
            {signatory && <SignatoryBlock signatory={signatory} businessName={business.name} />}
          </footer>
        )}
      </div>
    </article>
  );
}
