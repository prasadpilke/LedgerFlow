import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/pglite';
import request from 'supertest';
import { createApp } from '../app.js';
import { applyMigrations, applySeeds, type SqlRunner } from '../database/migrate.js';
import * as schema from '../database/schema.js';
import type {
  AppDb,
  AuthProvider,
  AuthSession,
  AuthUserIdentity,
  DatabaseProvider,
} from '../providers/interfaces.js';
import { NoopNotificationProvider } from '../providers/notification/noopNotificationProvider.js';
import { LocalStorageProvider } from '../providers/storage/localStorageProvider.js';
import { UnauthorizedError } from '../utils/errors.js';

export class PgliteDatabaseProvider implements DatabaseProvider {
  public readonly client: PGlite;
  public readonly db: AppDb;

  /** Without a folder the data lives in memory and is gone afterwards. */
  constructor(dataDir?: string) {
    this.client = new PGlite(dataDir);
    this.db = drizzle(this.client, { schema }) as unknown as AppDb;
  }

  async migrateAndSeed(): Promise<void> {
    const runner: SqlRunner = {
      query: async (sqlText: string, params?: unknown[]) => {
        if (!params || params.length === 0) {
          const res = await this.client.exec(sqlText);
          const last = res[res.length - 1];
          return { rows: (last?.rows ?? []) as Array<Record<string, unknown>> };
        }
        const res = await this.client.query(sqlText, params);
        return { rows: res.rows as Array<Record<string, unknown>> };
      },
    };
    const migrationsDir = path.resolve(process.cwd(), '../database/migrations');
    const seedsDir = path.resolve(process.cwd(), '../database/seeds');
    await applyMigrations(runner, migrationsDir);
    await applySeeds(runner, seedsDir);
  }

  async transaction<T>(fn: (tx: AppDb) => Promise<T>): Promise<T> {
    return this.db.transaction(async (tx) => fn(tx as unknown as AppDb));
  }

  async withTenant<T>(organizationId: string, fn: (tx: AppDb) => Promise<T>): Promise<T> {
    return this.db.transaction(async (tx) => {
      await tx.execute(sql`SELECT set_config('app.current_organization_id', ${organizationId}, true)`);
      return fn(tx as unknown as AppDb);
    });
  }

  async healthCheck(): Promise<boolean> {
    await this.client.query('SELECT 1');
    return true;
  }

  async close(): Promise<void> {
    await this.client.close();
  }
}

interface StoredTestUser {
  id: string;
  email: string;
  password: string;
  fullName: string;
  emailVerified: boolean;
}

export class InMemoryAuthProvider implements AuthProvider {
  public readonly providerName = 'test-auth';
  private usersByEmail = new Map<string, StoredTestUser>();
  private tokens = new Map<string, StoredTestUser>();
  private refreshTokens = new Map<string, StoredTestUser>();

  /** An account that already exists at the email provider (from before mobile OTP). */
  addAccount(email: string, password: string): string {
    const id = crypto.randomUUID();
    this.usersByEmail.set(email, { id, email, password, fullName: 'Email User', emailVerified: true });
    return id;
  }

  async signIn(
    email: string,
    password: string,
  ): Promise<{ identity: AuthUserIdentity; session: AuthSession }> {
    const user = this.usersByEmail.get(email.toLowerCase());
    if (!user || user.password !== password) {
      throw new UnauthorizedError('Invalid email or password');
    }
    return {
      identity: {
        provider: this.providerName,
        providerUserId: user.id,
        email: user.email,
        emailVerified: user.emailVerified,
        fullName: user.fullName,
      },
      session: this.issueSession(user),
    };
  }

  async verifyToken(accessToken: string): Promise<AuthUserIdentity> {
    const user = this.tokens.get(accessToken);
    if (!user) {
      throw new UnauthorizedError('Invalid or expired token');
    }
    return {
      provider: this.providerName,
      providerUserId: user.id,
      email: user.email,
      emailVerified: user.emailVerified,
      fullName: user.fullName,
    };
  }

  async refreshSession(
    refreshToken: string,
  ): Promise<{ identity: AuthUserIdentity; session: AuthSession }> {
    const user = this.refreshTokens.get(refreshToken);
    if (!user) throw new UnauthorizedError('Invalid refresh token');
    return {
      identity: {
        provider: this.providerName,
        providerUserId: user.id,
        email: user.email,
        emailVerified: user.emailVerified,
        fullName: user.fullName,
      },
      session: this.issueSession(user),
    };
  }

  async signOut(accessToken: string): Promise<void> {
    this.tokens.delete(accessToken);
  }

  async requestPasswordReset(): Promise<void> {}

  async resetPassword(accessToken: string, newPassword: string): Promise<void> {
    const user = this.tokens.get(accessToken);
    if (!user) throw new UnauthorizedError('Invalid token');
    user.password = newPassword;
  }

  async deleteUserByProviderId(providerUserId: string): Promise<void> {
    for (const [email, user] of this.usersByEmail.entries()) {
      if (user.id === providerUserId) {
        this.usersByEmail.delete(email);
      }
    }
  }

  private issueSession(user: StoredTestUser): AuthSession {
    const accessToken = `test-access-${crypto.randomUUID()}`;
    const refreshToken = `test-refresh-${crypto.randomUUID()}`;
    this.tokens.set(accessToken, user);
    this.refreshTokens.set(refreshToken, user);
    return { accessToken, refreshToken };
  }
}

export type TestAgent = ReturnType<typeof request.agent>;

/** Signs in (or signs up) a mobile number through the real OTP endpoints. */
export async function loginWithOtp(agent: TestAgent, mobileNumber: string) {
  const requested = await agent.post('/api/v1/auth/request-otp').send({ mobileNumber });
  return agent
    .post('/api/v1/auth/verify-otp')
    .send({ mobileNumber, otp: requested.body.data?.devOtp });
}

/** Signs in a new owner and creates their business; returns the business id. */
export async function onboardOwner(
  agent: TestAgent,
  mobileNumber: string,
  business: Record<string, unknown>,
): Promise<string> {
  await loginWithOtp(agent, mobileNumber);
  const res = await agent.post('/api/v1/auth/onboarding/complete').send(business);
  if (res.status !== 201) throw new Error(`Onboarding failed: ${JSON.stringify(res.body)}`);
  return res.body.data.organization.id;
}

export async function createTestContext() {
  const dbProvider = new PgliteDatabaseProvider();
  await dbProvider.migrateAndSeed();
  const authProvider = new InMemoryAuthProvider();
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'ledgerflow-test-'));
  const storageProvider = new LocalStorageProvider(tmpDir);
  const notificationProvider = new NoopNotificationProvider();

  const app = createApp({
    dbProvider,
    authProvider,
    storageProvider,
    notificationProvider,
  });

  return {
    app,
    dbProvider,
    authProvider,
    cleanup: async () => {
      await dbProvider.close();
      await fs.rm(tmpDir, { recursive: true, force: true });
    },
  };
}

export type TestContext = Awaited<ReturnType<typeof createTestContext>>;
