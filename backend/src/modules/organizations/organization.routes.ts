import { Router, type Request, type Response } from 'express';
import multer from 'multer';
import { z } from 'zod';
import { ORG_ID_COOKIE } from '../../middleware/authenticate.js';
import { requirePermission } from '../../middleware/requirePermission.js';
import { validateBody } from '../../middleware/validate.js';
import type { DatabaseProvider } from '../../providers/interfaces.js';
import { getCookieBaseOptions } from '../../utils/cookies.js';
import { gstinProblem } from '../../utils/gst.js';
import { isoDate } from '../../utils/inputs.js';
import { mobileNumberSchema } from '../../utils/mobile.js';
import { BusinessImageService, MAX_BUSINESS_IMAGE_BYTES } from '../businessImages/businessImage.service.js';
import { ALL_PERMISSIONS, SALES_SERIES, type PermissionCode, type SalesSeries } from './constants.js';
import {
  lettersSchema,
  onboardingSchema,
  OrganizationService,
  type StaffActor,
} from './organization.service.js';

const updateOrgSchema = z
  .object({
    name: z.string().trim().min(2).max(200).optional(),
    businessType: z.string().trim().min(2).max(100).optional(),
    email: z.string().trim().email().nullable().optional().or(z.literal('')),
    phone: z.string().trim().max(30).nullable().optional(),
    addressLine1: z.string().trim().max(300).nullable().optional(),
    addressLine2: z.string().trim().max(300).nullable().optional(),
    city: z.string().trim().max(100).nullable().optional(),
    state: z.string().trim().max(100).nullable().optional(),
    pinCode: z.string().trim().max(20).nullable().optional(),
    country: z.string().trim().max(100).optional(),
    gstRegistered: z.boolean().optional(),
    gstin: z.string().trim().toUpperCase().nullable().optional().or(z.literal('')),
    currency: z.string().trim().min(3).max(10).optional(),
    /** A logo is added through its own address and can only be taken off here. */
    logoUrl: z.null().optional(),
  })
  .superRefine((data, ctx) => {
    const problem = data.gstin && gstinProblem(data.gstin);
    if (problem) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['gstin'], message: problem });
  });

const updateSettingsSchema = z.object({
  allowNegativeStock: z.boolean().optional(),
  blockExpiredSales: z.boolean().optional(),
  discountApprovalThreshold: z.coerce
    .number()
    .min(0)
    .max(100)
    .transform((v) => v.toFixed(2))
    .optional(),
  employeeIdPrefix: z
    .string()
    .trim()
    .min(1)
    .max(15)
    .regex(/^[A-Za-z0-9_-]+$/, 'Prefix can only contain letters, numbers, - and _')
    .optional(),
  periodLockDate: isoDate.nullable().optional(),
  invoicePrefix: lettersSchema.optional(),
  purchasePrefix: lettersSchema.optional(),
  defaultPaymentTerms: z.string().trim().max(100).nullable().optional(),
  defaultNotes: z.string().trim().max(2000).nullable().optional(),
  showBusinessGstin: z.boolean().optional(),
  showBusinessAddress: z.boolean().optional(),
  showBankDetails: z.boolean().optional(),
  bankDetails: z.string().trim().max(2000).nullable().optional(),
  footerText: z.string().trim().max(1000).nullable().optional(),
  signatureLabel: z.string().trim().max(150).nullable().optional(),
  showSignature: z.boolean().optional(),
  printTemplate: z.enum(['classic', 'compact', 'modern', 'detailed']).optional(),
  paperSize: z.enum(['A4', 'A5', 'thermal_80mm']).optional(),
  visibleFields: z.record(z.boolean()).optional(),
  counterPaperSize: z.enum(['A4', 'A5', 'thermal_80mm']).nullable().optional(),
  seriesConfig: z
    .record(
      z.enum(Object.keys(SALES_SERIES) as [SalesSeries, ...SalesSeries[]]),
      z.object({ prefix: lettersSchema.optional(), fyReset: z.boolean().optional() }),
    )
    .optional(),
});

const updatePreferencesSchema = z.object({
  theme: z.enum(['light', 'dark']).optional(),
});

const addStaffSchema = z.object({
  fullName: z.string().trim().min(2, 'Enter the staff name').max(200),
  mobileNumber: mobileNumberSchema,
  roleId: z.string().uuid('Select a role'),
  permissions: z.array(z.enum(ALL_PERMISSIONS)).optional(),
  department: z.string().trim().max(120).nullable().optional(),
  designation: z.string().trim().max(120).nullable().optional(),
  assignedWarehouseId: z.string().uuid().nullable().optional(),
});

const updateStaffSchema = addStaffSchema.partial().extend({ isActive: z.boolean().optional() });

const updateRolePermsSchema = z.object({
  permissions: z.array(z.enum(ALL_PERMISSIONS)),
});

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_BUSINESS_IMAGE_BYTES },
});

function staffActor(req: Request): StaffActor {
  return {
    userId: req.auth!.userId,
    isOwner: req.tenant!.isOwner,
    permissions: req.tenant!.permissions,
  };
}

/** Whoever prints bills needs the bank details on them. Nobody else has to see them. */
const SEES_BANK_DETAILS: PermissionCode[] = [
  'settings:view',
  'invoices:view',
  'pos:view',
  'proforma:view',
  'delivery_challans:view',
  'quotations:view',
  'sales_orders:view',
];

/** Routes of a business: its details, logo, settings, staff and roles. */
export function createOrganizationRouter(dbProvider: DatabaseProvider): Router {
  const router = Router();
  const service = new OrganizationService(dbProvider);
  const images = new BusinessImageService(dbProvider);

  router.get('/businesses', async (req: Request, res: Response, next) => {
    try {
      const businesses = await service.getUserMemberships(req.auth!.userId);
      res.json({ success: true, data: businesses });
    } catch (err) {
      next(err);
    }
  });

  router.post(
    '/businesses',
    validateBody(onboardingSchema),
    async (req: Request, res: Response, next) => {
      try {
        const org = await service.createOrganizationFromOnboarding(req.auth!.userId, req.body);
        res.cookie(ORG_ID_COOKIE, org.id, {
          ...getCookieBaseOptions(),
          maxAge: 1000 * 60 * 60 * 24 * 30,
        });
        res.status(201).json({ success: true, data: { organization: org } });
      } catch (err) {
        next(err);
      }
    },
  );

  router.get('/current', async (req: Request, res: Response, next) => {
    try {
      const { organizationId, isOwner, permissions } = req.tenant!;
      const data = await service.getCurrentOrganization(organizationId);
      const seesBank = isOwner || SEES_BANK_DETAILS.some((code) => permissions.has(code));
      res.json({
        success: true,
        data: seesBank
          ? data
          : { ...data, invoiceSettings: { ...data.invoiceSettings, bankDetails: null } },
      });
    } catch (err) {
      next(err);
    }
  });

  router.put(
    '/current',
    requirePermission('settings:edit'),
    validateBody(updateOrgSchema),
    async (req: Request, res: Response, next) => {
      try {
        const payload = {
          ...req.body,
          email: req.body.email === '' ? null : req.body.email,
          gstin: req.body.gstin === '' ? null : req.body.gstin,
        };
        const updated = await service.updateCurrentOrganization(
          req.tenant!.organizationId,
          req.auth!.userId,
          payload,
        );
        res.json({ success: true, data: updated });
      } catch (err) {
        next(err);
      }
    },
  );

  router.post(
    '/current/logo',
    requirePermission('settings:edit'),
    upload.single('logo'),
    async (req: Request, res: Response, next) => {
      try {
        if (!req.file) {
          res.status(400).json({
            success: false,
            error: { code: 'BAD_REQUEST', message: 'Logo file is required' },
          });
          return;
        }
        const { organizationId } = req.tenant!;
        const { userId } = req.auth!;
        // Kept in the database like signatures, so printed and shared bills never lose it.
        const uploaded = await images.upload(organizationId, userId, {
          kind: 'business_logo',
          name: req.file.originalname,
          buffer: req.file.buffer,
          canSetDefault: false,
        });
        const updated = await service.updateCurrentOrganization(organizationId, userId, {
          logoUrl: uploaded.url,
        });
        res.json({ success: true, data: { logoUrl: uploaded.url, organization: updated } });
      } catch (err) {
        next(err);
      }
    },
  );

  router.put(
    '/settings',
    requirePermission('settings:edit'),
    validateBody(updateSettingsSchema),
    async (req: Request, res: Response, next) => {
      try {
        const data = await service.updateSettings(
          req.tenant!.organizationId,
          req.auth!.userId,
          req.body,
        );
        res.json({ success: true, data });
      } catch (err) {
        next(err);
      }
    },
  );

  router.get(
    '/staff',
    requirePermission('staff:view'),
    async (req: Request, res: Response, next) => {
      try {
        const staff = await service.listStaff(req.tenant!.organizationId);
        res.json({ success: true, data: staff });
      } catch (err) {
        next(err);
      }
    },
  );

  router.post(
    '/staff',
    requirePermission('staff:create'),
    validateBody(addStaffSchema),
    async (req: Request, res: Response, next) => {
      try {
        const data = await service.addStaff(req.tenant!.organizationId, staffActor(req), req.body);
        res.status(201).json({ success: true, data });
      } catch (err) {
        next(err);
      }
    },
  );

  router.put(
    '/staff/:membershipId',
    requirePermission('staff:edit'),
    validateBody(updateStaffSchema),
    async (req: Request, res: Response, next) => {
      try {
        const data = await service.updateStaff(
          req.tenant!.organizationId,
          staffActor(req),
          String(req.params.membershipId),
          req.body,
        );
        res.json({ success: true, data });
      } catch (err) {
        next(err);
      }
    },
  );

  router.delete(
    '/staff/:membershipId',
    requirePermission('staff:delete'),
    async (req: Request, res: Response, next) => {
      try {
        const data = await service.removeStaff(
          req.tenant!.organizationId,
          staffActor(req),
          String(req.params.membershipId),
        );
        res.json({ success: true, data });
      } catch (err) {
        next(err);
      }
    },
  );

  router.get(
    '/roles',
    requirePermission('staff:view'),
    async (req: Request, res: Response, next) => {
      try {
        const data = await service.listRolesAndPermissions(req.tenant!.organizationId);
        res.json({ success: true, data });
      } catch (err) {
        next(err);
      }
    },
  );

  router.put(
    '/roles/:roleId/permissions',
    requirePermission('staff:edit'),
    validateBody(updateRolePermsSchema),
    async (req: Request, res: Response, next) => {
      try {
        const data = await service.updateRolePermissions(
          req.tenant!.organizationId,
          staffActor(req),
          String(req.params.roleId),
          req.body.permissions as PermissionCode[],
        );
        res.json({ success: true, data });
      } catch (err) {
        next(err);
      }
    },
  );

  router.get('/preferences', async (req: Request, res: Response, next) => {
    try {
      const prefs = await service.getUserPreferences(req.auth!.userId);
      res.json({ success: true, data: prefs });
    } catch (err) {
      next(err);
    }
  });

  router.put(
    '/preferences',
    validateBody(updatePreferencesSchema),
    async (req: Request, res: Response, next) => {
      try {
        const prefs = await service.updateUserPreferences(req.auth!.userId, req.body);
        res.json({ success: true, data: prefs });
      } catch (err) {
        next(err);
      }
    },
  );

  return router;
}

