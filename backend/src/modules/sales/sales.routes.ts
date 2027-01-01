import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import { requirePermission } from '../../middleware/requirePermission.js';
import { validateBody } from '../../middleware/validate.js';
import type { DatabaseProvider } from '../../providers/interfaces.js';
import { GST_TYPES } from '../../utils/gstOptions.js';
import { isoDate, MAX_NUMBER } from '../../utils/inputs.js';
import { paginationQuerySchema } from '../../utils/pagination.js';
import { canViewProductCosts } from '../products/productAccess.js';
import { signatureFieldsSchema } from '../businessImages/businessImage.service.js';
import {
  assertSalesDocAccess,
  canAccessSalesDoc,
  SALES_DOC_TYPES,
  salesDocPermissions,
} from './docTypeAccess.js';
import { SalesService } from './sales.service.js';

const salesLineSchema = z.object({
  productId: z.string().uuid(),
  variantId: z.string().uuid().nullable().optional(),
  batchId: z.string().uuid().nullable().optional(),
  description: z.string().trim().max(500).optional(),
  hsnSac: z.string().trim().max(30).nullable().optional(),
  quantity: z.coerce.number().positive().max(MAX_NUMBER),
  loose: z.boolean().optional(),
  unitPrice: z.coerce.number().min(0).max(MAX_NUMBER).optional(),
  discountType: z.enum(['percent', 'amount']).optional().default('percent'),
  discountPercent: z.coerce.number().min(0).max(100).optional().default(0),
  discountAmount: z.coerce.number().min(0).optional().default(0),
  gstType: z.enum(GST_TYPES).nullable().optional(),
  taxRate: z.coerce.number().min(0).max(100).optional(),
  isTaxExempt: z.boolean().optional(),
});

const initialPaymentSchema = z.object({
  /** Leave out to settle the full total computed by the server. */
  amount: z.coerce.number().positive().optional(),
  paymentMethod: z.enum(['cash', 'upi', 'card', 'bank_transfer', 'cheque', 'other']),
  bankAccountId: z.string().uuid().nullable().optional(),
  referenceNumber: z.string().trim().max(120).optional(),
});

const createInvoiceSchema = z.object({
  customerId: z.string().uuid().nullable().optional(),
  walkInCustomerName: z.string().trim().max(200).optional(),
  warehouseId: z.string().uuid().optional(),
  invoiceDate: isoDate.optional(),
  dueDate: isoDate.optional(),
  placeOfSupply: z.string().trim().max(100).optional(),
  customerPoNumber: z.string().trim().max(100).optional(),
  paymentTerms: z.string().trim().max(100).optional(),
  discountAmount: z.coerce.number().min(0).optional().default(0),
  shippingCharges: z.coerce.number().min(0).max(MAX_NUMBER).optional().default(0),
  packagingCharges: z.coerce.number().min(0).max(MAX_NUMBER).optional().default(0),
  additionalCharges: z.coerce.number().min(0).max(MAX_NUMBER).optional().default(0),
  roundOff: z.coerce.number().min(-MAX_NUMBER).max(MAX_NUMBER).optional().default(0),
  notes: z.string().trim().max(2000).optional(),
  termsAndConditions: z.string().trim().max(4000).optional(),
  internalRemarks: z.string().trim().max(1000).optional(),
  quotationId: z.string().uuid().nullable().optional(),
  salesOrderId: z.string().uuid().nullable().optional(),
  docType: z.enum(SALES_DOC_TYPES).optional(),
  currencyCode: z.string().trim().min(3).max(10).optional(),
  exchangeRate: z.coerce.number().positive().optional(),
  lutBondNumber: z.string().trim().max(100).optional(),
  portCode: z.string().trim().max(40).optional(),
  shippingBillNumber: z.string().trim().max(80).optional(),
  shippingBillDate: isoDate.optional(),
  parentInvoiceId: z.string().uuid().nullable().optional(),
  bankAccountId: z.string().uuid().nullable().optional(),
  gstApplicableOverride: z.boolean().optional(),
  ...signatureFieldsSchema.shape,
  items: z.array(salesLineSchema).min(1),
  finalizeImmediately: z.boolean().optional().default(false),
  overrideCreditLimit: z.boolean().optional().default(false),
  initialPayment: initialPaymentSchema.optional(),
  idempotencyKey: z.string().trim().max(160).optional(),
});

/** Links and export details are set when a document is created and stay as they are. */
const updateDraftSchema = createInvoiceSchema.omit({
  docType: true,
  quotationId: true,
  salesOrderId: true,
  parentInvoiceId: true,
  idempotencyKey: true,
});

const ewayBillNumberSchema = z.object({
  ewayBillNumber: z
    .string()
    .trim()
    .regex(/^\d{12}$/, 'E-way bill number must be 12 digits')
    .nullable(),
});

const finalizeInvoiceSchema = z.object({
  initialPayment: initialPaymentSchema.optional(),
  overrideCreditLimit: z.boolean().optional(),
});

const cancelInvoiceSchema = z.object({
  reason: z.string().trim().min(2).max(500),
  refund: z
    .object({
      paymentMethod: z.enum(['cash', 'upi', 'card', 'bank_transfer', 'cheque']),
      bankAccountId: z.string().uuid().nullable().optional(),
    })
    .optional(),
});

/** What the goods cost is only for people who buy or read reports. */
function withoutCosts<T>(req: Request, data: T): T {
  if (canViewProductCosts(req)) return data;
  return JSON.parse(
    JSON.stringify(data, (key, value) =>
      key === 'costTotal' || key === 'costPriceSnapshot' ? undefined : value,
    ),
  ) as T;
}

/** Only somebody who may change the credit limit of a customer may bill above it. */
const maySetCredit = (req: Request) =>
  req.tenant!.isOwner || req.tenant!.permissions.has('customers:edit');

/** Routes of invoices and the other sales documents. Costs are left out for people who may not see them. */
export function createSalesRouter(dbProvider: DatabaseProvider): Router {
  const router = Router();
  const service = new SalesService(dbProvider);

  router.get(
    '/invoices',
    requirePermission(...salesDocPermissions('view')),
    async (req: Request, res: Response, next) => {
      try {
        const q = paginationQuerySchema
          .extend({
            status: z.string().optional(),
            docType: z.string().optional(),
            customerId: z.string().uuid().optional(),
            fromDate: z.string().optional(),
            toDate: z.string().optional(),
          })
          .parse(req.query);
        const docTypes = SALES_DOC_TYPES.filter(
          (t) =>
            canAccessSalesDoc(req, t, 'view') && (!q.docType || q.docType === 'all' || q.docType === t),
        );
        const data = await service.listInvoices(req.tenant!.organizationId, { ...q, docTypes });
        res.json({ success: true, data: withoutCosts(req, data) });
      } catch (err) {
        next(err);
      }
    },
  );

  router.post(
    '/invoices',
    requirePermission(...salesDocPermissions('create')),
    validateBody(createInvoiceSchema),
    async (req: Request, res: Response, next) => {
      try {
        assertSalesDocAccess(req, req.body.docType ?? 'tax_invoice', 'create');
        const headerIdem = req.headers['idempotency-key'];
        const idempotencyKey =
          req.body.idempotencyKey || (typeof headerIdem === 'string' ? headerIdem : undefined);

        const data = await service.createInvoice(req.tenant!.organizationId, req.auth!.userId, {
          ...req.body,
          overrideCreditLimit: req.body.overrideCreditLimit && maySetCredit(req),
          idempotencyKey,
        });
        res.status(201).json({ success: true, data: withoutCosts(req, data) });
      } catch (err) {
        next(err);
      }
    },
  );

  router.get(
    '/invoices/:id',
    requirePermission(...salesDocPermissions('view')),
    async (req: Request, res: Response, next) => {
      try {
        const data = await service.getInvoiceById(
          req.tenant!.organizationId,
          String(req.params.id),
        );
        assertSalesDocAccess(req, data.invoice.docType, 'view');
        res.json({ success: true, data: withoutCosts(req, data) });
      } catch (err) {
        next(err);
      }
    },
  );

  router.put(
    '/invoices/:id',
    requirePermission(...salesDocPermissions('edit')),
    validateBody(updateDraftSchema),
    async (req: Request, res: Response, next) => {
      try {
        const organizationId = req.tenant!.organizationId;
        const invoiceId = String(req.params.id);
        assertSalesDocAccess(req, await service.getDocType(organizationId, invoiceId), 'edit');
        const data = await service.updateDraftInvoice(
          organizationId,
          req.auth!.userId,
          invoiceId,
          req.body,
        );
        res.json({ success: true, data: withoutCosts(req, data) });
      } catch (err) {
        next(err);
      }
    },
  );

  router.patch(
    '/invoices/:id/eway-bill-number',
    requirePermission(...salesDocPermissions('create'), ...salesDocPermissions('edit')),
    validateBody(ewayBillNumberSchema),
    async (req: Request, res: Response, next) => {
      try {
        const organizationId = req.tenant!.organizationId;
        const invoiceId = String(req.params.id);
        assertSalesDocAccess(
          req,
          await service.getDocType(organizationId, invoiceId),
          'create',
          'edit',
        );
        const data = await service.setEwayBillNumber(
          organizationId,
          req.auth!.userId,
          invoiceId,
          req.body.ewayBillNumber,
        );
        res.json({ success: true, data: withoutCosts(req, data) });
      } catch (err) {
        next(err);
      }
    },
  );

  router.post(
    '/invoices/:id/finalize',
    requirePermission(...salesDocPermissions('create'), ...salesDocPermissions('edit')),
    validateBody(finalizeInvoiceSchema),
    async (req: Request, res: Response, next) => {
      try {
        assertSalesDocAccess(
          req,
          await service.getDocType(req.tenant!.organizationId, String(req.params.id)),
          'create',
          'edit',
        );
        const data = await service.finalizeInvoice(
          req.tenant!.organizationId,
          req.auth!.userId,
          String(req.params.id),
          req.body.initialPayment,
          { overrideCreditLimit: req.body.overrideCreditLimit && maySetCredit(req) },
        );
        res.json({ success: true, data: withoutCosts(req, data) });
      } catch (err) {
        next(err);
      }
    },
  );

  router.post(
    '/invoices/:id/convert',
    requirePermission('invoices:create'),
    async (req: Request, res: Response, next) => {
      try {
        assertSalesDocAccess(
          req,
          await service.getDocType(req.tenant!.organizationId, String(req.params.id)),
          'view',
        );
        const data = await service.convertToInvoice(
          req.tenant!.organizationId,
          req.auth!.userId,
          String(req.params.id),
          { finalizeImmediately: req.body?.finalizeImmediately !== false },
        );
        res.status(201).json({ success: true, data: withoutCosts(req, data) });
      } catch (err) {
        next(err);
      }
    },
  );

  router.post(
    '/invoices/:id/cancel',
    requirePermission(...salesDocPermissions('delete')),
    validateBody(cancelInvoiceSchema),
    async (req: Request, res: Response, next) => {
      try {
        assertSalesDocAccess(
          req,
          await service.getDocType(req.tenant!.organizationId, String(req.params.id)),
          'delete',
        );
        const data = await service.cancelInvoice(
          req.tenant!.organizationId,
          req.auth!.userId,
          String(req.params.id),
          req.body.reason,
          req.body.refund,
        );
        res.json({ success: true, data: withoutCosts(req, data) });
      } catch (err) {
        next(err);
      }
    },
  );

  return router;
}
