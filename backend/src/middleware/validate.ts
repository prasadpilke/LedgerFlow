import type { NextFunction, Request, Response } from 'express';
import type { ZodError, ZodType, ZodTypeDef } from 'zod';
import { ValidationError } from '../utils/errors.js';

/** Groups validation messages by field, in the shape every API error uses. */
export function toFieldErrors(error: ZodError): Record<string, string[]> {
  const fieldErrors: Record<string, string[]> = {};
  for (const issue of error.issues) {
    (fieldErrors[issue.path.join('.') || '_root'] ??= []).push(issue.message);
  }
  return fieldErrors;
}

export function validateBody<T>(schema: ZodType<T, ZodTypeDef, unknown>) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      next(new ValidationError('Validation failed', toFieldErrors(parsed.error)));
      return;
    }
    req.body = parsed.data;
    next();
  };
}
