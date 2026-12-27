import { ValidationError } from './errors.js';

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
