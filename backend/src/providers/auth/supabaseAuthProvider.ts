import {
  createClient,
  isAuthRetryableFetchError,
  type AuthError,
  type SupabaseClient,
} from '@supabase/supabase-js';
import { logger } from '../../config/logger.js';
import { BadRequestError, ServiceUnavailableError, UnauthorizedError } from '../../utils/errors.js';
import type { AuthProvider, AuthSession, AuthUserIdentity } from '../interfaces.js';

function mapSupabaseAuthError(error: AuthError | null, action: string, fallbackMessage: string): never {
  if (!error) {
    throw new BadRequestError(fallbackMessage);
  }

  if (
    isAuthRetryableFetchError(error) ||
    error.status === 0 ||
    error.status === 502 ||
    error.status === 503 ||
    /fetch failed/i.test(error.message)
  ) {
    logger.error(
      { action, status: error.status, code: error.code, message: error.message },
      'Supabase Auth network or service failure',
    );
    throw new ServiceUnavailableError(
      'Authentication service is currently unavailable. Please verify Supabase configuration and connectivity.',
    );
  }

  logger.warn(
    { action, status: error.status, code: error.code, message: error.message },
    'Supabase Auth rejected request',
  );

  throw new BadRequestError(error.message || fallbackMessage);
}

/** Login with email and password through Supabase. */
export class SupabaseAuthProvider implements AuthProvider {
  public readonly providerName = 'supabase';
  private readonly anonClient: SupabaseClient;
  private readonly adminClient: SupabaseClient | null;

  constructor(supabaseUrl: string, supabaseAnonKey: string, serviceRoleKey?: string) {
    if (!supabaseUrl || !supabaseAnonKey) {
      throw new ServiceUnavailableError('Supabase authentication is not configured');
    }

    // Both legacy anon JWTs and modern sb_publishable_ keys work directly as Supabase API keys.
    // Never attempt to JWT-decode API keys.
    this.anonClient = createClient(supabaseUrl, supabaseAnonKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });

    this.adminClient = serviceRoleKey
      ? createClient(supabaseUrl, serviceRoleKey, {
          auth: { persistSession: false, autoRefreshToken: false },
        })
      : null;
  }

  async signIn(
    email: string,
    password: string,
  ): Promise<{ identity: AuthUserIdentity; session: AuthSession }> {
    const normalizedEmail = email.trim().toLowerCase();
    const { data, error } = await this.anonClient.auth.signInWithPassword({
      email: normalizedEmail,
      password,
    });

    if (error) {
      if (
        isAuthRetryableFetchError(error) ||
        error.status === 0 ||
        error.status === 502 ||
        error.status === 503 ||
        /fetch failed/i.test(error.message)
      ) {
        mapSupabaseAuthError(error, 'auth.signIn', 'Authentication service unavailable');
      }
      throw new UnauthorizedError('Invalid email or password');
    }

    if (!data.user || !data.session) {
      throw new UnauthorizedError('Invalid email or password');
    }

    return {
      identity: {
        provider: this.providerName,
        providerUserId: data.user.id,
        email: (data.user.email ?? normalizedEmail).toLowerCase(),
        emailVerified: Boolean(data.user.email_confirmed_at),
        fullName: (data.user.user_metadata?.full_name as string | undefined) ?? undefined,
      },
      session: {
        accessToken: data.session.access_token,
        refreshToken: data.session.refresh_token,
        expiresAt: data.session.expires_at,
      },
    };
  }

  async verifyToken(accessToken: string): Promise<AuthUserIdentity> {
    const { data, error } = await this.anonClient.auth.getUser(accessToken);
    if (error) {
      if (
        isAuthRetryableFetchError(error) ||
        error.status === 0 ||
        error.status === 502 ||
        error.status === 503 ||
        /fetch failed/i.test(error.message)
      ) {
        mapSupabaseAuthError(error, 'auth.verifyToken', 'Authentication service unavailable');
      }
      throw new UnauthorizedError('Invalid or expired authentication token');
    }
    if (!data.user) {
      throw new UnauthorizedError('Invalid or expired authentication token');
    }

    return {
      provider: this.providerName,
      providerUserId: data.user.id,
      email: data.user.email ?? '',
      emailVerified: Boolean(data.user.email_confirmed_at),
      fullName: (data.user.user_metadata?.full_name as string | undefined) ?? undefined,
    };
  }

  async refreshSession(
    refreshToken: string,
  ): Promise<{ identity: AuthUserIdentity; session: AuthSession }> {
    const { data, error } = await this.anonClient.auth.refreshSession({
      refresh_token: refreshToken,
    });

    if (error || !data.user || !data.session) {
      throw new UnauthorizedError('Session expired. Please log in again.');
    }

    return {
      identity: {
        provider: this.providerName,
        providerUserId: data.user.id,
        email: data.user.email ?? '',
        emailVerified: Boolean(data.user.email_confirmed_at),
        fullName: (data.user.user_metadata?.full_name as string | undefined) ?? undefined,
      },
      session: {
        accessToken: data.session.access_token,
        refreshToken: data.session.refresh_token,
        expiresAt: data.session.expires_at,
      },
    };
  }

  async signOut(_accessToken: string): Promise<void> {
    if (this.adminClient) {
      await this.anonClient.auth.signOut().catch(() => undefined);
    }
  }

  async requestPasswordReset(email: string, redirectTo: string): Promise<void> {
    const { error } = await this.anonClient.auth.resetPasswordForEmail(email, {
      redirectTo,
    });
    if (error) {
      mapSupabaseAuthError(error, 'auth.requestPasswordReset', 'Unable to send reset email');
    }
  }

  async resetPassword(accessToken: string, newPassword: string): Promise<void> {
    const identity = await this.verifyToken(accessToken);
    if (!this.adminClient) {
      throw new ServiceUnavailableError('Password reset requires service role configuration');
    }
    const { error } = await this.adminClient.auth.admin.updateUserById(identity.providerUserId, {
      password: newPassword,
    });
    if (error) {
      mapSupabaseAuthError(error, 'auth.resetPassword', 'Unable to update password');
    }
  }

  async deleteUserByProviderId(providerUserId: string): Promise<void> {
    if (!this.adminClient) return;
    await this.adminClient.auth.admin.deleteUser(providerUserId).catch((err) => {
      logger.warn({ err, providerUserId }, 'Failed to rollback newly created Supabase Auth user');
    });
  }
}
