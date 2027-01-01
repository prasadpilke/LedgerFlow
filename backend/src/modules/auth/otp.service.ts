import crypto from 'node:crypto';
import { and, desc, eq, gt, isNull, lt, sql } from 'drizzle-orm';
import { env } from '../../config/env.js';
import { authOtps } from '../../database/schema.js';
import type { DatabaseProvider, OtpProvider } from '../../providers/interfaces.js';
import { AppError, BadRequestError } from '../../utils/errors.js';

const OTP_TTL_MS = 5 * 60 * 1000;
const MAX_ATTEMPTS = 5;
const MAX_REQUESTS_PER_WINDOW = 5;
const REQUEST_WINDOW_MS = 15 * 60 * 1000;

function hashOtp(mobileNumber: string, otp: string): string {
  return crypto.createHmac('sha256', env.JWT_SECRET).update(`${mobileNumber}:${otp}`).digest('hex');
}

/** One-time login codes: sends one, checks it, and limits tries and repeats. */
export class OtpService {
  constructor(
    private readonly dbProvider: DatabaseProvider,
    private readonly otpProvider: OtpProvider,
  ) {}

  async requestOtp(mobileNumber: string): Promise<{ expiresInSeconds: number; devOtp?: string }> {
    const otp = crypto.randomInt(0, 1_000_000).toString().padStart(6, '0');

    await this.dbProvider.transaction(async (tx) => {
      // Serialise requests per number so parallel calls cannot slip past the limit
      await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${mobileNumber}))`);
      const recent = await tx
        .select({ id: authOtps.id })
        .from(authOtps)
        .where(
          and(
            eq(authOtps.mobileNumber, mobileNumber),
            gt(authOtps.createdAt, new Date(Date.now() - REQUEST_WINDOW_MS)),
          ),
        );
      if (recent.length >= MAX_REQUESTS_PER_WINDOW) {
        throw new AppError(
          429,
          'TOO_MANY_REQUESTS',
          'Too many OTP requests for this number. Please try again in 15 minutes.',
        );
      }
      // Only the newest OTP may be used
      await tx
        .update(authOtps)
        .set({ consumedAt: new Date() })
        .where(and(eq(authOtps.mobileNumber, mobileNumber), isNull(authOtps.consumedAt)));
      await tx.insert(authOtps).values({
        mobileNumber,
        otpHash: hashOtp(mobileNumber, otp),
        expiresAt: new Date(Date.now() + OTP_TTL_MS),
      });
    });

    const delivery = await this.otpProvider.sendOtp(mobileNumber, otp);
    return { expiresInSeconds: OTP_TTL_MS / 1000, ...delivery };
  }

  /** Resolves when the OTP is correct (and consumes it); throws otherwise. */
  async verifyOtp(mobileNumber: string, otp: string): Promise<void> {
    const db = this.dbProvider.db;
    const [latest] = await db
      .select({ id: authOtps.id })
      .from(authOtps)
      .where(and(eq(authOtps.mobileNumber, mobileNumber), isNull(authOtps.consumedAt)))
      .orderBy(desc(authOtps.createdAt))
      .limit(1);

    // Count the attempt before comparing, so parallel guesses cannot exceed the limit
    const [attempt] = latest
      ? await db
          .update(authOtps)
          .set({ attempts: sql`${authOtps.attempts} + 1` })
          .where(
            and(
              eq(authOtps.id, latest.id),
              isNull(authOtps.consumedAt),
              gt(authOtps.expiresAt, new Date()),
              lt(authOtps.attempts, MAX_ATTEMPTS),
            ),
          )
          .returning({ otpHash: authOtps.otpHash, attempts: authOtps.attempts })
      : [];
    if (!attempt) {
      throw new BadRequestError('This OTP has expired. Please request a new one.');
    }

    const matches = crypto.timingSafeEqual(
      Buffer.from(attempt.otpHash),
      Buffer.from(hashOtp(mobileNumber, otp)),
    );
    if (!matches) {
      const left = MAX_ATTEMPTS - attempt.attempts;
      throw new BadRequestError(
        left > 0
          ? `Incorrect OTP. ${left} attempt${left === 1 ? '' : 's'} left.`
          : 'Too many incorrect attempts. Please request a new OTP.',
      );
    }

    const consumed = await db
      .update(authOtps)
      .set({ consumedAt: new Date() })
      .where(and(eq(authOtps.id, latest.id), isNull(authOtps.consumedAt)))
      .returning({ id: authOtps.id });
    if (consumed.length === 0) {
      throw new BadRequestError('This OTP has already been used. Please request a new one.');
    }
  }
}
