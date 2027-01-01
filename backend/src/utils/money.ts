/** Sums with money and dates. Always count with Decimal, because plain numbers lose paise. */

import { Decimal } from 'decimal.js';

Decimal.set({
  precision: 28,
  rounding: Decimal.ROUND_HALF_UP,
});

export function dec(value: string | number | Decimal | null | undefined): Decimal {
  if (value === null || value === undefined || value === '') {
    return new Decimal(0);
  }
  return new Decimal(value);
}

export function round2(value: Decimal.Value): string {
  return new Decimal(value).toDecimalPlaces(2, Decimal.ROUND_HALF_UP).toFixed(2);
}

export function round4(value: Decimal.Value): string {
  return new Decimal(value).toDecimalPlaces(4, Decimal.ROUND_HALF_UP).toFixed(4);
}

/**
 * The part of every rupee of the lines that a discount on the whole bill took off. The stored
 * discount of a bill is that discount plus the ones on its lines.
 */
export function headerDiscountShare(
  totalDiscount: string,
  lines: Array<{ discountAmount: string; lineTotal: string }>,
): Decimal {
  const header = lines.reduce((left, l) => left.minus(dec(l.discountAmount)), dec(totalDiscount));
  const worth = lines.reduce((sum, l) => sum.plus(dec(l.lineTotal)), dec(0));
  return header.gt(0) && worth.gt(0) ? header.div(worth) : dec(0);
}

/**
 * Determine Indian/configured financial year label (e.g., "2026-27") from a YYYY-MM-DD date
 * and the organization's financial year start month (1..12, default 4 for April).
 */
export function getFinancialYear(dateStr: string, startMonth = 4): string {
  const parts = dateStr.split('-').map(Number);
  const year = parts[0] || new Date().getUTCFullYear();
  const month = parts[1] || new Date().getUTCMonth() + 1;

  if (startMonth === 1) {
    return String(year);
  }

  const fyStartYear = month >= startMonth ? year : year - 1;
  const fyEndShort = String((fyStartYear + 1) % 100).padStart(2, '0');
  return `${fyStartYear}-${fyEndShort}`;
}

/** The date in India a number of days after today, as YYYY-MM-DD. */
export function isoDaysAfter(days: number): string {
  const indiaOffset = 5.5 * 3600000;
  return new Date(Date.now() + indiaOffset + days * 86400000).toISOString().slice(0, 10);
}

export function todayIsoDate(): string {
  return isoDaysAfter(0);
}


/** The first day of the financial year a date lies in. */
export function financialYearStart(date: string, startMonth = 4): string {
  const [year, month] = date.split('-').map(Number);
  return `${month >= startMonth ? year : year - 1}-${String(startMonth).padStart(2, '0')}-01`;
}
