import type { NextFunction, Request, Response } from 'express';
import { and, asc, eq } from 'drizzle-orm';
import { z } from 'zod';
import { organizationMemberships, organizations } from '../database/schema.js';
import { loadEffectiveAccess } from '../modules/organizations/effectivePermissions.js';
import type { DatabaseProvider } from '../providers/interfaces.js';
import { ForbiddenError, UnauthorizedError } from '../utils/errors.js';
import { ORG_ID_COOKIE } from './authenticate.js';

const uuidSchema = z.string().uuid();

/**
 * Strict business guard for every business-scoped route. The requested business id
 * (X-Business-Id header, SSE query or cookie) is only a hint: the active membership is
 * re-checked in the database on every request and req.tenant is the only id routes may use.
 */
export function createRequireBusinessContextMiddleware(dbProvider: DatabaseProvider) {
  return async (req: Request, _res: Response, next: NextFunction): Promise<void> => {
    try {
      if (!req.auth) {
        throw new UnauthorizedError('Authentication required');
      }

      if (req.auth.platformRole === 'SUPER_ADMIN') {
        throw new ForbiddenError('Platform Super Admin accounts cannot access tenant ERP workspaces');
      }

      const headerOrgId = req.headers['x-business-id'] || req.headers['x-organization-id'];
      const queryOrgId = typeof req.query?.businessId === 'string' ? req.query.businessId : null;
      const requestedOrgIdRaw =
        typeof headerOrgId === 'string' && headerOrgId.trim()
          ? headerOrgId.trim()
          : queryOrgId && queryOrgId.trim()
            ? queryOrgId.trim()
            : typeof req.cookies?.[ORG_ID_COOKIE] === 'string' && req.cookies[ORG_ID_COOKIE].trim()
              ? req.cookies[ORG_ID_COOKIE].trim()
              : null;

      if (requestedOrgIdRaw && !uuidSchema.safeParse(requestedOrgIdRaw).success) {
        throw new ForbiddenError('Invalid organization identifier');
      }

      const db = dbProvider.db;

      const membershipRows = await db
        .select({
          membershipId: organizationMemberships.id,
          organizationId: organizationMemberships.organizationId,
          isOwner: organizationMemberships.isOwner,
          membershipActive: organizationMemberships.isActive,
          orgActive: organizations.isActive,
        })
        .from(organizationMemberships)
        .innerJoin(organizations, eq(organizations.id, organizationMemberships.organizationId))
        .where(
          requestedOrgIdRaw
            ? and(
                eq(organizationMemberships.userId, req.auth.userId),
                eq(organizationMemberships.organizationId, requestedOrgIdRaw),
              )
            : and(
                eq(organizationMemberships.userId, req.auth.userId),
                eq(organizationMemberships.isActive, true),
                eq(organizations.isActive, true),
              ),
        )
        .orderBy(asc(organizationMemberships.createdAt))
        .limit(1);

      if (membershipRows.length === 0) {
        throw new ForbiddenError(
          requestedOrgIdRaw
            ? 'You do not have access to this organization'
            : 'No active business organization found. Please complete onboarding.',
        );
      }

      const membership = membershipRows[0];
      if (!membership.membershipActive || !membership.orgActive) {
        throw new ForbiddenError('Your organization membership is inactive');
      }

      const access = (
        await loadEffectiveAccess(db, membership.organizationId, [
          {
            membershipId: membership.membershipId,
            userId: req.auth.userId,
            isOwner: membership.isOwner,
          },
        ])
      ).get(membership.membershipId)!;

      req.tenant = {
        organizationId: membership.organizationId,
        membershipId: membership.membershipId,
        isOwner: membership.isOwner,
        roles: access.roles,
        permissions: access.permissions,
      };

      next();
    } catch (error) {
      next(error);
    }
  };
}

