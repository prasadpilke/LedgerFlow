import { Decimal } from 'decimal.js';
import { dec, round2 } from './money.js';

const GST_STATE_NAMES: Record<string, string> = {
  '01': 'Jammu & Kashmir',
  '02': 'Himachal Pradesh',
  '03': 'Punjab',
  '04': 'Chandigarh',
  '05': 'Uttarakhand',
  '06': 'Haryana',
  '07': 'Delhi',
  '08': 'Rajasthan',
  '09': 'Uttar Pradesh',
  '10': 'Bihar',
  '11': 'Sikkim',
  '12': 'Arunachal Pradesh',
  '13': 'Nagaland',
  '14': 'Manipur',
  '15': 'Mizoram',
  '16': 'Tripura',
  '17': 'Meghalaya',
  '18': 'Assam',
  '19': 'West Bengal',
  '20': 'Jharkhand',
  '21': 'Odisha',
  '22': 'Chhattisgarh',
  '23': 'Madhya Pradesh',
  '24': 'Gujarat',
  '26': 'Dadra & Nagar Haveli and Daman & Diu',
  '27': 'Maharashtra',
  '29': 'Karnataka',
  '30': 'Goa',
  '31': 'Lakshadweep',
  '32': 'Kerala',
  '33': 'Tamil Nadu',
  '34': 'Puducherry',
  '35': 'Andaman & Nicobar Islands',
  '36': 'Telangana',
  '37': 'Andhra Pradesh',
  '38': 'Ladakh',
};

export const GSTIN_REGEX = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z]{1}[1-9A-Z]{1}Z[0-9A-Z]{1}$/;

/** A business without a GSTIN cannot charge GST, so all its bills are Non-GST. */
export function canChargeGst(org: { gstRegistered: boolean; gstin: string | null }): boolean {
  return org.gstRegistered && Boolean(org.gstin?.trim());
}

/** Numeric state code used on GST documents, from a GSTIN or a state name. */
export function gstStateCode(source: { gstin?: string | null; state?: string | null }): number | null {
  const fromGstin = source.gstin?.trim().slice(0, 2) ?? '';
  if (GST_STATE_NAMES[fromGstin]) return Number(fromGstin);
  const normalize = (name: string) => name.toLowerCase().replace(/&/g, 'and').replace(/[^a-z]/g, '');
  const wanted = normalize(source.state ?? '');
  const match = Object.entries(GST_STATE_NAMES).find(([, name]) => normalize(name) === wanted);
  return match ? Number(match[0]) : null;
}

/** The first two digits of a GSTIN are the state code. */
export function stateFromGstin(gstin: string | null | undefined): string | null {
  return GST_STATE_NAMES[gstin?.trim().slice(0, 2) ?? ''] ?? null;
}

export interface GstLineInput {
  quantity: string | number;
  unitPrice: string | number;
  discountPercent?: string | number;
  /** Rupee discount on the line. Used instead of the percentage when given. */
  discountAmount?: string | number;
  taxRate: string | number;
  isTaxExempt: boolean;
  gstApplicable: boolean;
  isInterState: boolean;
}

export interface GstLineResult {
  grossAmount: string;
  discountAmount: string;
  taxableAmount: string;
  cgstRate: string;
  cgstAmount: string;
  sgstRate: string;
  sgstAmount: string;
  igstRate: string;
  igstAmount: string;
  taxAmount: string;
  lineTotal: string;
}

/**
 * Computes line-item discount, taxable value, CGST/SGST or IGST split, and line total
 * using exact decimal arithmetic (ROUND_HALF_UP). Prices are base rates; GST is added on top.
 */
export function calculateGstLine(input: GstLineInput): GstLineResult {
  const qty = dec(input.quantity);
  const price = dec(input.unitPrice);
  const effectiveTaxRate =
    !input.gstApplicable || input.isTaxExempt ? new Decimal(0) : dec(input.taxRate);

  const gross = qty.mul(price);
  const discount =
    input.discountAmount !== undefined
      ? dec(input.discountAmount)
      : gross.mul(dec(input.discountPercent ?? 0)).div(100);
  const taxable = gross.minus(discount);
  const taxTotal = taxable.mul(effectiveTaxRate).div(100);

  const roundedTaxable = new Decimal(round2(taxable));
  const roundedTax = new Decimal(round2(taxTotal));

  let cgstRate = new Decimal(0);
  let sgstRate = new Decimal(0);
  let igstRate = new Decimal(0);
  let cgstAmount = new Decimal(0);
  let sgstAmount = new Decimal(0);
  let igstAmount = new Decimal(0);

  if (effectiveTaxRate.gt(0)) {
    if (input.isInterState) {
      igstRate = effectiveTaxRate;
      igstAmount = roundedTax;
    } else {
      cgstRate = effectiveTaxRate.div(2);
      sgstRate = effectiveTaxRate.div(2);
      // Split tax evenly, assigning any 0.01 rounding remainder consistently
      cgstAmount = new Decimal(round2(roundedTax.div(2)));
      sgstAmount = roundedTax.minus(cgstAmount);
    }
  }

  const lineTotal = roundedTaxable.plus(roundedTax);

  return {
    grossAmount: round2(gross),
    discountAmount: round2(discount),
    taxableAmount: round2(roundedTaxable),
    cgstRate: cgstRate.toFixed(4),
    cgstAmount: round2(cgstAmount),
    sgstRate: sgstRate.toFixed(4),
    sgstAmount: round2(sgstAmount),
    igstRate: igstRate.toFixed(4),
    igstAmount: round2(igstAmount),
    taxAmount: round2(roundedTax),
    lineTotal: round2(lineTotal),
  };
}

