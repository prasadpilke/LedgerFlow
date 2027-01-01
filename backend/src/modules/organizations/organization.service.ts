import crypto from 'node:crypto';
import { and, asc, eq, inArray, ne, sql } from 'drizzle-orm';
import { z } from 'zod';
import {
  businessInventories,
  expenseCategories,
  invoiceSettings,
  membershipRoles,
  organizationMemberships,
  organizations,
  organizationSettings,
  permissions,
  rolePermissions,
  roles,
  staffPermissions,
  units,
  userPreferences,
  users,
  warehouses,
} from '../../database/schema.js';
import type { AppDb, DatabaseProvider } from '../../providers/interfaces.js';
import { writeAuditLog } from '../../utils/audit.js';
import { BadRequestError, ConflictError, ForbiddenError, NotFoundError } from '../../utils/errors.js';
import { GSTIN_REGEX, gstinProblem, knownState, stateFromGstin } from '../../utils/gst.js';
import { todayIsoDate } from '../../utils/money.js';
import { nextSequentialNumber } from '../../utils/sequences.js';
import {
  ALL_PERMISSIONS,
  DEFAULT_EXPENSE_CATEGORIES,
  DEFAULT_ROLE_TEMPLATES,
  DEFAULT_UNITS,
  PERMISSION_FEATURES,
  SALES_SERIES,
  withImpliedView,
  type PermissionCode,
  type SalesSeries,
} from './constants.js';
import { isPermissionCode, loadEffectiveAccess, saveStaffPermissions } from './effectivePermissions.js';

export interface StaffActor {
  userId: string;
  isOwner: boolean;
  permissions: ReadonlySet<PermissionCode>;
}

export interface AddStaffInput {
  fullName: string;
  mobileNumber: string;
  roleId: string;
  /** Exact permissions. When omitted the staff member follows the role preset. */
  permissions?: PermissionCode[];
  department?: string | null;
  designation?: string | null;
  assignedWarehouseId?: string | null;
}

export type UpdateStaffInput = Partial<AddStaffInput> & { isActive?: boolean };

export { GSTIN_REGEX };

const CURRENCIES = ['INR', 'USD'];
/** GST allows 16 characters in a bill number, and INV/2026-27/0001 already has 16. */
const MAX_BILL_NUMBER = 16;

/** The letters in front of a number. GST allows only letters, digits, - and /. */
export const lettersSchema = z
  .string()
  .trim()
  .toUpperCase()
  .min(1, 'Enter the letters the number starts with')
  .max(10, 'Use at most 10 letters')
  .regex(/^[A-Z0-9/-]+$/, 'Use only letters, digits, - and /');

const optionalText = (max: number) => z.string().trim().max(max).optional().or(z.literal(''));

/** Only the business name is required; everything else can be completed later in Settings. */
export const onboardingSchema = z
  .object({
    businessName: z.string().trim().min(2, 'Enter your business name').max(200),
    businessType: z.string().trim().min(2).max(100).default('retail'),
    gstin: z
      .string()
      .trim()
      .toUpperCase()
      .superRefine((gstin, ctx) => {
        const problem = gstin && gstinProblem(gstin);
        if (problem) ctx.addIssue({ code: z.ZodIssueCode.custom, message: problem });
      })
      .optional()
      .or(z.literal('')),
    ownerFullName: optionalText(200),
    addressLine1: optionalText(300),
    addressLine2: optionalText(300),
    city: optionalText(100),
    state: optionalText(100),
    pinCode: optionalText(20),
    country: z.string().trim().min(2).max(100).default('India'),
    currency: z.enum(['INR', 'USD']).default('INR'),
    timezone: z.string().trim().min(2).max(100).default('Asia/Kolkata'),
    financialYearStartMonth: z.coerce.number().int().min(1).max(12).default(4),
    invoicePrefix: lettersSchema.pipe(z.string().max(3, 'Use at most 3 letters')).default('INV'),
    defaultPaymentTerms: z.string().trim().max(100).optional().default('Due on Receipt'),
    sharedInventoryIds: z.array(z.string().uuid()).optional(),
  });

export type OnboardingInput = z.infer<typeof onboardingSchema>;

function slugify(name: string): string {
  const base = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80);
  const suffix = crypto.randomBytes(3).toString('hex');
  return `${base || 'business'}-${suffix}`;
}

/** Businesses, their settings, staff and roles. One owner can have several businesses, and they never share data. */
export class OrganizationService {
  constructor(private readonly dbProvider: DatabaseProvider) {}

  async getUserMemberships(userId: string) {
    const rows = await this.dbProvider.db
      .select({
        membershipId: organizationMemberships.id,
        organizationId: organizations.id,
        organizationName: organizations.name,
        slug: organizations.slug,
        businessType: organizations.businessType,
        city: organizations.city,
        gstin: organizations.gstin,
        currency: organizations.currency,
        timezone: organizations.timezone,
        state: organizations.state,
        gstRegistered: organizations.gstRegistered,
        ownerUserId: organizations.ownerUserId,
        isOwner: organizationMemberships.isOwner,
        isActive: organizationMemberships.isActive,
        designation: organizationMemberships.designation,
        assignedWarehouseId: organizationMemberships.assignedWarehouseId,
      })
      .from(organizationMemberships)
      .innerJoin(organizations, eq(organizations.id, organizationMemberships.organizationId))
      .where(
        and(
          eq(organizationMemberships.userId, userId),
          eq(organizationMemberships.isActive, true),
          eq(organizations.isActive, true),
        ),
      )
      .orderBy(asc(organizationMemberships.createdAt));

    return rows;
  }

  /**
   * Why somebody with a business cannot open any: their access was switched off, or the business
   * itself is on hold. Null when they never had one.
   */
  async closedAccess(userId: string): Promise<'staff_off' | 'business_on_hold' | null> {
    const rows = await this.dbProvider.db
      .select({
        memberActive: organizationMemberships.isActive,
        orgActive: organizations.isActive,
      })
      .from(organizationMemberships)
      .innerJoin(organizations, eq(organizations.id, organizationMemberships.organizationId))
      .where(eq(organizationMemberships.userId, userId));
    if (rows.length === 0 || rows.some((r) => r.memberActive && r.orgActive)) return null;
    return rows.some((r) => r.memberActive) ? 'business_on_hold' : 'staff_off';
  }

  async createOrganizationFromOnboarding(
    userId: string,
    input: OnboardingInput,
  ) {
    return this.dbProvider.transaction(async (tx) => {
      const [owner] = await tx
        .update(users)
        .set({
          ...(input.ownerFullName ? { fullName: input.ownerFullName } : {}),
          updatedAt: new Date(),
        })
        .where(eq(users.id, userId))
        .returning();

      const [org] = await tx
        .insert(organizations)
        .values({
          name: input.businessName,
          slug: slugify(input.businessName),
          businessType: input.businessType,
          phone: owner.mobileNumber ?? owner.phone,
          addressLine1: input.addressLine1 || null,
          addressLine2: input.addressLine2 || null,
          city: input.city || null,
          state: stateFromGstin(input.gstin) ?? knownState(input.state) ?? (input.state || null),
          pinCode: input.pinCode || null,
          country: input.country,
          gstRegistered: Boolean(input.gstin),
          gstin: input.gstin || null,
          currency: input.currency,
          timezone: input.timezone,
          financialYearStartMonth: input.financialYearStartMonth,
          ownerUserId: userId,
        })
        .returning();

      await tx.insert(organizationSettings).values({
        organizationId: org.id,
      });

      await tx.insert(invoiceSettings).values({
        organizationId: org.id,
        invoicePrefix: input.invoicePrefix,
        defaultPaymentTerms: input.defaultPaymentTerms,
      });

      const [defaultWarehouse] = await tx
        .insert(warehouses)
        .values({
          organizationId: org.id,
          name: 'Main Warehouse',
          code: 'MAIN',
          isDefault: true,
        })
        .returning();

      await tx
        .insert(businessInventories)
        .values({
          businessId: org.id,
          inventoryId: defaultWarehouse.id,
          isDefault: true,
          accessMode: 'read_write',
        })
        .onConflictDoNothing();

      if (input.sharedInventoryIds && input.sharedInventoryIds.length > 0) {
        const ownedWh = await tx
          .select({ id: warehouses.id })
          .from(warehouses)
          .innerJoin(organizations, eq(organizations.id, warehouses.organizationId))
          .where(
            and(
              inArray(warehouses.id, input.sharedInventoryIds),
              eq(organizations.ownerUserId, userId),
              eq(warehouses.isActive, true),
            ),
          );
        if (ownedWh.length > 0) {
          await tx
            .insert(businessInventories)
            .values(
              ownedWh.map((w) => ({
                businessId: org.id,
                inventoryId: w.id,
                isDefault: false,
                accessMode: 'read_write' as const,
              })),
            )
            .onConflictDoNothing();
        }
      }

      await tx.insert(units).values(
        DEFAULT_UNITS.map((u) => ({
          organizationId: org.id,
          name: u.name,
          shortName: u.shortName,
          isSystem: true,
        })),
      );

      await tx
        .insert(expenseCategories)
        .values(
          DEFAULT_EXPENSE_CATEGORIES.map((name) => ({
            organizationId: org.id,
            name,
            isSystem: true,
          })),
        )
        .onConflictDoNothing();

      // Ensure all permission records exist (self-healing if seed wasn't run manually)
      const permRows = await this.ensurePermissionsExist(tx);
      const permMap = new Map(permRows.map((p) => [p.code, p.id]));

      let ownerRoleId: string | null = null;
      for (const template of DEFAULT_ROLE_TEMPLATES) {
        const [role] = await tx
          .insert(roles)
          .values({
            organizationId: org.id,
            code: template.code,
            name: template.name,
            description: template.description,
            isSystem: true,
          })
          .returning();

        if (template.code === 'business_owner') {
          ownerRoleId = role.id;
        }

        const rpValues = template.permissions
          .map((code) => permMap.get(code))
          .filter((id): id is string => Boolean(id))
          .map((permissionId) => ({
            organizationId: org.id,
            roleId: role.id,
            permissionId,
          }));

        if (rpValues.length > 0) {
          await tx.insert(rolePermissions).values(rpValues).onConflictDoNothing();
        }
      }

      const employeeCode = await nextSequentialNumber(tx, {
        organizationId: org.id,
        sequenceType: 'employee',
        financialYear: 'ALL',
        prefix: 'EMP',
      });

      const [membership] = await tx
        .insert(organizationMemberships)
        .values({
          organizationId: org.id,
          userId,
          isOwner: true,
          isActive: true,
          employeeCode,
          designation: 'Business Owner',
        })
        .returning();

      if (ownerRoleId) {
        await tx.insert(membershipRoles).values({
          organizationId: org.id,
          membershipId: membership.id,
          roleId: ownerRoleId,
        });
      }

      await writeAuditLog(tx, {
        organizationId: org.id,
        userId,
        action: 'organization.created',
        entityType: 'organization',
        entityId: org.id,
        metadata: { businessName: org.name },
      });

      return org;
    });
  }

  private async ensurePermissionsExist(tx: AppDb) {
    const existing = await tx.select().from(permissions);
    const existingCodes = new Set(existing.map((p) => p.code));
    const missing = ALL_PERMISSIONS.filter((code) => !existingCodes.has(code));

    if (missing.length > 0) {
      await tx
        .insert(permissions)
        .values(
          missing.map((code) => ({
            code,
            name: code.replace(':', ' ').replace(/\b\w/g, (c) => c.toUpperCase()),
            module: code.split(':')[0],
          })),
        )
        .onConflictDoNothing();
      return tx.select().from(permissions);
    }
    return existing;
  }

  async getCurrentOrganization(organizationId: string) {
    return this.dbProvider.withTenant(organizationId, async (tx) => {
      const [org] = await tx
        .select()
        .from(organizations)
        .where(eq(organizations.id, organizationId))
        .limit(1);
      if (!org) throw new NotFoundError('Organization not found');

      const [orgSettings] = await tx
        .select()
        .from(organizationSettings)
        .where(eq(organizationSettings.organizationId, organizationId))
        .limit(1);

      const [invSettings] = await tx
        .select()
        .from(invoiceSettings)
        .where(eq(invoiceSettings.organizationId, organizationId))
        .limit(1);

      return {
        organization: org,
        settings: orgSettings,
        invoiceSettings: invSettings,
        /** The amounts already saved are in this currency, so it stays. */
        currencyFixed: await this.hasMoneyEntries(tx, organizationId),
      };
    });
  }

  private async hasMoneyEntries(tx: AppDb, organizationId: string): Promise<boolean> {
    const res = await tx.execute(sql`
      SELECT EXISTS (SELECT 1 FROM sales_invoices WHERE organization_id = ${organizationId})
          OR EXISTS (SELECT 1 FROM purchases WHERE organization_id = ${organizationId})
          OR EXISTS (SELECT 1 FROM payments WHERE organization_id = ${organizationId})
          OR EXISTS (SELECT 1 FROM expenses WHERE organization_id = ${organizationId}) AS found
    `);
    return Boolean((res.rows[0] as { found: boolean }).found);
  }

  /** With GST the state comes from the GSTIN. Without, it must be one of the list, or be empty. */
  private stateAfter(
    before: typeof organizations.$inferSelect,
    patch: { state?: string | null; gstRegistered?: boolean; gstin?: string | null; country?: string },
  ): string | null | undefined {
    const registered = patch.gstRegistered ?? before.gstRegistered;
    const gstin = patch.gstin === undefined ? before.gstin : patch.gstin;
    if (registered && !gstin && (patch.gstRegistered !== undefined || patch.gstin !== undefined)) {
      throw new BadRequestError('Enter your GSTIN, or switch GST off');
    }
    const fromGstin = registered ? stateFromGstin(gstin) : null;
    const wanted = knownState(patch.state);
    if (fromGstin) {
      if (patch.state && wanted !== fromGstin) {
        throw new BadRequestError(
          `Your GSTIN starts with ${gstin!.slice(0, 2)}, which is ${fromGstin}. Change the GSTIN first if you moved`,
        );
      }
      return fromGstin;
    }
    if (!patch.state) return patch.state === undefined ? undefined : null;
    if (!wanted && (patch.country ?? before.country) === 'India') {
      throw new BadRequestError('Choose the state from the list');
    }
    return wanted ?? patch.state;
  }

  async updateCurrentOrganization(
    organizationId: string,
    userId: string,
    patch: {
      name?: string;
      businessType?: string;
      email?: string | null;
      phone?: string | null;
      addressLine1?: string | null;
      addressLine2?: string | null;
      city?: string | null;
      state?: string | null;
      pinCode?: string | null;
      country?: string;
      gstRegistered?: boolean;
      gstin?: string | null;
      currency?: string;
      logoUrl?: string | null;
    },
  ) {
    return this.dbProvider.withTenant(organizationId, async (tx) => {
      const [before] = await tx
        .select()
        .from(organizations)
        .where(eq(organizations.id, organizationId))
        .limit(1);
      if (!before) throw new NotFoundError('Organization not found');
      if (patch.currency && patch.currency !== before.currency) {
        if (!CURRENCIES.includes(patch.currency)) {
          throw new BadRequestError('Choose the currency from the list');
        }
        if (await this.hasMoneyEntries(tx, organizationId)) {
          throw new ConflictError(
            `Your bills are already in ${before.currency}, so the currency cannot change any more`,
          );
        }
      }
      const [updated] = await tx
        .update(organizations)
        .set({
          ...patch,
          // The state decides between CGST with SGST, and IGST.
          state: this.stateAfter(before, patch),
          updatedAt: new Date(),
        })
        .where(eq(organizations.id, organizationId))
        .returning();

      await writeAuditLog(tx, {
        organizationId,
        userId,
        action: 'organization.updated',
        entityType: 'organization',
        entityId: organizationId,
      });

      return updated;
    });
  }

  async updateSettings(
    organizationId: string,
    userId: string,
    patch: {
      allowNegativeStock?: boolean;
      blockExpiredSales?: boolean;
      discountApprovalThreshold?: string;
      employeeIdPrefix?: string;
      periodLockDate?: string | null;
      invoicePrefix?: string;
      purchasePrefix?: string;
      defaultPaymentTerms?: string | null;
      defaultNotes?: string | null;
      showBusinessGstin?: boolean;
      showBusinessAddress?: boolean;
      showBankDetails?: boolean;
      bankDetails?: string | null;
      footerText?: string | null;
      signatureLabel?: string | null;
      showSignature?: boolean;
      printTemplate?: string;
      paperSize?: string;
      visibleFields?: Record<string, boolean>;
      counterPaperSize?: string | null;
      seriesConfig?: Partial<Record<SalesSeries, { prefix?: string; fyReset?: boolean }>>;
    },
  ) {
    return this.dbProvider.withTenant(organizationId, async (tx) => {
      if (patch.periodLockDate && patch.periodLockDate >= todayIsoDate()) {
        throw new BadRequestError('Lock the books up to yesterday at the latest, or nobody can bill today');
      }
      if (patch.seriesConfig || patch.invoicePrefix) {
        await this.assertSeries(tx, organizationId, patch);
      }
      const [oldSettings] = await tx
        .select({ periodLockDate: organizationSettings.periodLockDate })
        .from(organizationSettings)
        .where(eq(organizationSettings.organizationId, organizationId))
        .limit(1);
      const orgSettingsPatch: Record<string, unknown> = { updatedAt: new Date() };
      if (patch.allowNegativeStock !== undefined)
        orgSettingsPatch.allowNegativeStock = patch.allowNegativeStock;
      if (patch.blockExpiredSales !== undefined)
        orgSettingsPatch.blockExpiredSales = patch.blockExpiredSales;
      if (patch.discountApprovalThreshold !== undefined)
        orgSettingsPatch.discountApprovalThreshold = patch.discountApprovalThreshold;
      if (patch.employeeIdPrefix !== undefined)
        orgSettingsPatch.employeeIdPrefix = patch.employeeIdPrefix.toUpperCase();
      if (patch.periodLockDate !== undefined)
        orgSettingsPatch.periodLockDate = patch.periodLockDate;

      const invSettingsPatch: Record<string, unknown> = { updatedAt: new Date() };
      if (patch.invoicePrefix !== undefined) invSettingsPatch.invoicePrefix = patch.invoicePrefix;
      if (patch.purchasePrefix !== undefined)
        invSettingsPatch.purchasePrefix = patch.purchasePrefix;
      if (patch.defaultPaymentTerms !== undefined)
        invSettingsPatch.defaultPaymentTerms = patch.defaultPaymentTerms;
      if (patch.defaultNotes !== undefined) invSettingsPatch.defaultNotes = patch.defaultNotes;
      if (patch.showBusinessGstin !== undefined)
        invSettingsPatch.showBusinessGstin = patch.showBusinessGstin;
      if (patch.showBusinessAddress !== undefined)
        invSettingsPatch.showBusinessAddress = patch.showBusinessAddress;
      if (patch.showBankDetails !== undefined)
        invSettingsPatch.showBankDetails = patch.showBankDetails;
      if (patch.bankDetails !== undefined) invSettingsPatch.bankDetails = patch.bankDetails;
      if (patch.footerText !== undefined) invSettingsPatch.footerText = patch.footerText;
      if (patch.signatureLabel !== undefined)
        invSettingsPatch.signatureLabel = patch.signatureLabel;
      if (patch.showSignature !== undefined) invSettingsPatch.showSignature = patch.showSignature;
      if (patch.printTemplate !== undefined) invSettingsPatch.printTemplate = patch.printTemplate;
      if (patch.paperSize !== undefined) invSettingsPatch.paperSize = patch.paperSize;
      if (patch.counterPaperSize !== undefined)
        invSettingsPatch.counterPaperSize = patch.counterPaperSize;
      if (patch.visibleFields !== undefined) invSettingsPatch.visibleFields = patch.visibleFields;
      if (patch.seriesConfig !== undefined) invSettingsPatch.seriesConfig = patch.seriesConfig;

      const [updatedSettings] = await tx
        .update(organizationSettings)
        .set(orgSettingsPatch)
        .where(eq(organizationSettings.organizationId, organizationId))
        .returning();

      const [updatedInv] = await tx
        .update(invoiceSettings)
        .set(invSettingsPatch)
        .where(eq(invoiceSettings.organizationId, organizationId))
        .returning();

      await writeAuditLog(tx, {
        organizationId,
        userId,
        action: 'settings.updated',
        entityType: 'organization_settings',
        entityId: organizationId,
        metadata: {
          fields: Object.keys(patch),
          ...(patch.periodLockDate !== undefined
            ? { lockedUpTo: { from: oldSettings?.periodLockDate ?? null, to: patch.periodLockDate } }
            : {}),
        },
      });

      return { settings: updatedSettings, invoiceSettings: updatedInv };
    });
  }

  /** All sales papers share one list of numbers, so no two kinds may start with the same letters. */
  private async assertSeries(
    tx: AppDb,
    organizationId: string,
    patch: {
      invoicePrefix?: string;
      seriesConfig?: Partial<Record<SalesSeries, { prefix?: string; fyReset?: boolean }>>;
    },
  ) {
    const [saved] = await tx
      .select({
        invoicePrefix: invoiceSettings.invoicePrefix,
        seriesConfig: invoiceSettings.seriesConfig,
      })
      .from(invoiceSettings)
      .where(eq(invoiceSettings.organizationId, organizationId))
      .limit(1);
    const config = (patch.seriesConfig ?? saved?.seriesConfig ?? {}) as NonNullable<
      typeof patch.seriesConfig
    >;
    const usedBy = new Map<string, string>();
    for (const [key, { name, letters }] of Object.entries(SALES_SERIES)) {
      const own = config[key as SalesSeries];
      const prefix = (
        own?.prefix ||
        (key === 'tax_invoice' ? (patch.invoicePrefix ?? saved?.invoicePrefix) : '') ||
        letters
      ).toUpperCase();
      const other = usedBy.get(prefix);
      if (other) {
        throw new ConflictError(
          `${other} and ${name.toLowerCase()} both start with ${prefix}. Give each its own letters`,
        );
      }
      usedBy.set(prefix, name);
      const example = own?.fyReset === false ? `${prefix}-0001` : `${prefix}/2026-27/0001`;
      if (example.length > MAX_BILL_NUMBER) {
        const room = prefix.length - (example.length - MAX_BILL_NUMBER);
        throw new BadRequestError(
          `${name}: ${example} is too long. GST allows ${MAX_BILL_NUMBER} characters, so use at most ${room} letters`,
        );
      }
    }
  }

  async listStaff(organizationId: string) {
    return this.dbProvider.withTenant(organizationId, async (tx) => {
      const members = await tx
        .select({
          membershipId: organizationMemberships.id,
          userId: users.id,
          fullName: users.fullName,
          mobileNumber: users.mobileNumber,
          email: users.email,
          isOwner: organizationMemberships.isOwner,
          isActive: organizationMemberships.isActive,
          employeeCode: organizationMemberships.employeeCode,
          department: organizationMemberships.department,
          designation: organizationMemberships.designation,
          assignedWarehouseId: organizationMemberships.assignedWarehouseId,
          assignedWarehouseName: warehouses.name,
          businessName: organizations.name,
          joinedAt: organizationMemberships.joinedAt,
        })
        .from(organizationMemberships)
        .innerJoin(users, eq(users.id, organizationMemberships.userId))
        .innerJoin(organizations, eq(organizations.id, organizationMemberships.organizationId))
        .leftJoin(warehouses, eq(warehouses.id, organizationMemberships.assignedWarehouseId))
        .where(eq(organizationMemberships.organizationId, organizationId))
        .orderBy(asc(organizationMemberships.joinedAt));

      const memberIds = members.map((m) => m.membershipId);
      const roleLinks =
        memberIds.length > 0
          ? await tx
              .select({
                membershipId: membershipRoles.membershipId,
                id: roles.id,
                code: roles.code,
                name: roles.name,
              })
              .from(membershipRoles)
              .innerJoin(roles, eq(roles.id, membershipRoles.roleId))
              .where(
                and(
                  eq(membershipRoles.organizationId, organizationId),
                  inArray(membershipRoles.membershipId, memberIds),
                ),
              )
          : [];
      const access = await loadEffectiveAccess(tx, organizationId, members);

      return members.map((m) => ({
        ...m,
        roles: roleLinks
          .filter((r) => r.membershipId === m.membershipId)
          .map(({ id, code, name }) => ({ id, code, name })),
        permissions: Array.from(access.get(m.membershipId)!.permissions),
        hasCustomPermissions: access.get(m.membershipId)!.isCustom,
      }));
    });
  }

  private async assertStaffRole(tx: AppDb, organizationId: string, roleId: string) {
    const [role] = await tx
      .select()
      .from(roles)
      .where(and(eq(roles.id, roleId), eq(roles.organizationId, organizationId)))
      .limit(1);
    if (!role) throw new BadRequestError('Selected role does not belong to this business');
    if (role.code === 'business_owner') {
      throw new BadRequestError('The Business Owner role cannot be assigned to staff');
    }
    return role;
  }

  private async assertOwnWarehouse(tx: AppDb, organizationId: string, warehouseId: string) {
    const [wh] = await tx
      .select({ id: warehouses.id })
      .from(warehouses)
      .where(and(eq(warehouses.id, warehouseId), eq(warehouses.organizationId, organizationId)))
      .limit(1);
    if (!wh) throw new BadRequestError('Selected warehouse does not belong to this business');
  }

  /** Staff managers can hand out only what they hold themselves. */
  private assertCanGrant(actor: StaffActor, codes: Iterable<PermissionCode>) {
    if (actor.isOwner) return;
    for (const code of codes) {
      if (!actor.permissions.has(code)) {
        throw new ForbiddenError('You cannot grant or manage permissions that you do not have');
      }
    }
  }

  private async findOrCreateUserByMobile(tx: AppDb, mobileNumber: string, fullName: string) {
    await tx
      .insert(users)
      .values({ mobileNumber, phone: mobileNumber, fullName })
      .onConflictDoNothing({ target: users.mobileNumber });
    const [user] = await tx
      .select()
      .from(users)
      .where(eq(users.mobileNumber, mobileNumber))
      .limit(1);
    return user;
  }

  private async assertNotAlreadyStaff(tx: AppDb, organizationId: string, userId: string) {
    const [existing] = await tx
      .select({ id: organizationMemberships.id })
      .from(organizationMemberships)
      .where(
        and(
          eq(organizationMemberships.organizationId, organizationId),
          eq(organizationMemberships.userId, userId),
        ),
      )
      .limit(1);
    if (existing) {
      throw new ConflictError('A staff member with this mobile number already exists in this business');
    }
  }

  async addStaff(organizationId: string, actor: StaffActor, input: AddStaffInput) {
    return this.dbProvider.withTenant(organizationId, async (tx) => {
      const role = await this.assertStaffRole(tx, organizationId, input.roleId);
      if (input.assignedWarehouseId) {
        await this.assertOwnWarehouse(tx, organizationId, input.assignedWarehouseId);
      }

      const user = await this.findOrCreateUserByMobile(tx, input.mobileNumber, input.fullName);
      await this.assertNotAlreadyStaff(tx, organizationId, user.id);

      const [orgSettingsRow] = await tx
        .select({ employeeIdPrefix: organizationSettings.employeeIdPrefix })
        .from(organizationSettings)
        .where(eq(organizationSettings.organizationId, organizationId))
        .limit(1);
      const employeeCode = await nextSequentialNumber(tx, {
        organizationId,
        sequenceType: 'employee',
        financialYear: 'ALL',
        prefix: (orgSettingsRow?.employeeIdPrefix || 'EMP').toUpperCase(),
      });

      const [membership] = await tx
        .insert(organizationMemberships)
        .values({
          organizationId,
          userId: user.id,
          isOwner: false,
          isActive: true,
          invitedBy: actor.userId,
          employeeCode,
          department: input.department || null,
          designation: input.designation || null,
          assignedWarehouseId: input.assignedWarehouseId || null,
        })
        .returning();
      await tx
        .insert(membershipRoles)
        .values({ organizationId, membershipId: membership.id, roleId: role.id });
      if (input.permissions) {
        await saveStaffPermissions(
          tx,
          organizationId,
          { membershipId: membership.id, userId: user.id },
          withImpliedView(input.permissions),
        );
      }

      const granted = await this.loadMemberPermissions(tx, organizationId, membership);
      this.assertCanGrant(actor, granted);

      await writeAuditLog(tx, {
        organizationId,
        userId: actor.userId,
        action: 'staff.added',
        entityType: 'organization_membership',
        entityId: membership.id,
        metadata: { employeeCode, roleCode: role.code, permissions: Array.from(granted) },
      });

      return { ...membership, fullName: user.fullName, mobileNumber: user.mobileNumber };
    });
  }

  private async loadMemberPermissions(
    tx: AppDb,
    organizationId: string,
    member: { id: string; userId: string; isOwner: boolean },
  ) {
    const access = await loadEffectiveAccess(tx, organizationId, [
      { membershipId: member.id, userId: member.userId, isOwner: member.isOwner },
    ]);
    return access.get(member.id)!.permissions;
  }

  /** Loads a staff member this actor may change: not the owner, not themself, not someone more privileged. */
  private async loadManageableMember(
    tx: AppDb,
    organizationId: string,
    actor: StaffActor,
    membershipId: string,
  ) {
    const [member] = await tx
      .select()
      .from(organizationMemberships)
      .where(
        and(
          eq(organizationMemberships.id, membershipId),
          eq(organizationMemberships.organizationId, organizationId),
        ),
      )
      .limit(1);
    if (!member) throw new NotFoundError('Staff member not found');
    if (member.isOwner) {
      throw new BadRequestError('The Business Owner cannot be changed or removed from staff');
    }
    if (member.userId === actor.userId) {
      throw new ForbiddenError('You cannot change your own staff access');
    }
    this.assertCanGrant(actor, await this.loadMemberPermissions(tx, organizationId, member));
    return member;
  }

  async updateStaff(
    organizationId: string,
    actor: StaffActor,
    membershipId: string,
    input: UpdateStaffInput,
  ) {
    return this.dbProvider.withTenant(organizationId, async (tx) => {
      const member = await this.loadManageableMember(tx, organizationId, actor, membershipId);
      const [currentUser] = await tx
        .select()
        .from(users)
        .where(eq(users.id, member.userId))
        .limit(1);

      if (input.assignedWarehouseId) {
        await this.assertOwnWarehouse(tx, organizationId, input.assignedWarehouseId);
      }

      // A user's mobile number is their login everywhere, so it is never edited from here.
      // A new number moves this staff record to that number's own account instead.
      let userId = member.userId;
      if (input.mobileNumber && input.mobileNumber !== currentUser.mobileNumber) {
        const nextUser = await this.findOrCreateUserByMobile(
          tx,
          input.mobileNumber,
          input.fullName ?? currentUser.fullName,
        );
        await this.assertNotAlreadyStaff(tx, organizationId, nextUser.id);
        userId = nextUser.id;
        await tx
          .update(staffPermissions)
          .set({ userId, updatedAt: new Date() })
          .where(
            and(
              eq(staffPermissions.organizationId, organizationId),
              eq(staffPermissions.userId, member.userId),
            ),
          );
      } else if (input.fullName && input.fullName !== currentUser.fullName) {
        const elsewhere = await tx
          .select({ id: organizationMemberships.id })
          .from(organizationMemberships)
          .where(
            and(
              eq(organizationMemberships.userId, userId),
              ne(organizationMemberships.organizationId, organizationId),
            ),
          )
          .limit(1);
        if (elsewhere.length > 0) {
          throw new BadRequestError(
            'This person uses LedgerFlow outside your business, so their name cannot be changed here',
          );
        }
        await tx
          .update(users)
          .set({ fullName: input.fullName, updatedAt: new Date() })
          .where(eq(users.id, userId));
      }

      await tx
        .update(organizationMemberships)
        .set({
          userId,
          ...(input.isActive !== undefined ? { isActive: input.isActive } : {}),
          ...(input.department !== undefined ? { department: input.department || null } : {}),
          ...(input.designation !== undefined ? { designation: input.designation || null } : {}),
          ...(input.assignedWarehouseId !== undefined
            ? { assignedWarehouseId: input.assignedWarehouseId || null }
            : {}),
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(organizationMemberships.id, membershipId),
            eq(organizationMemberships.organizationId, organizationId),
          ),
        );

      if (input.roleId) {
        const role = await this.assertStaffRole(tx, organizationId, input.roleId);
        await tx
          .delete(membershipRoles)
          .where(
            and(
              eq(membershipRoles.organizationId, organizationId),
              eq(membershipRoles.membershipId, membershipId),
            ),
          );
        await tx.insert(membershipRoles).values({ organizationId, membershipId, roleId: role.id });
      }
      if (input.permissions) {
        await saveStaffPermissions(tx, organizationId, { membershipId, userId }, withImpliedView(input.permissions));
      }

      const granted = await this.loadMemberPermissions(tx, organizationId, {
        id: membershipId,
        userId,
        isOwner: false,
      });
      this.assertCanGrant(actor, granted);

      await writeAuditLog(tx, {
        organizationId,
        userId: actor.userId,
        action: 'staff.updated',
        entityType: 'organization_membership',
        entityId: membershipId,
        metadata: {
          isActive: input.isActive,
          roleId: input.roleId,
          mobileChanged: userId !== member.userId,
          permissions: Array.from(granted),
        },
      });
      return { updated: true };
    });
  }

  async removeStaff(organizationId: string, actor: StaffActor, membershipId: string) {
    return this.dbProvider.withTenant(organizationId, async (tx) => {
      const member = await this.loadManageableMember(tx, organizationId, actor, membershipId);
      await tx
        .delete(staffPermissions)
        .where(
          and(
            eq(staffPermissions.organizationId, organizationId),
            eq(staffPermissions.userId, member.userId),
          ),
        );
      await tx
        .delete(organizationMemberships)
        .where(
          and(
            eq(organizationMemberships.id, membershipId),
            eq(organizationMemberships.organizationId, organizationId),
          ),
        );
      await writeAuditLog(tx, {
        organizationId,
        userId: actor.userId,
        action: 'staff.removed',
        entityType: 'organization_membership',
        entityId: membershipId,
        metadata: { employeeCode: member.employeeCode },
      });
      return { removed: true };
    });
  }

  async listRolesAndPermissions(organizationId: string) {
    return this.dbProvider.withTenant(organizationId, async (tx) => {
      await this.ensurePermissionsExist(tx);
      const orgRoles = await tx
        .select()
        .from(roles)
        .where(eq(roles.organizationId, organizationId))
        .orderBy(asc(roles.createdAt));

      const roleIds = orgRoles.map((r) => r.id);
      const rpRows =
        roleIds.length > 0
          ? await tx
              .select({
                roleId: rolePermissions.roleId,
                permissionCode: permissions.code,
              })
              .from(rolePermissions)
              .innerJoin(permissions, eq(permissions.id, rolePermissions.permissionId))
              .where(
                and(
                  eq(rolePermissions.organizationId, organizationId),
                  inArray(rolePermissions.roleId, roleIds),
                ),
              )
          : [];

      const permsByRole = new Map<string, string[]>();
      for (const row of rpRows) {
        if (!isPermissionCode(row.permissionCode)) continue;
        const list = permsByRole.get(row.roleId) ?? [];
        list.push(row.permissionCode);
        permsByRole.set(row.roleId, list);
      }

      return {
        features: PERMISSION_FEATURES,
        roles: orgRoles.map((r) => ({
          ...r,
          permissions: permsByRole.get(r.id) ?? [],
        })),
      };
    });
  }

  async updateRolePermissions(
    organizationId: string,
    actor: StaffActor,
    roleId: string,
    requestedCodes: PermissionCode[],
  ) {
    const permissionCodes = withImpliedView(requestedCodes);
    this.assertCanGrant(actor, permissionCodes);
    return this.dbProvider.withTenant(organizationId, async (tx) => {
      const [role] = await tx
        .select()
        .from(roles)
        .where(and(eq(roles.id, roleId), eq(roles.organizationId, organizationId)))
        .limit(1);

      if (!role) throw new NotFoundError('Role not found');
      if (role.code === 'business_owner') {
        throw new BadRequestError('Business Owner permissions cannot be restricted');
      }
      // Taking access away from a stronger role is refused just like handing it out.
      const now = await tx
        .select({ code: permissions.code })
        .from(rolePermissions)
        .innerJoin(permissions, eq(permissions.id, rolePermissions.permissionId))
        .where(
          and(
            eq(rolePermissions.organizationId, organizationId),
            eq(rolePermissions.roleId, roleId),
          ),
        );
      this.assertCanGrant(actor, now.map((p) => p.code).filter(isPermissionCode));

      const permRows =
        permissionCodes.length > 0
          ? await tx.select().from(permissions).where(inArray(permissions.code, permissionCodes))
          : [];

      await tx
        .delete(rolePermissions)
        .where(
          and(
            eq(rolePermissions.organizationId, organizationId),
            eq(rolePermissions.roleId, roleId),
          ),
        );
      if (permRows.length > 0) {
        await tx.insert(rolePermissions).values(
          permRows.map((p) => ({
            organizationId,
            roleId,
            permissionId: p.id,
          })),
        );
      }

      await writeAuditLog(tx, {
        organizationId,
        userId: actor.userId,
        action: 'role.permissions_updated',
        entityType: 'role',
        entityId: roleId,
        metadata: { permissions: permissionCodes },
      });

      return { roleId, permissions: permRows.map((p) => p.code) };
    });
  }

  async getUserPreferences(userId: string) {
    const [prefs] = await this.dbProvider.db
      .select()
      .from(userPreferences)
      .where(eq(userPreferences.userId, userId))
      .limit(1);

    return (
      prefs
        ? { ...prefs, theme: prefs.theme === 'dark' ? 'dark' : 'light' }
        : {
            userId,
            theme: 'light',
          }
    );
  }

  async updateUserPreferences(
    userId: string,
    patch: { theme?: 'light' | 'dark'; organizationId?: string | null },
  ) {
    const [existing] = await this.dbProvider.db
      .select()
      .from(userPreferences)
      .where(eq(userPreferences.userId, userId))
      .limit(1);

    if (!existing) {
      const [created] = await this.dbProvider.db
        .insert(userPreferences)
        .values({
          userId,
          organizationId: patch.organizationId ?? null,
          theme: patch.theme ?? 'light',
        })
        .returning();
      return created;
    }

    const [updated] = await this.dbProvider.db
      .update(userPreferences)
      .set({
        ...(patch.theme !== undefined ? { theme: patch.theme } : {}),
        ...(patch.organizationId !== undefined ? { organizationId: patch.organizationId } : {}),
        updatedAt: new Date(),
      })
      .where(eq(userPreferences.userId, userId))
      .returning();

    return updated;
  }
}

