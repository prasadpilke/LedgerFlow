import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';
import { createApp } from '../app.js';
import { isPlaceholderValue, parseEnvConfig } from '../config/env.js';
import { buildPgPoolConfig, parsePgConnection } from '../database/pgConfig.js';
import { SupabaseAuthProvider } from '../providers/auth/supabaseAuthProvider.js';
import type { DatabaseProvider } from '../providers/interfaces.js';
import { NoopNotificationProvider } from '../providers/notification/noopNotificationProvider.js';
import { LocalStorageProvider } from '../providers/storage/localStorageProvider.js';
import { ServiceUnavailableError } from '../utils/errors.js';

describe('Supabase Configuration, Pool Parsing & Error Mapping', () => {
  it('detects template placeholder values in environment variables', () => {
    expect(isPlaceholderValue('')).toBe(true);
    expect(isPlaceholderValue('https://your-project.supabase.co')).toBe(true);
    expect(isPlaceholderValue('your-supabase-anon-key')).toBe(true);
    expect(isPlaceholderValue('your-supabase-service-role-key')).toBe(true);
    expect(
      isPlaceholderValue('postgresql://postgres:your-password@db.your-project.supabase.co:5432/postgres'),
    ).toBe(true);
    expect(isPlaceholderValue('https://xyzcompany.supabase.co')).toBe(false);
    expect(isPlaceholderValue('sb_publishable_abc123')).toBe(false);
  });

  it('parses PostgreSQL connection URIs safely with special password characters (@ # % ? / : [ ])', () => {
    const cfg = buildPgPoolConfig(
      'postgresql://postgres.projref:pass@word#1?2/3:4@aws-0-ap-northeast-1.pooler.supabase.com:5432/postgres',
    );
    expect(cfg.host).toBe('aws-0-ap-northeast-1.pooler.supabase.com');
    expect(cfg.port).toBe(5432);
    expect(cfg.user).toBe('postgres.projref');
    expect(cfg.password).toBe('pass@word#1?2/3:4');
    expect(cfg.database).toBe('postgres');
    expect(cfg.ssl).toEqual({ rejectUnauthorized: false });

    const encoded = buildPgPoolConfig(
      'postgresql://postgres.projref:p%40ss%23w%3Fo%2Fr%3Ad%251@aws-0-ap-northeast-1.pooler.supabase.com:5432/postgres',
    );
    expect(encoded.password).toBe('p@ss#w?o/r:d%1');

    const bracketed = parsePgConnection(
      'postgresql://postgres.projref:[mypass]@aws-0-ap-northeast-1.pooler.supabase.com:5432/postgres',
    );
    expect(bracketed.meta.connectionType).toBe('pooler');
    expect(bracketed.meta.hasBracketWrappedPassword).toBe(true);
  });

  it('initializes with modern sb_publishable_ and sb_secret_ keys without JWT decoding', () => {
    expect(
      () =>
        new SupabaseAuthProvider(
          'https://invalid.localhost',
          'sb_publishable_test_key',
          'sb_secret_test_key',
        ),
    ).not.toThrow();
  });

  it('maps unreachable Supabase Auth fetch failures to 503 ServiceUnavailableError', async () => {
    const provider = new SupabaseAuthProvider(
      'https://nonexistent.invalid',
      'sb_publishable_test_key',
    );

    await expect(provider.signIn('user@example.com', 'Password123!')).rejects.toBeInstanceOf(ServiceUnavailableError);
  });

  it('reports 503 on /health and /health/ready and on /auth/request-otp when DB is down', async () => {
    const dbDown = Object.assign(new Error('connect ECONNREFUSED'), { code: 'ECONNREFUSED' });
    const fakeDb: DatabaseProvider = {
      db: {} as never,
      transaction: vi.fn().mockRejectedValue(dbDown),
      withTenant: vi.fn(),
      healthCheck: vi.fn().mockResolvedValue(false),
      close: vi.fn(),
    };
    const fakeAuth = {
      providerName: 'test-auth',
      signIn: vi.fn(),
      verifyToken: vi.fn(),
      refreshSession: vi.fn(),
      signOut: vi.fn(),
      requestPasswordReset: vi.fn(),
      resetPassword: vi.fn(),
    };

    const app = createApp({
      dbProvider: fakeDb,
      authProvider: fakeAuth,
      storageProvider: new LocalStorageProvider('./uploads'),
      notificationProvider: new NoopNotificationProvider(),
    });

    const health = await request(app).get('/api/v1/health/ready');
    expect(health.status).toBe(503);
    expect(health.body.data.database).toBe('disconnected');

    const otp = await request(app)
      .post('/api/v1/auth/request-otp')
      .send({ mobileNumber: '9876543210' });
    expect(otp.status).toBe(503);
    expect(otp.body.error.requestId).toBeTruthy();
  });

  it('enforces safe AUTH_EMAIL_VERIFICATION_REQUIRED defaults and rejects false in production', () => {
    const devCfg = parseEnvConfig({ NODE_ENV: 'development' });
    expect(devCfg.AUTH_EMAIL_VERIFICATION_REQUIRED).toBe(false);

    const JWT_SECRET = 'test-production-secret-of-40-characters!';
    const prodCfg = parseEnvConfig({ NODE_ENV: 'production', JWT_SECRET });
    expect(prodCfg.AUTH_EMAIL_VERIFICATION_REQUIRED).toBe(true);

    expect(() =>
      parseEnvConfig({ NODE_ENV: 'production', AUTH_EMAIL_VERIFICATION_REQUIRED: 'false' }),
    ).toThrow(/Unsafe configuration/);
  });

  it('defaults to the on-screen OTP provider and refuses a default JWT_SECRET in production', () => {
    expect(parseEnvConfig({ NODE_ENV: 'development' }).OTP_PROVIDER).toBe('mock_onscreen');
    expect(() => parseEnvConfig({ NODE_ENV: 'development', OTP_PROVIDER: 'unknown' })).toThrow();
    expect(() => parseEnvConfig({ NODE_ENV: 'production' })).toThrow(/JWT_SECRET/);
  });
});
