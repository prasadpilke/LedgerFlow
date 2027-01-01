import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import { requirePermission } from '../../middleware/requirePermission.js';
import { validateBody } from '../../middleware/validate.js';
import type { DatabaseProvider } from '../../providers/interfaces.js';
import { isoDate, MAX_NUMBER } from '../../utils/inputs.js';
import { ComplianceService } from './compliance.service.js';

const createEwaySchema = z.object({
  salesInvoiceId: z.string().uuid(),
  ewayBillNumber: z
    .string()
    .trim()
    .regex(/^\d{12}$/, 'E-way bill number must be 12 digits')
    .optional(),
  transporterName: z.string().trim().max(160).optional(),
  transporterId: z.string().trim().max(40).optional(),
  vehicleNumber: z.string().trim().max(40).optional(),
  distanceKm: z.coerce.number().int().min(0).max(10000).default(50),
  transportMode: z.enum(['road', 'rail', 'air', 'ship']).default('road'),
  toPincode: z.string().trim().max(10).optional(),
  toState: z.string().trim().max(100).optional(),
  validUntil: isoDate.optional(),
});

const month = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'Choose a month');
const returnType = z.enum(['2A', '2B']);
const money = z.coerce.number().min(0).max(MAX_NUMBER);

const importGstrSchema = z.object({
  returnType,
  filingPeriod: month,
  records: z
    .array(
      z.object({
        supplierGstin: z.string().trim().min(5).max(20),
        supplierName: z.string().trim().max(200).optional(),
        invoiceNumber: z.string().trim().min(1).max(80),
        invoiceDate: isoDate,
        taxableAmount: money,
        cgstAmount: money.optional(),
        sgstAmount: money.optional(),
        igstAmount: money.optional(),
        totalTax: money.optional(),
        invoiceTotal: money.optional(),
      }),
    )
    .min(1)
    .max(5000),
});

const followupSchema = z.object({
  id: z.string().uuid().optional(),
  name: z.string().trim().min(2).max(140),
  triggerType: z.enum(['before_due', 'on_due', 'after_due']),
  daysOffset: z.coerce.number().int().min(0).max(365),
  channel: z.enum(['email', 'whatsapp', 'both']),
  subjectTemplate: z.string().trim().min(2).max(250),
  messageTemplate: z.string().trim().min(2).max(2000),
  isActive: z.boolean().default(true),
});

/** Routes for e-way bills, the GST overview, matching with the GST portal, and reminders. */
export function createComplianceRouter(dbProvider: DatabaseProvider): Router {
  const router = Router();
  const service = new ComplianceService(dbProvider);

  // E-Way Dispatch
  router.get('/eway-bills', requirePermission('invoices:view', 'delivery_challans:view'), async (req: Request, res: Response, next) => {
    try {
      const data = await service.listEwayBills(req.tenant!.organizationId);
      res.json({ success: true, data });
    } catch (err) {
      next(err);
    }
  });

  router.post(
    '/eway-bills',
    requirePermission('invoices:edit', 'delivery_challans:edit'),
    validateBody(createEwaySchema),
    async (req: Request, res: Response, next) => {
      try {
        const data = await service.createEwayBill(
          req.tenant!.organizationId,
          req.auth!.userId,
          req.body,
        );
        res.status(201).json({ success: true, data });
      } catch (err) {
        next(err);
      }
    },
  );

  // GST Overview & GSTR-2A/2B ITC Match
  router.get('/gst-overview', requirePermission('gst_reports:view'), async (req: Request, res: Response, next) => {
    try {
      const data = await service.getGstOverview(
        req.tenant!.organizationId,
        month.optional().parse(req.query.month),
      );
      res.json({ success: true, data });
    } catch (err) {
      next(err);
    }
  });

  router.get('/gstr-portal', requirePermission('gst_reports:view'), async (req: Request, res: Response, next) => {
    try {
      const data = await service.listGstrPortal(
        req.tenant!.organizationId,
        returnType.default('2A').parse(req.query.returnType),
        month.optional().parse(req.query.period),
      );
      res.json({ success: true, data });
    } catch (err) {
      next(err);
    }
  });

  router.delete(
    '/gstr-portal',
    requirePermission('purchase_bills:create'),
    async (req: Request, res: Response, next) => {
      try {
        const data = await service.clearGstrPortal(
          req.tenant!.organizationId,
          req.auth!.userId,
          returnType.parse(req.query.returnType),
          month.parse(req.query.period),
        );
        res.json({ success: true, data });
      } catch (err) {
        next(err);
      }
    },
  );

  router.post(
    '/gstr-portal/import',
    requirePermission('purchase_bills:create'),
    validateBody(importGstrSchema),
    async (req: Request, res: Response, next) => {
      try {
        const data = await service.importGstrPortal(
          req.tenant!.organizationId,
          req.auth!.userId,
          req.body,
        );
        res.status(201).json({ success: true, data });
      } catch (err) {
        next(err);
      }
    },
  );

  // Payment Follow-up Rules
  router.get('/followups', requirePermission('payment_receipts:view'), async (req: Request, res: Response, next) => {
    try {
      const data = await service.listFollowups(req.tenant!.organizationId);
      res.json({ success: true, data });
    } catch (err) {
      next(err);
    }
  });

  router.post(
    '/followups',
    requirePermission('settings:edit'),
    validateBody(followupSchema),
    async (req: Request, res: Response, next) => {
      try {
        const data = await service.saveFollowupRule(req.tenant!.organizationId, req.body);
        res.json({ success: true, data });
      } catch (err) {
        next(err);
      }
    },
  );

  return router;
}
