/** What the app expects from login, database, files and messages. Tests swap in their own versions of these. */

import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import type * as schema from '../database/schema.js';

export type AppDb = NodePgDatabase<typeof schema>;

export interface AuthSession {
  accessToken: string;
  refreshToken: string;
  expiresAt?: number;
}

export interface AuthUserIdentity {
  provider: string;
  providerUserId: string;
  email: string;
  emailVerified: boolean;
  fullName?: string;
}

export interface AuthProvider {
  readonly providerName: string;
  signIn(email: string, password: string): Promise<{ identity: AuthUserIdentity; session: AuthSession }>;
  verifyToken(accessToken: string): Promise<AuthUserIdentity>;
  refreshSession(refreshToken: string): Promise<{ identity: AuthUserIdentity; session: AuthSession }>;
  signOut(accessToken: string): Promise<void>;
  requestPasswordReset(email: string, redirectTo: string): Promise<void>;
  resetPassword(accessToken: string, newPassword: string): Promise<void>;
  deleteUserByProviderId?(providerUserId: string): Promise<void>;
}

export interface OtpDelivery {
  /** Only set by the on-screen demo provider. */
  devOtp?: string;
}

export interface OtpProvider {
  readonly providerName: string;
  sendOtp(mobileNumber: string, otp: string): Promise<OtpDelivery>;
}

export interface DatabaseProvider {
  readonly db: AppDb;
  transaction<T>(fn: (tx: AppDb) => Promise<T>): Promise<T>;
  withTenant<T>(organizationId: string, fn: (tx: AppDb) => Promise<T>): Promise<T>;
  healthCheck(diagnosticId?: string): Promise<boolean>;
  close(): Promise<void>;
}

export interface FileUploadInput {
  bucket: string;
  path: string;
  buffer: Buffer;
  contentType: string;
}

export interface FileStorageProvider {
  upload(input: FileUploadInput): Promise<{ path: string; url: string }>;
  delete(bucket: string, path: string): Promise<void>;
  getSignedUrl(bucket: string, path: string, expiresInSeconds?: number): Promise<string>;
}

export interface NotificationMessage {
  to: string;
  subject: string;
  body: string;
  metadata?: Record<string, unknown>;
}

export interface NotificationProvider {
  send(message: NotificationMessage): Promise<void>;
}

