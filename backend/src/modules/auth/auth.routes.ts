import bcrypt from 'bcryptjs';
import { Router, type Request, type Response } from 'express';
import { eq, sql } from 'drizzle-orm';
import { z } from 'zod';
import { env } from '../../config/env.js';
import { authIdentities, organizationMemberships, organizations, users } from '../../database/schema.js';
import {
  ACCESS_TOKEN_COOKIE,
  assertEmailLinkAllowed,
  createAuthenticateMiddleware,
  ORG_ID_COOKIE,
  REFRESH_TOKEN_COOKIE,
} from '../../middleware/authenticate.js';
import { authRateLimiter } from '../../middleware/rateLimiters.js';
import { createRequireBusinessContextMiddleware } from '../../middleware/requireBusinessContext.js';
import { validateBody } from '../../middleware/validate.js';
import type { AuthProvider, AuthSession, DatabaseProvider } from '../../providers/interfaces.js';
import { getCookieBaseOptions } from '../../utils/cookies.js';
import { BadRequestError, ConflictError, ForbiddenError, UnauthorizedError } from '../../utils/errors.js';
import { createOtpProvider } from '../../providers/otp/index.js';
import { mobileNumberSchema } from '../../utils/mobile.js';
import { signPlatformAdminTokens, verifyPlatformAdminToken } from '../../utils/platformAdminJwt.js';
import { signUserSession, verifyUserToken } from '../../utils/userJwt.js';
import { onboardingSchema, OrganizationService } from '../organizations/organization.service.js';
import { OtpService } from './otp.service.js';
import { ProfileService, updateProfileSchema } from './profile.service.js';

const PLACEHOLDER_NAME = 'New User';

const CLOSED_ACCESS = {
  staff_off: 'Your staff access is inactive. Contact your Business Owner.',
  business_on_hold: 'This business account is on hold. Contact LedgerFlow to open it again.',
};

const requestOtpSchema = z.object({ mobileNumber: mobileNumberSchema });

const verifyOtpSchema = z.object({
  mobileNumber: mobileNumberSchema,
  otp: z.string().trim().regex(/^\d{6}$/, 'Enter the 6-digit OTP'),
});

const loginSchema = z
  .object({
    email: z.string().trim().optional(),
    identifier: z.string().trim().optional(),
    organizationName: z.string().trim().max(200).optional(),
    password: z.string().min(1, 'Password is required'),
    /** Sent by the login page of the Super Admin, which lets nobody else in. */
    adminOnly: z.boolean().optional(),
  })
  .superRefine((data, ctx) => {
    const rawId = (data.identifier || data.email || '').trim();
    if (!rawId) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['email'],
        message: 'Enter your email address or employee ID',
      });
      return;
    }
    if (rawId.includes('@')) {
      const check = z.string().email().safeParse(rawId);
      if (!check.success) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['email'],
          message: 'Enter a valid email address',
        });
      }
    } else if (!/^[A-Za-z0-9_-]{2,40}$/.test(rawId)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['email'],
        message: 'Enter a valid email address or Employee ID (e.g. EMP-0002)',
      });
    }
  });

const forgotPasswordSchema = z.object({
  email: z.string().trim().toLowerCase().email('Enter a valid email address'),
});

const resetPasswordSchema = z.object({
  accessToken: z.string().min(1).optional(),
  newPassword: z.string().min(8).max(128),
});

const switchOrgSchema = z.object({
  organizationId: z.string().uuid(),
});

function setSessionCookies(res: Response, session: AuthSession, orgId?: string): void {
  const cookieOpts = getCookieBaseOptions();
  res.cookie(ACCESS_TOKEN_COOKIE, session.accessToken, {
    ...cookieOpts,
    maxAge: 1000 * 60 * 60 * 24,
  });
  res.cookie(REFRESH_TOKEN_COOKIE, session.refreshToken, {
    ...cookieOpts,
    maxAge: 1000 * 60 * 60 * 24 * 30,
  });
  if (orgId) {
    res.cookie(ORG_ID_COOKIE, orgId, {
      ...cookieOpts,
      maxAge: 1000 * 60 * 60 * 24 * 30,
    });
  }
}

function clearSessionCookies(res: Response): void {
  const cookieOpts = getCookieBaseOptions();
  res.clearCookie(ACCESS_TOKEN_COOKIE, cookieOpts);
  res.clearCookie(REFRESH_TOKEN_COOKIE, cookieOpts);
  res.clearCookie(ORG_ID_COOKIE, cookieOpts);
}

/** Login with a mobile code or an email and password, staying logged in, logging out, and resetting a password. */
export function createAuthRouter(authProvider: AuthProvider, dbProvider: DatabaseProvider): Router {
  const router = Router();
  const orgService = new OrganizationService(dbProvider);
  const otpService = new OtpService(dbProvider, createOtpProvider());
  const profileService = new ProfileService(dbProvider);
  const authenticate = createAuthenticateMiddleware(authProvider, dbProvider);
  const requireBusinessContext = createRequireBusinessContextMiddleware(dbProvider);

  router.get('/config', (_req: Request, res: Response) => {
    res.json({
      success: true,
      data: {
        otpProvider: env.OTP_PROVIDER,
      },
    });
  });

  router.post(
    '/request-otp',
    authRateLimiter,
    validateBody(requestOtpSchema),
    async (req: Request, res: Response, next) => {
      try {
        const data = await otpService.requestOtp(req.body.mobileNumber);
        res.json({ success: true, data: { mobileNumber: req.body.mobileNumber, ...data } });
      } catch (err) {
        next(err);
      }
    },
  );

  router.post(
    '/verify-otp',
    authRateLimiter,
    validateBody(verifyOtpSchema),
    async (req: Request, res: Response, next) => {
      try {
        const { mobileNumber, otp } = req.body as z.infer<typeof verifyOtpSchema>;
        await otpService.verifyOtp(mobileNumber, otp);

        await dbProvider.db
          .insert(users)
          .values({ mobileNumber, phone: mobileNumber, fullName: PLACEHOLDER_NAME })
          .onConflictDoNothing({ target: users.mobileNumber });
        const [user] = await dbProvider.db
          .update(users)
          .set({ lastLoginAt: new Date(), updatedAt: new Date() })
          .where(eq(users.mobileNumber, mobileNumber))
          .returning();

        if (!user.isActive || user.platformRole === 'SUPER_ADMIN') {
          throw new ForbiddenError('This account is deactivated. Contact LedgerFlow to open it again.');
        }
        const memberships = await orgService.getUserMemberships(user.id);
        const closed = memberships.length === 0 && (await orgService.closedAccess(user.id));
        if (closed) throw new ForbiddenError(CLOSED_ACCESS[closed]);

        // Drop any business cookie left by the previous person on this device
        clearSessionCookies(res);
        setSessionCookies(res, signUserSession(user.id), memberships[0]?.organizationId);
        res.json({
          success: true,
          data: {
            user: { id: user.id, mobileNumber, fullName: user.fullName },
            memberships,
            requiresOnboarding: memberships.length === 0,
          },
        });
      } catch (err) {
        next(err);
      }
    },
  );

  // Lets an account created with email/password move to mobile OTP sign-in
  router.post(
    '/link-mobile',
    authRateLimiter,
    authenticate,
    validateBody(verifyOtpSchema),
    async (req: Request, res: Response, next) => {
      try {
        const { mobileNumber, otp } = req.body as z.infer<typeof verifyOtpSchema>;
        if (req.auth!.platformRole === 'SUPER_ADMIN' || req.auth!.mobileNumber) {
          throw new BadRequestError('A mobile number cannot be linked to this account');
        }
        await otpService.verifyOtp(mobileNumber, otp);
        const [taken] = await dbProvider.db
          .select({ id: users.id })
          .from(users)
          .where(eq(users.mobileNumber, mobileNumber))
          .limit(1);
        if (taken) {
          throw new ConflictError('This mobile number already belongs to another account');
        }
        await dbProvider.db
          .update(users)
          .set({ mobileNumber, phone: mobileNumber, updatedAt: new Date() })
          .where(eq(users.id, req.auth!.userId));
        res.json({ success: true, data: { mobileNumber } });
      } catch (err) {
        next(err);
      }
    },
  );

  // Legacy email / Employee ID sign-in: Platform Super Admin and accounts without a linked mobile
  router.post(
    '/login',
    authRateLimiter,
    validateBody(loginSchema),
    async (req: Request, res: Response, next) => {
      try {
        const rawIdentifier = String(req.body.identifier || req.body.email || '').trim();
        const orgHint = String(req.body.organizationName || '').trim().toLowerCase();
        const password = String(req.body.password);

        const adminOnly = req.body.adminOnly === true;
        let loginEmail = rawIdentifier.toLowerCase();
        let preferredOrgId: string | undefined;

        // Support Employee ID login (e.g. EMP-0002) by safely resolving mapped organization email before Supabase Auth
        if (!adminOnly && !rawIdentifier.includes('@')) {
          const empCode = rawIdentifier.toUpperCase();
          const matchedMembers = await dbProvider.db
            .select({
              email: users.email,
              userActive: users.isActive,
              membershipActive: organizationMemberships.isActive,
              orgActive: organizations.isActive,
              organizationId: organizations.id,
              orgName: organizations.name,
              orgSlug: organizations.slug,
            })
            .from(organizationMemberships)
            .innerJoin(users, eq(users.id, organizationMemberships.userId))
            .innerJoin(organizations, eq(organizations.id, organizationMemberships.organizationId))
            .where(sql`UPPER(${organizationMemberships.employeeCode}) = ${empCode}`);

          const filteredByOrg = orgHint
            ? matchedMembers.filter(
                (m) => m.orgName.toLowerCase() === orgHint || m.orgSlug.toLowerCase() === orgHint,
              )
            : matchedMembers;

          if (filteredByOrg.length === 0) {
            throw new UnauthorizedError('Invalid Employee ID or password');
          }

          const activeMatches = filteredByOrg.filter(
            (m) => m.userActive && m.membershipActive && m.orgActive,
          );
          if (activeMatches.length === 0) {
            clearSessionCookies(res);
            throw new ForbiddenError(
              'Your employee account or organization access is inactive. Contact your Business Owner.',
            );
          }

          if (activeMatches.length > 1) {
            throw new BadRequestError(
              'Multiple businesses use this Employee ID. Enter your Business Name or sign in with your employee email address.',
            );
          }

          loginEmail = (activeMatches[0].email ?? '').toLowerCase();
          preferredOrgId = activeMatches[0].organizationId;
        }

        // Handle Platform Super Admin sign-in using bcrypt password hash in PostgreSQL + signed JWT
        const [maybeAdmin] = await dbProvider.db
          .select()
          .from(users)
          .where(eq(users.email, loginEmail))
          .limit(1);

        if (maybeAdmin && maybeAdmin.platformRole === 'SUPER_ADMIN' && maybeAdmin.passwordHash) {
          if (!maybeAdmin.isActive) {
            clearSessionCookies(res);
            throw new UnauthorizedError('Super Admin account is deactivated');
          }
          const ok = await bcrypt.compare(password, maybeAdmin.passwordHash);
          if (!ok) {
            throw new UnauthorizedError('Invalid email or password');
          }
          await dbProvider.db
            .update(users)
            .set({ lastLoginAt: new Date(), updatedAt: new Date() })
            .where(eq(users.id, maybeAdmin.id));

          const adminSession = signPlatformAdminTokens({ id: maybeAdmin.id, email: loginEmail });
          clearSessionCookies(res);
          setSessionCookies(res, adminSession);

          res.json({
            success: true,
            data: {
              user: {
                id: maybeAdmin.id,
                email: maybeAdmin.email,
                fullName: maybeAdmin.fullName,
                emailVerified: maybeAdmin.emailVerified,
                  role: 'SUPER_ADMIN',
              },
              role: 'SUPER_ADMIN',
              memberships: [],
              requiresOnboarding: false,
            },
          });
          return;
        }

        // The same words as for a wrong password, so that nobody can find out which emails exist
        if (adminOnly) throw new UnauthorizedError('Invalid email or password');

        const { identity, session } = await authProvider.signIn(loginEmail, password);

        const userRow = await dbProvider.transaction(async (tx) => {
          const existing = await tx
            .select()
            .from(users)
            .where(eq(users.email, identity.email.toLowerCase()))
            .limit(1);

          if (existing.length > 0) {
            if (!existing[0].isActive) {
              clearSessionCookies(res);
              throw new UnauthorizedError('Your employee account has been deactivated. Contact your Business Owner.');
            }
            await assertEmailLinkAllowed(tx, existing[0], identity);
            await tx
              .update(users)
              .set({ lastLoginAt: new Date(), updatedAt: new Date() })
              .where(eq(users.id, existing[0].id));
            await tx
              .insert(authIdentities)
              .values({
                userId: existing[0].id,
                provider: identity.provider,
                providerUserId: identity.providerUserId,
              })
              .onConflictDoNothing();
            return existing[0];
          }

          const [created] = await tx
            .insert(users)
            .values({
              email: identity.email.toLowerCase(),
              fullName: identity.fullName || identity.email.split('@')[0],
              emailVerified: identity.emailVerified,
              lastLoginAt: new Date(),
            })
            .returning();

          await tx
            .insert(authIdentities)
            .values({
              userId: created.id,
              provider: identity.provider,
              providerUserId: identity.providerUserId,
            })
            .onConflictDoNothing();

          return created;
        });

        const memberships = await orgService.getUserMemberships(userRow.id);
        const closed = memberships.length === 0 && (await orgService.closedAccess(userRow.id));
        if (closed) {
          clearSessionCookies(res);
          throw new ForbiddenError(CLOSED_ACCESS[closed]);
        }

        const activeOrgId =
          (preferredOrgId && memberships.find((m) => m.organizationId === preferredOrgId)?.organizationId) ||
          memberships[0]?.organizationId;
        setSessionCookies(res, session, activeOrgId);

        const role = userRow.platformRole === 'SUPER_ADMIN' ? 'SUPER_ADMIN' : 'USER';

        res.json({
          success: true,
          data: {
            user: {
              id: userRow.id,
              email: userRow.email,
              mobileNumber: userRow.mobileNumber,
              fullName: userRow.fullName,
              emailVerified: userRow.emailVerified,
              role,
            },
            role,
            memberships,
            requiresOnboarding: memberships.length === 0,
          },
        });
      } catch (err) {
        next(err);
      }
    },
  );

  // No login limit here: the page renews a login by itself, and only a signed token is accepted.
  router.post('/refresh', async (req: Request, res: Response, next) => {
    try {
      const refreshToken = req.cookies?.[REFRESH_TOKEN_COOKIE];
      if (!refreshToken) {
        throw new UnauthorizedError('Refresh token missing');
      }
      const adminPayload = verifyPlatformAdminToken(refreshToken, 'refresh');
      if (adminPayload) {
        const freshSession = signPlatformAdminTokens({
          id: adminPayload.sub,
          email: adminPayload.email,
        });
        setSessionCookies(res, freshSession);
        res.json({ success: true, data: { refreshed: true } });
        return;
      }
      const mobileUserId = verifyUserToken(refreshToken, 'refresh');
      if (mobileUserId) {
        setSessionCookies(res, signUserSession(mobileUserId));
        res.json({ success: true, data: { refreshed: true } });
        return;
      }
      const { session } = await authProvider.refreshSession(refreshToken);
      setSessionCookies(res, session);
      res.json({ success: true, data: { refreshed: true } });
    } catch (err) {
      next(err);
    }
  });

  router.post('/logout', async (req: Request, res: Response) => {
    const token = req.cookies?.[ACCESS_TOKEN_COOKIE];
    if (token && !verifyUserToken(token, 'access')) {
      await authProvider.signOut(token).catch(() => undefined);
    }
    clearSessionCookies(res);
    res.json({ success: true, data: { loggedOut: true } });
  });

  router.post(
    '/forgot-password',
    authRateLimiter,
    validateBody(forgotPasswordSchema),
    async (req: Request, res: Response, next) => {
      try {
        await authProvider.requestPasswordReset(
          req.body.email.toLowerCase(),
          `${env.FRONTEND_URL}/reset-password`,
        );
        res.json({
          success: true,
          data: { message: 'If an account exists for this email, a reset link has been sent.' },
        });
      } catch (err) {
        next(err);
      }
    },
  );

  router.post(
    '/reset-password',
    authRateLimiter,
    validateBody(resetPasswordSchema),
    async (req: Request, res: Response, next) => {
      try {
        const token = req.body.accessToken || req.cookies?.[ACCESS_TOKEN_COOKIE];
        if (!token) {
          throw new UnauthorizedError('Reset token is required');
        }
        await authProvider.resetPassword(token, req.body.newPassword);
        res.json({ success: true, data: { reset: true } });
      } catch (err) {
        next(err);
      }
    },
  );

  router.get('/me', authenticate, async (req: Request, res: Response, next) => {
    try {
      if (req.auth!.platformRole === 'SUPER_ADMIN') {
        res.json({
          success: true,
          data: {
            user: {
              id: req.auth!.userId,
              email: req.auth!.email,
              fullName: req.auth!.fullName,
              emailVerified: req.auth!.emailVerified,
              role: 'SUPER_ADMIN',
            },
            role: 'SUPER_ADMIN',
            memberships: [],
            activeOrganizationId: null,
            roles: ['SUPER_ADMIN'],
            permissions: [],
            requiresOnboarding: false,
          },
        });
        return;
      }

      const [memberships, avatar] = await Promise.all([
        orgService.getUserMemberships(req.auth!.userId),
        profileService.getAvatar(req.auth!.userId),
      ]);
      let activeOrganizationId: string | null = null;
      let permissions: string[] = [];
      let roles: string[] = [];

      if (memberships.length > 0) {
        let resolvedErr: unknown = null;
        await new Promise<void>((resolve) => {
          requireBusinessContext(req, res, (err?: unknown) => {
            resolvedErr = err ?? null;
            resolve();
          });
        });

        // The page or the cookie may still name a business that is closed to them now. Forget it and
        // take the first one they can open.
        if (resolvedErr) {
          res.clearCookie(ORG_ID_COOKIE, getCookieBaseOptions());
          delete req.cookies?.[ORG_ID_COOKIE];
          delete req.headers['x-business-id'];
          delete req.headers['x-organization-id'];
          await new Promise<void>((resolve) => {
            requireBusinessContext(req, res, () => resolve());
          });
        }

        if (req.tenant) {
          activeOrganizationId = req.tenant.organizationId;
          permissions = Array.from(req.tenant.permissions);
          roles = req.tenant.roles;
        }
      }

      const closedAccess =
        memberships.length === 0 ? await orgService.closedAccess(req.auth!.userId) : null;
      res.json({
        success: true,
        data: {
          user: {
            id: req.auth!.userId,
            email: req.auth!.email,
            fullName: req.auth!.fullName,
            emailVerified: req.auth!.emailVerified,
            mobileNumber: req.auth!.mobileNumber,
            ...avatar,
            role: req.auth!.platformRole,
          },
          role: req.auth!.platformRole,
          memberships,
          activeOrganizationId,
          roles,
          permissions,
          closedAccess,
          requiresOnboarding: memberships.length === 0 && !closedAccess,
        },
      });
    } catch (err) {
      next(err);
    }
  });

  router.get('/profile', authenticate, requireBusinessContext, async (req: Request, res: Response, next) => {
    try {
      const data = await profileService.getProfile(req.auth!.userId, req.tenant!.membershipId);
      res.json({ success: true, data });
    } catch (err) {
      next(err);
    }
  });

  router.patch(
    '/profile',
    authenticate,
    requireBusinessContext,
    validateBody(updateProfileSchema),
    async (req: Request, res: Response, next) => {
      try {
        const { organizationId, membershipId } = req.tenant!;
        const data = await profileService.updateProfile(
          { userId: req.auth!.userId, organizationId, membershipId },
          req.body,
        );
        res.json({ success: true, data });
      } catch (err) {
        next(err);
      }
    },
  );

  router.post(
    '/onboarding/complete',
    authenticate,
    validateBody(onboardingSchema),
    async (req: Request, res: Response, next) => {
      try {
        const org = await orgService.createOrganizationFromOnboarding(req.auth!.userId, req.body);
        res.cookie(ORG_ID_COOKIE, org.id, {
          ...getCookieBaseOptions(),
          maxAge: 1000 * 60 * 60 * 24 * 30,
        });
        res.status(201).json({
          success: true,
          data: { organization: org },
        });
      } catch (err) {
        next(err);
      }
    },
  );

  router.post(
    '/switch-organization',
    authenticate,
    validateBody(switchOrgSchema),
    async (req: Request, res: Response, next) => {
      try {
        const memberships = await orgService.getUserMemberships(req.auth!.userId);
        const match = memberships.find((m) => m.organizationId === req.body.organizationId);
        if (!match) {
          throw new ForbiddenError('You do not have active access to this organization');
        }
        res.cookie(ORG_ID_COOKIE, match.organizationId, {
          ...getCookieBaseOptions(),
          maxAge: 1000 * 60 * 60 * 24 * 30,
        });
        res.json({
          success: true,
          data: { activeOrganizationId: match.organizationId },
        });
      } catch (err) {
        next(err);
      }
    },
  );

  return router;
}

