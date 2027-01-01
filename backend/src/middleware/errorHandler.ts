import type { NextFunction, Request, Response } from 'express';
import { ZodError } from 'zod';
import { logger } from '../config/logger.js';
import { AppError } from '../utils/errors.js';
import { toFieldErrors } from './validate.js';

const PG_CONNECTION_ERROR_CODES = new Set([
  '28P01', // invalid_password
  '28000', // invalid_authorization_specification
  '08001', // sqlclient_unable_to_establish_sqlconnection
  '08004', // sqlserver_rejected_establishment_of_sqlconnection
  '08006', // connection_failure
  '57P01', // admin_shutdown
  'ECONNREFUSED',
  'ENOTFOUND',
  'ETIMEDOUT',
  'EHOSTUNREACH',
]);

/**
 * The last stop for every error: turns it into one answer format with a message people can read, and hides inner
 * details.
 */
export function errorHandler(
  err: unknown,
  req: Request,
  res: Response,
  _next: NextFunction,
): void {
  const requestId = req.requestId;

  if (err instanceof AppError) {
    res.status(err.statusCode).json({
      success: false,
      error: {
        code: err.code,
        message: err.message,
        ...(requestId ? { requestId } : {}),
        ...(err.details ? { details: err.details } : {}),
      },
    });
    return;
  }

  if (err instanceof ZodError) {
    res.status(422).json({
      success: false,
      error: {
        code: 'VALIDATION_ERROR',
        message: 'Validation failed',
        ...(requestId ? { requestId } : {}),
        details: toFieldErrors(err),
      },
    });
    return;
  }

  const errObj = typeof err === 'object' && err !== null ? (err as Record<string, unknown>) : null;
  const pgCode = errObj && 'code' in errObj && errObj.code ? String(errObj.code) : undefined;

  if (pgCode && PG_CONNECTION_ERROR_CODES.has(pgCode)) {
    logger.error(
      {
        requestId,
        pgCode,
        method: req.method,
        path: req.originalUrl,
      },
      'PostgreSQL connection or authentication error',
    );
    res.status(503).json({
      success: false,
      error: {
        code: 'DATABASE_UNAVAILABLE',
        message: 'Database service is temporarily unavailable or failed authentication. Check database configuration.',
        ...(requestId ? { requestId } : {}),
      },
    });
    return;
  }

  if (pgCode === '3D000') {
    logger.error({ requestId, pgCode, method: req.method, path: req.originalUrl }, 'Database does not exist');
    res.status(503).json({
      success: false,
      error: {
        code: 'DATABASE_NOT_FOUND',
        message: 'Configured database does not exist.',
        ...(requestId ? { requestId } : {}),
      },
    });
    return;
  }

  if (pgCode === '42P01' || pgCode === '42703') {
    logger.error(
      { requestId, pgCode, method: req.method, path: req.originalUrl },
      'Database schema mismatch or pending migrations (missing table or column)',
    );
    res.status(503).json({
      success: false,
      error: {
        code: 'SCHEMA_NOT_MIGRATED',
        message: 'Database schema is not initialized. Please run pending database migrations.',
        ...(requestId ? { requestId } : {}),
      },
    });
    return;
  }

  if (pgCode === '42501') {
    logger.error(
      { requestId, pgCode, method: req.method, path: req.originalUrl },
      'Database role has insufficient privileges',
    );
    res.status(500).json({
      success: false,
      error: {
        code: 'DATABASE_PERMISSION_ERROR',
        message: 'Database permissions are insufficient for this operation.',
        ...(requestId ? { requestId } : {}),
      },
    });
    return;
  }

  if (pgCode === '23505') {
    res.status(409).json({
      success: false,
      error: {
        code: 'CONFLICT',
        message: 'A record with this unique value already exists',
        ...(requestId ? { requestId } : {}),
      },
    });
    return;
  }

  if (pgCode === '23503') {
    res.status(400).json({
      success: false,
      error: {
        code: 'REFERENCE_ERROR',
        message: 'Referenced record does not exist or cannot be removed',
        ...(requestId ? { requestId } : {}),
      },
    });
    return;
  }

  // A number above what the column holds, or a date such as 31 February.
  if (pgCode === '22003' || pgCode === '22007' || pgCode === '22008') {
    res.status(400).json({
      success: false,
      error: {
        code: 'INVALID_VALUE',
        message:
          pgCode === '22003'
            ? 'One of the numbers is too large. Check the quantity and the rate'
            : 'One of the dates does not exist. Check the dates',
        ...(requestId ? { requestId } : {}),
      },
    });
    return;
  }

  if (pgCode === '22P02') {
    res.status(400).json({
      success: false,
      error: {
        code: 'INVALID_IDENTIFIER',
        message: 'Invalid identifier format',
        ...(requestId ? { requestId } : {}),
      },
    });
    return;
  }

  logger.error(
    {
      requestId,
      errCode: pgCode,
      errMessage: err instanceof Error ? err.message : 'Unknown error',
      method: req.method,
      path: req.originalUrl,
      userId: req.auth?.userId,
      organizationId: req.tenant?.organizationId,
    },
    'Unhandled server error',
  );

  res.status(500).json({
    success: false,
    error: {
      code: 'INTERNAL_SERVER_ERROR',
      message: 'An unexpected error occurred. Please try again.',
      ...(requestId ? { requestId } : {}),
    },
  });
}
