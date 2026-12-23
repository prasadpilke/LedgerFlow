import { z } from 'zod';

/** Returns the E.164 form (+91XXXXXXXXXX) or null when the input is not an Indian mobile number. */
export function normalizeMobile(raw: string): string | null {
  const match = /^(?:\+?91|0)?([6-9]\d{9})$/.exec(raw.replace(/[\s-]/g, ''));
  return match ? `+91${match[1]}` : null;
}

export const mobileNumberSchema = z.string().transform((raw, ctx) => {
  const mobile = normalizeMobile(raw);
  if (!mobile) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: 'Enter a valid 10-digit mobile number',
    });
    return z.NEVER;
  }
  return mobile;
});
