import { and, desc, eq, inArray, isNull } from 'drizzle-orm';
import { z } from 'zod';
import { businessImages, invoiceSettings } from '../../database/schema.js';
import type { AppDb, DatabaseProvider } from '../../providers/interfaces.js';
import { writeAuditLog } from '../../utils/audit.js';
import { BadRequestError, NotFoundError } from '../../utils/errors.js';
import { validateAndSanitizeImage } from '../../utils/imageValidation.js';

export const IMAGE_KINDS = ['signature', 'stamp', 'company_logo', 'business_logo'] as const;
export type ImageKind = (typeof IMAGE_KINDS)[number];

export const MAX_BUSINESS_IMAGE_BYTES = 1024 * 1024;

const URL_PREFIX = '/public/images/';
/** Stored on documents and customers. The web app adds its API address in front. */
export const IMAGE_URL_REGEX = /^\/public\/images\/[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

const listColumns = {
  id: businessImages.id,
  kind: businessImages.kind,
  name: businessImages.name,
  isDefault: businessImages.isDefault,
  createdAt: businessImages.createdAt,
};

const withUrl = <T extends { id: string }>(row: T) => ({ ...row, url: `${URL_PREFIX}${row.id}` });

/** Rejects an image URL that is not one of this business's own images of the given kind. */
export async function assertOwnImage(
  tx: AppDb,
  organizationId: string,
  kind: ImageKind,
  url: string | null | undefined,
): Promise<string | null> {
  if (!url) return null;
  const [found] = await tx
    .select({ id: businessImages.id })
    .from(businessImages)
    .where(
      and(
        eq(businessImages.id, url.slice(URL_PREFIX.length)),
        eq(businessImages.organizationId, organizationId),
        eq(businessImages.kind, kind),
      ),
    )
    .limit(1);
  if (!found) throw new BadRequestError('The selected image does not belong to this business');
  return url;
}

/** Signature & Stamp section shared by the invoice and quotation forms. */
export const signatureFieldsSchema = z.object({
  showSignature: z.boolean().optional(),
  signatureUrl: z.string().regex(IMAGE_URL_REGEX).nullable().optional(),
  stampUrl: z.string().regex(IMAGE_URL_REGEX).nullable().optional(),
});
export type SignatureInput = z.infer<typeof signatureFieldsSchema>;

/**
 * Signature columns for a document. When the caller did not choose (POS bills, conversions),
 * `autoPlace` decides and the default signature and stamp of the business are used.
 */
export async function resolveSignature(
  tx: AppDb,
  organizationId: string,
  input: SignatureInput,
  autoPlace: boolean,
): Promise<{ showSignature: boolean; signatureUrl: string | null; stampUrl: string | null }> {
  if (!(input.showSignature ?? autoPlace)) {
    return { showSignature: false, signatureUrl: null, stampUrl: null };
  }
  if (input.showSignature !== undefined) {
    if (!input.signatureUrl && !input.stampUrl) {
      throw new BadRequestError('Choose a signature or stamp, or switch Signature & Stamp off');
    }
    return {
      showSignature: true,
      signatureUrl: await assertOwnImage(tx, organizationId, 'signature', input.signatureUrl),
      stampUrl: await assertOwnImage(tx, organizationId, 'stamp', input.stampUrl),
    };
  }
  const defaults = await tx
    .select(listColumns)
    .from(businessImages)
    .where(
      and(
        eq(businessImages.organizationId, organizationId),
        eq(businessImages.isDefault, true),
        isNull(businessImages.deletedAt),
        inArray(businessImages.kind, ['signature', 'stamp']),
      ),
    );
  const urlOf = (kind: ImageKind) => {
    const row = defaults.find((d) => d.kind === kind);
    return row ? withUrl(row).url : null;
  };
  const signatureUrl = urlOf('signature');
  const stampUrl = urlOf('stamp');
  return { showSignature: Boolean(signatureUrl || stampUrl), signatureUrl, stampUrl };
}

/** What the Authorized Signatory block of a printed or shared document shows. */
export interface DocumentSignatory {
  label: string;
  signatureUrl: string | null;
  stampUrl: string | null;
}

export function documentSignatory(
  doc: { showSignature: boolean; signatureUrl: string | null; stampUrl: string | null },
  settings:
    | {
        showSignature: boolean;
        signatureLabel: string | null;
        signatureImageUrl: string | null;
        stampImageUrl: string | null;
      }
    | undefined,
): DocumentSignatory | null {
  // Invoices from before the signature library have no own images and use the template ones.
  const source =
    doc.signatureUrl || doc.stampUrl
      ? doc
      : { signatureUrl: settings?.signatureImageUrl ?? null, stampUrl: settings?.stampImageUrl ?? null };
  const images = doc.showSignature
    ? { signatureUrl: source.signatureUrl, stampUrl: source.stampUrl }
    : { signatureUrl: null, stampUrl: null };
  if (settings?.showSignature === false && !images.signatureUrl && !images.stampUrl) return null;
  return { label: settings?.signatureLabel || 'Authorized Signatory', ...images };
}

export class BusinessImageService {
  constructor(private readonly dbProvider: DatabaseProvider) {}

  async list(organizationId: string) {
    return this.dbProvider.withTenant(organizationId, async (tx) => {
      const rows = await tx
        .select(listColumns)
        .from(businessImages)
        .where(
          and(
            eq(businessImages.organizationId, organizationId),
            inArray(businessImages.kind, ['signature', 'stamp']),
            isNull(businessImages.deletedAt),
          ),
        )
        .orderBy(desc(businessImages.isDefault), desc(businessImages.createdAt));
      const [settings] = await tx
        .select({ autoPlace: invoiceSettings.showSignature })
        .from(invoiceSettings)
        .where(eq(invoiceSettings.organizationId, organizationId))
        .limit(1);
      return { items: rows.map(withUrl), autoPlace: settings?.autoPlace ?? true };
    });
  }

  async upload(
    organizationId: string,
    userId: string,
    input: { kind: ImageKind; name?: string; buffer: Buffer; canSetDefault: boolean },
  ) {
    const image = validateAndSanitizeImage(input.buffer, {
      allowWebp: true,
      maxBytes: MAX_BUSINESS_IMAGE_BYTES,
    });
    return this.dbProvider.withTenant(organizationId, async (tx) => {
      const [existingDefault] = await tx
        .select({ id: businessImages.id })
        .from(businessImages)
        .where(
          and(
            eq(businessImages.organizationId, organizationId),
            eq(businessImages.kind, input.kind),
            eq(businessImages.isDefault, true),
            isNull(businessImages.deletedAt),
          ),
        )
        .limit(1);

      const [created] = await tx
        .insert(businessImages)
        .values({
          organizationId,
          kind: input.kind,
          name: input.name?.trim().slice(0, 120) || 'Image',
          mimeType: image.mimeType,
          dataBase64: image.buffer.toString('base64'),
          isDefault: ['signature', 'stamp'].includes(input.kind) && input.canSetDefault && !existingDefault,
          createdBy: userId,
        })
        .returning(listColumns);

      await writeAuditLog(tx, {
        organizationId,
        userId,
        action: `business_image.${input.kind}_uploaded`,
        entityType: 'business_image',
        entityId: created.id,
      });
      return withUrl(created);
    });
  }

  async setDefault(organizationId: string, imageId: string) {
    return this.dbProvider.withTenant(organizationId, async (tx) => {
      const [image] = await tx
        .select(listColumns)
        .from(businessImages)
        .where(
          and(
            eq(businessImages.id, imageId),
            eq(businessImages.organizationId, organizationId),
            isNull(businessImages.deletedAt),
          ),
        )
        .limit(1);
      if (!image) throw new NotFoundError('Image not found');

      await tx
        .update(businessImages)
        .set({ isDefault: false })
        .where(
          and(eq(businessImages.organizationId, organizationId), eq(businessImages.kind, image.kind)),
        );
      const [updated] = await tx
        .update(businessImages)
        .set({ isDefault: true })
        .where(eq(businessImages.id, image.id))
        .returning(listColumns);
      return withUrl(updated);
    });
  }

  /** Hides the image from the library. Documents that already use it keep printing it. */
  async remove(organizationId: string, userId: string, imageId: string) {
    return this.dbProvider.withTenant(organizationId, async (tx) => {
      const [removed] = await tx
        .update(businessImages)
        .set({ deletedAt: new Date(), isDefault: false })
        .where(
          and(
            eq(businessImages.id, imageId),
            eq(businessImages.organizationId, organizationId),
            isNull(businessImages.deletedAt),
          ),
        )
        .returning(listColumns);
      if (!removed) throw new NotFoundError('Image not found');
      await writeAuditLog(tx, {
        organizationId,
        userId,
        action: `business_image.${removed.kind}_deleted`,
        entityType: 'business_image',
        entityId: imageId,
      });
      return withUrl(removed);
    });
  }

  /** Public read by unguessable id, needed by share links and prints. */
  async getContent(imageId: string) {
    const [row] = await this.dbProvider.db
      .select({ mimeType: businessImages.mimeType, dataBase64: businessImages.dataBase64 })
      .from(businessImages)
      .where(eq(businessImages.id, imageId))
      .limit(1);
    if (!row) throw new NotFoundError('Image not found');
    return { mimeType: row.mimeType, buffer: Buffer.from(row.dataBase64, 'base64') };
  }
}
