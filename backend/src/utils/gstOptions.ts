/** The GST choices of a product and the rates that exist. */

import type { Decimal } from 'decimal.js';
import { dec } from './money.js';

export const GST_TYPES = ['NOT_APPLICABLE', 'GST', 'EXEMPTED', 'NON_GST'] as const;
export type GstType = (typeof GST_TYPES)[number];

/** Rates offered in the GST dropdown. Keep in step with frontend/src/utils/gstOptions.ts. */
export const GST_RATES = [0, 0.1, 0.25, 1.5, 3, 5, 6, 8.9, 12, 13.8, 14, 18, 28, 40] as const;

export function isStandardGstRate(rate: number): boolean {
  return (GST_RATES as readonly number[]).includes(rate);
}

/** Only the GST type carries a rate. Rows from before GST types only have the exempt flag. */
export function resolveGst(input: {
  gstType?: string | null;
  taxRate: string | number;
  isTaxExempt?: boolean;
}): { gstType: GstType; taxRate: Decimal; isTaxExempt: boolean } {
  const gstType = (input.gstType ?? (input.isTaxExempt ? 'EXEMPTED' : 'GST')) as GstType;
  const taxed = gstType === 'GST';
  return { gstType, taxRate: taxed ? dec(input.taxRate) : dec(0), isTaxExempt: !taxed };
}
