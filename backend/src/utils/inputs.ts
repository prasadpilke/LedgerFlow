import { z } from 'zod';

/** Above this a quantity or a rate is a typing mistake, and the total would not fit in the database. */
export const MAX_NUMBER = 99_999_999;

/** YYYY-MM-DD from 2000 on, and a day that exists: 31 February is refused here, not in the database. */
export const isoDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Enter a date')
  .refine((value) => {
    const date = new Date(`${value}T00:00:00Z`);
    return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(value);
  }, 'This date does not exist')
  .refine((value) => value >= '2000-01-01', 'This date is too long ago. Check the year');
