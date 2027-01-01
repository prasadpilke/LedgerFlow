/** Works out who is calling from the login token, in the header or in the cookie. What they may do is decided later, per business. */

import type { NextFunction, Request, Response } from 'express';
import { and, eq } from 'drizzle-orm';
import { authIdentities, users } from '../database/schema.js';
import type { AppDb, AuthProvider, AuthUserIdentity, DatabaseProvider } from '../providers/interfaces.js';
import { UnauthorizedError } from '../utils/errors.js';
import { verifyPlatformAdminToken } from '../utils/platformAdminJwt.js';
import { verifyUserToken } from '../utils/userJwt.js';

export const ACCESS_TOKEN_COOKIE = 'lf_access_token';
export const REFRESH_TOKEN_COOKIE = 'lf_refresh_token';
export const ORG_ID_COOKIE = 'lf_org_id';

/** Read on every request, so it leaves out the profile photo. */
const sessionUserColumns = {
  id: users.id,
  email: users.email,
  fullName: users.fullName,
  emailVerified: users.emailVerified,
  isActive: users.isActive,
  platformRole: users.platformRole,
  mobileNumber: users.mobileNumber,
};

/**
 * A mobile user can type any contact email into their profile. Until that email is verified it must
 * not let an email login attach itself to their account.
 */
export async function assertEmailLinkAllowed(
  tx: AppDb,
  user: { id: string; mobileNumber: string | null; emailVerified: boolean },
  identity: AuthUserIdentity,
): Promise<void> {
  if (!user.mobileNumber || user.emailVerified) return;
  const [linked] = await tx
    .select({ id: authIdentities.id })
    .from(authIdentities)
    .where(
      and(
        eq(authIdentities.userId, user.id),
        eq(authIdentities.provider, identity.provider),
        eq(authIdentities.providerUserId, identity.providerUserId),
      ),
    )
    .limit(1);
  if (!linked) throw new UnauthorizedError('Sign in with your mobile number and OTP instead');
}

export function extractAccessToken(req: Request): string | null {
  const authHeader = req.headers.authorization;
  if (authHeader && authHeader.startsWith('Bearer ')) {
    const token = authHeader.slice(7).trim();
    if (token) return token;
  }
  const cookieToken = req.cookies?.[ACCESS_TOKEN_COOKIE];
  if (typeof cookieToken === 'string' && cookieToken.trim()) {
    return cookieToken.trim();
  }
  return null;
}

export function createAuthenticateMiddleware(authProvider: AuthProvider, dbProvider: DatabaseProvider) {
  return async (req: Request, _res: Response, next: NextFunction): Promise<void> => {
    try {
      const token = extractAccessToken(req);
      if (!token) {
        throw new UnauthorizedError('Authentication required');
      }

      const platformAdmin = verifyPlatformAdminToken(token, 'access');
      if (platformAdmin) {
        const [adminUser] = await dbProvider.db
          .select(sessionUserColumns)
          .from(users)
          .where(eq(users.id, platformAdmin.sub))
          .limit(1);

        if (!adminUser || !adminUser.isActive || adminUser.platformRole !== 'SUPER_ADMIN') {
          throw new UnauthorizedError('Super Admin session is invalid or inactive');
        }

        req.auth = {
          userId: adminUser.id,
          email: adminUser.email,
          fullName: adminUser.fullName,
          emailVerified: adminUser.emailVerified,
          mobileNumber: null,
          platformRole: 'SUPER_ADMIN',
          accessToken: token,
        };
        return next();
      }

      const mobileUserId = verifyUserToken(token, 'access');
      if (mobileUserId) {
        const [user] = await dbProvider.db
          .select(sessionUserColumns)
          .from(users)
          .where(eq(users.id, mobileUserId))
          .limit(1);
        if (!user || !user.isActive || user.platformRole === 'SUPER_ADMIN') {
          throw new UnauthorizedError('User account is deactivated');
        }
        req.auth = {
          userId: user.id,
          email: user.email,
          mobileNumber: user.mobileNumber,
          fullName: user.fullName,
          emailVerified: user.emailVerified,
          platformRole: 'USER',
          accessToken: token,
        };
        return next();
      }

      // Legacy email/password session (accounts created before mobile OTP)
      const identity = await authProvider.verifyToken(token);

      const userRow = await dbProvider.transaction(async (tx) => {
        const existingIdentity = await tx
          .select({
            userId: authIdentities.userId,
            email: users.email,
            fullName: users.fullName,
            emailVerified: users.emailVerified,
            isActive: users.isActive,
            platformRole: users.platformRole,
            mobileNumber: users.mobileNumber,
          })
          .from(authIdentities)
          .innerJoin(users, eq(users.id, authIdentities.userId))
          .where(
            and(
              eq(authIdentities.provider, identity.provider),
              eq(authIdentities.providerUserId, identity.providerUserId),
            ),
          )
          .limit(1);

        if (existingIdentity.length > 0) {
          const found = existingIdentity[0];
          if (!found.isActive) {
            throw new UnauthorizedError('User account is deactivated');
          }
          if (identity.emailVerified && !found.emailVerified) {
            await tx
              .update(users)
              .set({ emailVerified: true, updatedAt: new Date() })
              .where(eq(users.id, found.userId));
          }
          return {
            userId: found.userId,
            email: found.email,
            fullName: found.fullName,
            emailVerified: identity.emailVerified || found.emailVerified,
            mobileNumber: found.mobileNumber,
            platformRole: (found.platformRole === 'SUPER_ADMIN' ? 'SUPER_ADMIN' : 'USER') as
              | 'USER'
              | 'SUPER_ADMIN',
          };
        }

        // First login via external auth provider (e.g., email verification link or invite)
        const existingByEmail = await tx
          .select(sessionUserColumns)
          .from(users)
          .where(eq(users.email, identity.email.toLowerCase()))
          .limit(1);

        let userId: string;
        let fullName = identity.fullName || identity.email.split('@')[0];
        let mobileNumber: string | null = null;
        let platformRole: 'USER' | 'SUPER_ADMIN' = 'USER';

        if (existingByEmail.length > 0) {
          if (!existingByEmail[0].isActive) {
            throw new UnauthorizedError('User account is deactivated');
          }
          await assertEmailLinkAllowed(tx, existingByEmail[0], identity);
          userId = existingByEmail[0].id;
          fullName = existingByEmail[0].fullName;
          mobileNumber = existingByEmail[0].mobileNumber;
          platformRole =
            existingByEmail[0].platformRole === 'SUPER_ADMIN' ? 'SUPER_ADMIN' : 'USER';
        } else {
          const inserted = await tx
            .insert(users)
            .values({
              email: identity.email.toLowerCase(),
              fullName,
              emailVerified: identity.emailVerified,
            })
            .returning();
          userId = inserted[0].id;
        }

        await tx
          .insert(authIdentities)
          .values({
            userId,
            provider: identity.provider,
            providerUserId: identity.providerUserId,
          })
          .onConflictDoNothing();

        return {
          userId,
          email: identity.email.toLowerCase(),
          fullName,
          emailVerified: identity.emailVerified,
          mobileNumber,
          platformRole,
        };
      });

      req.auth = {
        ...userRow,
        accessToken: token,
      };

      next();
    } catch (error) {
      next(error);
    }
  };
}

