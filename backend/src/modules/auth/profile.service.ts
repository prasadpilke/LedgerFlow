import { and, eq, ne } from 'drizzle-orm';
import { z } from 'zod';
import { authIdentities, organizationMemberships, users } from '../../database/schema.js';
import type { DatabaseProvider } from '../../providers/interfaces.js';
import { writeAuditLog } from '../../utils/audit.js';
import { BadRequestError, ConflictError, NotFoundError } from '../../utils/errors.js';
import { validateAndSanitizeImage } from '../../utils/imageValidation.js';

const MAX_AVATAR_DATA_URL_LENGTH = 300_000;

const blankToNull = (value: unknown) => (typeof value === 'string' && value.trim() === '' ? null : value);

/** Every field is optional; an empty string clears the optional ones. */
export const updateProfileSchema = z
  .object({
    fullName: z.string().trim().min(2, 'Enter your full name').max(200),
    email: z.preprocess(
      blankToNull,
      z.string().trim().toLowerCase().email('Enter a valid email address').max(255).nullable(),
    ),
    designation: z.preprocess(blankToNull, z.string().trim().max(120).nullable()),
    avatarInitials: z.preprocess(
      blankToNull,
      z
        .string()
        .trim()
        .toUpperCase()
        .regex(/^[\p{L}\p{N}]{1,3}$/u, 'Use 1 to 3 letters or numbers')
        .nullable(),
    ),
    avatarUrl: z.preprocess(
      blankToNull,
      z
        .string()
        .max(MAX_AVATAR_DATA_URL_LENGTH, 'Photo is too large')
        .regex(/^data:image\/(jpeg|png);base64,[A-Za-z0-9+/]+=*$/, 'Upload a JPEG or PNG photo')
        .nullable(),
    ),
  })
  .partial()
  .strict()
  .refine((data) => Object.keys(data).length > 0, 'Nothing to update');

type UpdateProfileInput = z.infer<typeof updateProfileSchema>;

/** Checks the real file type and strips metadata such as GPS location before the photo is stored. */
function sanitizeAvatar(dataUrl: string): string {
  const image = validateAndSanitizeImage(Buffer.from(dataUrl.slice(dataUrl.indexOf(',') + 1), 'base64'));
  return `data:${image.mimeType};base64,${image.buffer.toString('base64')}`;
}

/** The name, photo and contact details of the person who is logged in. */
export class ProfileService {
  constructor(private readonly dbProvider: DatabaseProvider) {}

  async getAvatar(userId: string) {
    const [row] = await this.dbProvider.db
      .select({ avatarInitials: users.avatarInitials, avatarUrl: users.avatarUrl })
      .from(users)
      .where(eq(users.id, userId))
      .limit(1);
    return row ?? { avatarInitials: null, avatarUrl: null };
  }

  async getProfile(userId: string, membershipId: string) {
    const [row] = await this.dbProvider.db
      .select({
        id: users.id,
        fullName: users.fullName,
        mobileNumber: users.mobileNumber,
        email: users.email,
        avatarInitials: users.avatarInitials,
        avatarUrl: users.avatarUrl,
        designation: organizationMemberships.designation,
      })
      .from(users)
      .innerJoin(organizationMemberships, eq(organizationMemberships.userId, users.id))
      .where(and(eq(users.id, userId), eq(organizationMemberships.id, membershipId)))
      .limit(1);
    if (!row) throw new NotFoundError('Profile not found');
    return { ...row, emailEditable: !(await this.signsInWithEmail(userId)) };
  }

  async updateProfile(
    actor: { userId: string; organizationId: string; membershipId: string },
    input: UpdateProfileInput,
  ) {
    const { designation, avatarUrl, ...userFields } = input;
    const { userId, organizationId, membershipId } = actor;

    const emailChanged = input.email !== undefined && (await this.isNewEmail(userId, input.email));
    if (emailChanged && (await this.signsInWithEmail(userId))) {
      throw new BadRequestError('This email is used to sign in, so it cannot be changed here');
    }

    await this.dbProvider.withTenant(organizationId, async (tx) => {
      await tx
        .update(users)
        .set({
          ...userFields,
          ...(avatarUrl !== undefined ? { avatarUrl: avatarUrl && sanitizeAvatar(avatarUrl) } : {}),
          ...(emailChanged ? { emailVerified: false } : {}),
          updatedAt: new Date(),
        })
        .where(eq(users.id, userId));

      if (designation !== undefined) {
        await tx
          .update(organizationMemberships)
          .set({ designation, updatedAt: new Date() })
          .where(
            and(
              eq(organizationMemberships.id, membershipId),
              eq(organizationMemberships.organizationId, organizationId),
              eq(organizationMemberships.userId, userId),
            ),
          );
      }

      await writeAuditLog(tx, {
        organizationId,
        userId,
        action: 'user.profile_updated',
        entityType: 'user',
        entityId: userId,
        metadata: { fields: Object.keys(input) },
      });
    });

    return this.getProfile(userId, membershipId);
  }

  /** Accounts from before mobile OTP still use their email as a login, so it must not drift. */
  private async signsInWithEmail(userId: string): Promise<boolean> {
    const [identity] = await this.dbProvider.db
      .select({ id: authIdentities.id })
      .from(authIdentities)
      .where(eq(authIdentities.userId, userId))
      .limit(1);
    return Boolean(identity);
  }

  private async isNewEmail(userId: string, email: string | null): Promise<boolean> {
    const [current] = await this.dbProvider.db
      .select({ email: users.email })
      .from(users)
      .where(eq(users.id, userId))
      .limit(1);
    if (current?.email === email) return false;
    if (email) {
      const [taken] = await this.dbProvider.db
        .select({ id: users.id })
        .from(users)
        .where(and(eq(users.email, email), ne(users.id, userId)))
        .limit(1);
      if (taken) throw new ConflictError('This email already belongs to another account');
    }
    return true;
  }
}
