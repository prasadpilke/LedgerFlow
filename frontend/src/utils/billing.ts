import { Decimal } from 'decimal.js';
import type { OrganizationMembershipSummary } from '../types/api';

/** GST can only be charged by a registered business that has saved its GSTIN. */
export function canChargeGst(org: OrganizationMembershipSummary | null): boolean {
  return Boolean(org?.gstRegistered && org.gstin);
}

/** Typed numbers can be empty or half-finished ("-", "."); those count as zero in previews. */
export function toDecimal(value: string | number): Decimal {
  const num = Number(value);
  return new Decimal(Number.isFinite(num) ? num : 0);
}

const round = (value: Decimal) => value.toDecimalPlaces(2, Decimal.ROUND_HALF_UP);

/** One bill line, rounded the way the server rounds it. GST is added on top of the taxable value. */
export function calcLine(line: {
  quantity: string;
  unitPrice: string;
  discountType?: 'percent' | 'amount';
  discount?: string;
  taxRate: string;
  gstEnabled: boolean;
}) {
  const gross = toDecimal(line.quantity).mul(toDecimal(line.unitPrice));
  const discount = toDecimal(line.discount ?? 0);
  const off = line.discountType === 'amount' ? discount : gross.mul(discount).div(100);
  const taxable = gross.minus(off);
  const tax = line.gstEnabled ? round(taxable.mul(toDecimal(line.taxRate)).div(100)) : new Decimal(0);
  return {
    gross: round(gross),
    discount: round(off),
    taxable: round(taxable),
    tax,
    total: round(taxable).plus(tax),
  };
}
