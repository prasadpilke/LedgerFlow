import { ValidationError } from './errors.js';
import { todayIsoDate } from './money.js';

/** The date a number of days after (or, with a minus, before) another one. Both are YYYY-MM-DD. */
export function addDays(date: string, days: number): string {
  const result = new Date(`${date.slice(0, 10)}T00:00:00Z`);
  result.setUTCDate(result.getUTCDate() + days);
  return result.toISOString().slice(0, 10);
}

/** Dates are YYYY-MM-DD, so they compare as text. */
export function assertNotBefore(
  field: string,
  label: string,
  value: string | null | undefined,
  start: string,
  startLabel: string,
): void {
  if (value && value < start) {
    const message = `${label} cannot be before the ${startLabel}`;
    throw new ValidationError(message, { [field]: [message] });
  }
}

/** For things that have already happened, such as money that was paid. */
export function assertNotFuture(field: string, label: string, value: string): void {
  if (value > todayIsoDate()) {
    const message = `${label} cannot be in the future`;
    throw new ValidationError(message, { [field]: [message] });
  }
}

/** The last day to pay, from terms such as "Net 30", "Due in 15 days" or "Due on receipt". */
export function dueDateFromTerms(terms: string | null | undefined, billDate: string): string | null {
  const days = /\d+/.exec(terms ?? '')?.[0] ?? (/receipt/i.test(terms ?? '') ? '0' : null);
  if (days === null || Number(days) > 365) return null;
  return addDays(billDate, Number(days));
}
