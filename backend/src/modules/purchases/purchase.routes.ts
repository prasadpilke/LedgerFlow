import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import { requirePermission } from '../../middleware/requirePermission.js';
import { validateBody } from '../../middleware/validate.js';
import { ForbiddenError } from '../../utils/errors.js';
import type { DatabaseProvider } from '../../providers/interfaces.js';
import { GST_TYPES } from '../../utils/gstOptions.js';
import { isoDate, MAX_NUMBER } from '../../utils/inputs.js';
import { paginationQuerySchema } from '../../utils/pagination.js';
import { PurchaseService } from './purchase.service.js';

const purchaseLineSchema = z.object({
  productId: z.string().uuid(),
  variantId: z.string().uuid().nullable().optional(),
  batchId: z.string().uuid().nullable().optional(),
  batchNumber: z.string().trim().max(100).optional(),
  manufacturingDate: isoDate.optional(),
  expiryDate: isoDate.optional(),
  loose: z.boolean().optional(),
  hsnSac: z.string().trim().max(30).nullable().optional(),
  quantity: z.coerce.number().positive().max(MAX_NUMBER),
  unitCost: z.coerce.number().min(0).max(MAX_NUMBER),
  discountAmount: z.coerce.number().min(0).optional().default(0),
  gstType: z.enum(GST_TYPES).nullable().optional(),
  taxRate: z.coerce.number().min(0).max(100).optional(),
});

const initialPaymentSchema = z.object({
  amount: z.coerce.number().positive(),
  paymentMethod: z.enum(['cash', 'upi', 'card', 'bank_transfer', 'cheque', 'other']),
  bankAccountId: z.string().uuid().nullable().optional(),
  referenceNumber: z.string().trim().max(120).optional(),
});

const createPurchaseSchema = z.object({
  supplierId: z.string().uuid(),
  warehouseId: z.string().uuid().optional(),
  supplierInvoiceNumber: z.string().trim().max(100).optional(),
  supplierInvoiceDate: isoDate.optional(),
  purchaseDate: isoDate.optional(),
  dueDate: isoDate.optional(),
  discountAmount: z.coerce.number().min(0).optional().default(0),
  shippingCharges: z.coerce.number().min(0).optional().default(0),
  additionalCharges: z.coerce.number().min(0).optional().default(0),
  roundOff: z.coerce.number().min(-10).max(10).optional().default(0),
  notes: z.string().trim().max(2000).optional(),
  items: z.array(purchaseLineSchema).min(1),
  receiveImmediately: z.boolean().optional().default(false),
  initialPayment: initialPaymentSchema.optional(),
  idempotencyKey: z.string().trim().max(160).optional(),
});

const cancelPurchaseSchema = z.object({
  reason: z.string().trim().min(2).max(500),
  refund: z
    .object({
      paymentMethod: z.enum(['cash', 'upi', 'card', 'bank_transfer', 'cheque']),
      bankAccountId: z.string().uuid().nullable().optional(),
    })
    .optional(),
});

function assertMayPay(req: Request): void {
  const { isOwner, permissions } = req.tenant!;
  if (
    (req.body.initialPayment || req.body.refund) &&
    !isOwner &&
    !permissions.has('payments_made:create')
  ) {
    throw new ForbiddenError('You may not record payments to suppliers. Leave the payment out');
  }
}

const receivePurchaseSchema = z.object({
  initialPayment: initialPaymentSchema.optional(),
  batches: z
    .array(
      z.object({
        itemId: z.string().uuid(),
        batchNumber: z.string().trim().max(100).optional(),
        manufacturingDate: isoDate.optional(),
        expiryDate: isoDate,
      }),
    )
    .optional(),
});

/** Routes of purchase bills. */
export function createPurchaseRouter(dbProvider: DatabaseProvider): Router {
  const router = Router();
  const service = new PurchaseService(dbProvider);

  router.get(
    '/',
    requirePermission('purchase_bills:view', 'payments_made:create', 'debit_notes:create'),
    async (req: Request, res: Response, next) => {
      try {
        const q = paginationQuerySchema
          .extend({
            status: z.string().optional(),
            supplierId: z.string().uuid().optional(),
            fromDate: z.string().optional(),
            toDate: z.string().optional(),
          })
          .parse(req.query);
        const data = await service.listPurchases(req.tenant!.organizationId, q);
        res.json({ success: true, data });
      } catch (err) {
        next(err);
      }
    },
  );

  router.post(
    '/',
    requirePermission('purchase_bills:create'),
    validateBody(createPurchaseSchema),
    async (req: Request, res: Response, next) => {
      try {
        assertMayPay(req);
        const data = await service.createPurchase(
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

  router.get(
    '/:id',
    requirePermission('purchase_bills:view', 'payments_made:create', 'debit_notes:create'),
    async (req: Request, res: Response, next) => {
      try {
        const data = await service.getPurchaseById(
          req.tenant!.organizationId,
          String(req.params.id),
        );
        const { isOwner, permissions } = req.tenant!;
        const seesPayments = isOwner || permissions.has('payments_made:view');
        res.json({
          success: true,
          data: seesPayments
            ? data
            : { ...data, settlements: [], advance: '0.00' },
        });
      } catch (err) {
        next(err);
      }
    },
  );

  router.put(
    '/:id',
    requirePermission('purchase_bills:edit'),
    validateBody(createPurchaseSchema.partial()),
    async (req: Request, res: Response, next) => {
      try {
        const data = await service.updateDraftPurchase(
          req.tenant!.organizationId,
          req.auth!.userId,
          String(req.params.id),
          req.body,
        );
        res.json({ success: true, data });
      } catch (err) {
        next(err);
      }
    },
  );

  router.post(
    '/:id/receive',
    requirePermission('purchase_bills:edit'),
    validateBody(receivePurchaseSchema),
    async (req: Request, res: Response, next) => {
      try {
        assertMayPay(req);
        const data = await service.receivePurchase(
          req.tenant!.organizationId,
          req.auth!.userId,
          String(req.params.id),
          req.body.initialPayment,
          req.body.batches,
        );
        res.json({ success: true, data });
      } catch (err) {
        next(err);
      }
    },
  );

  router.post(
    '/:id/cancel',
    requirePermission('purchase_bills:delete'),
    validateBody(cancelPurchaseSchema),
    async (req: Request, res: Response, next) => {
      try {
        assertMayPay(req);
        const data = await service.cancelPurchase(
          req.tenant!.organizationId,
          req.auth!.userId,
          String(req.params.id),
          req.body.reason,
          req.body.refund,
        );
        res.json({ success: true, data });
      } catch (err) {
        next(err);
      }
    },
  );

  return router;
}
