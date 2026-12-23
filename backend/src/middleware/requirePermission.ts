import type { NextFunction, Request, Response } from 'express';
import type { PermissionCode } from '../modules/organizations/constants.js';
import { ForbiddenError, UnauthorizedError } from '../utils/errors.js';

/** Passes when the user holds any one of the listed permissions. */
export function requirePermission(...anyOf: PermissionCode[]) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    if (!req.auth) {
      next(new UnauthorizedError('Authentication required'));
      return;
    }
    if (!req.tenant) {
      next(new ForbiddenError('Organization context required'));
      return;
    }
    if (req.tenant.isOwner) {
      next();
      return;
    }

    if (!anyOf.some((perm) => req.tenant!.permissions.has(perm))) {
      next(new ForbiddenError('Insufficient permissions to perform this action'));
      return;
    }

    next();
  };
}

