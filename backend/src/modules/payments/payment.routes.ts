import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import { requirePermission } from '../../middleware/requirePermission.js';
import { validateBody } from '../../middleware/validate.js';
import type { DatabaseProvider } from '../../providers/interfaces.js';
import { ForbiddenError } from '../../utils/errors.js';
import { paginationQuerySchema } from '../../utils/pagination.js';
import type { PermissionCode } from '../organizations/constants.js';
import { PaymentService } from './payment.service.js';

const createPaymentSchema = z.object({
  partyType: z.enum(['customer', 'supplier']),
  isRefund: z.boolean().optional().default(false),
  customerId: z.string().uuid().optional(),
  supplierId: z.string().uuid().optional(),
  salesInvoiceId: z.string().uuid().optional(),
  purchaseId: z.string().uuid().optional(),
  creditNoteId: z.string().uuid().optional(),
  debitNoteId: z.string().uuid().optional(),
  bankAccountId: z.string().uuid().nullable().optional(),
  paymentDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  amount: z.coerce.number().positive(),
  paymentMethod: z.enum(['cash', 'upi', 'card', 'bank_transfer', 'cheque', 'other']),
  referenceNumber: z.string().trim().max(120).optional(),
  notes: z.string().trim().max(1000).optional(),
  idempotencyKey: z.string().trim().max(160).optional(),
});

const correctPaymentSchema = createPaymentSchema
  .pick({ amount: true, paymentMethod: true, bankAccountId: true, referenceNumber: true, notes: true })
  .extend({ paymentDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/) });

const createTdsSchema = z.object({
  direction: z.enum(['receivable', 'payable']).default('receivable'),
  customerId: z.string().uuid().optional(),
  supplierId: z.string().uuid().optional(),
  salesInvoiceId: z.string().uuid().optional(),
  purchaseId: z.string().uuid().optional(),
  entryDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  sectionCode: z.string().trim().min(2).max(30),
  ratePercent: z.coerce.number().min(0).max(100),
  baseAmount: z.coerce.number().positive(),
  tdsAmount: z.coerce.number().min(0).optional(),
  certificateNumber: z.string().trim().max(100).optional(),
  notes: z.string().trim().max(500).optional(),
});

const useAdvanceSchema = z.object({
  partyType: z.enum(['customer', 'supplier']),
  billId: z.string().uuid(),
});

function canAccessPayments(
  req: Request,
  partyType: 'customer' | 'supplier',
  action: 'view' | 'create' | 'delete',
): boolean {
  const code: PermissionCode = `${partyType === 'customer' ? 'payment_receipts' : 'payments_made'}:${action}`;
  return req.tenant!.isOwner || req.tenant!.permissions.has(code);
}

/** Routes for money in and out, correcting and undoing a payment, paid-ahead money and TDS. */
export function createPaymentRouter(dbProvider: DatabaseProvider): Router {
  const router = Router();
  const service = new PaymentService(dbProvider);

  router.get(
    '/',
    requirePermission('payment_receipts:view', 'payments_made:view'),
    async (req: Request, res: Response, next) => {
      try {
        const q = paginationQuerySchema
          .extend({
            partyType: z.enum(['customer', 'supplier']).optional(),
            direction: z.enum(['incoming', 'outgoing']).optional(),
            partyId: z.string().uuid().optional(),
            paymentMethod: z.string().optional(),
            fromDate: z.string().optional(),
            toDate: z.string().optional(),
          })
          .parse(req.query);
        // Customer money needs the receipts permission, supplier money the payments-made one.
        const allowed = (['customer', 'supplier'] as const).filter((t) =>
          canAccessPayments(req, t, 'view'),
        );
        const partyTypes = q.partyType ? allowed.filter((t) => t === q.partyType) : allowed;
        const data = await service.listPayments(req.tenant!.organizationId, { ...q, partyTypes });
        res.json({ success: true, data });
      } catch (err) {
        next(err);
      }
    },
  );

  router.post(
    '/',
    requirePermission('payment_receipts:create', 'payments_made:create'),
    validateBody(createPaymentSchema),
    async (req: Request, res: Response, next) => {
      try {
        if (!canAccessPayments(req, req.body.partyType, 'create')) {
          throw new ForbiddenError('Insufficient permissions to record this payment');
        }
        // Giving money back needs the same permission as the note it is given back for.
        const noteCode: PermissionCode =
          req.body.partyType === 'customer' ? 'credit_notes:create' : 'debit_notes:create';
        if (req.body.isRefund && !req.tenant!.isOwner && !req.tenant!.permissions.has(noteCode)) {
          throw new ForbiddenError('You may not give money back. Ask the owner or a manager');
        }
        const headerIdem = req.headers['idempotency-key'];
        const idempotencyKey =
          req.body.idempotencyKey || (typeof headerIdem === 'string' ? headerIdem : undefined);

        const result = await service.createPayment(req.tenant!.organizationId, req.auth!.userId, {
          ...req.body,
          idempotencyKey,
        });

        res.status(result.deduplicated ? 200 : 201).json({
          success: true,
          data: result.payment,
          deduplicated: result.deduplicated,
        });
      } catch (err) {
        next(err);
      }
    },
  );

  router.get('/tds', requirePermission('payments_made:view', 'payment_receipts:view'), async (req: Request, res: Response, next) => {
    try {
      const direction =
        req.query.direction === 'payable' || req.query.direction === 'receivable'
          ? req.query.direction
          : undefined;
      const allowed = (['receivable', 'payable'] as const).filter(
        (d) =>
          (!direction || d === direction) &&
          canAccessPayments(req, d === 'receivable' ? 'customer' : 'supplier', 'view'),
      );
      const items = allowed.length
        ? await service.listTdsEntries(req.tenant!.organizationId, allowed.length === 1 ? allowed[0] : undefined)
        : [];
      res.json({ success: true, data: { items } });
    } catch (err) {
      next(err);
    }
  });

  router.post(
    '/tds',
    requirePermission('payments_made:create', 'payment_receipts:create'),
    validateBody(createTdsSchema),
    async (req: Request, res: Response, next) => {
      try {
        const side = req.body.direction === 'payable' ? 'supplier' : 'customer';
        if (!canAccessPayments(req, side, 'create')) {
          throw new ForbiddenError('Insufficient permissions to record this TDS');
        }
        const data = await service.createTdsEntry(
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

  router.delete(
    '/tds/:id',
    requirePermission('payments_made:delete', 'payment_receipts:delete'),
    async (req: Request, res: Response, next) => {
      try {
        const { organizationId } = req.tenant!;
        const id = String(req.params.id);
        if (!canAccessPayments(req, await service.getSide(organizationId, 'tds_entries', id), 'delete')) {
          throw new ForbiddenError('Insufficient permissions to remove this entry');
        }
        const data = await service.removeTdsEntry(organizationId, req.auth!.userId, id);
        res.json({ success: true, data });
      } catch (err) {
        next(err);
      }
    },
  );

  router.get(
    '/accounts',
    requirePermission(
      'payment_receipts:create',
      'payments_made:create',
      'expenses:create',
      'invoices:create',
      'pos:create',
      'invoices:delete',
      'purchase_bills:create',
    ),
    async (req: Request, res: Response, next) => {
      try {
        const data = await service.listAccountNames(req.tenant!.organizationId);
        res.json({ success: true, data });
      } catch (err) {
        next(err);
      }
    },
  );

  router.post(
    '/use-advance',
    requirePermission('payment_receipts:create', 'payments_made:create'),
    validateBody(useAdvanceSchema),
    async (req: Request, res: Response, next) => {
      try {
        const { partyType, billId } = req.body as z.infer<typeof useAdvanceSchema>;
        if (!canAccessPayments(req, partyType, 'create')) {
          throw new ForbiddenError('Insufficient permissions to record this payment');
        }
        const data = await service.useAdvanceOnBill(
          req.tenant!.organizationId,
          req.auth!.userId,
          partyType,
          billId,
        );
        res.json({ success: true, data });
      } catch (err) {
        next(err);
      }
    },
  );

  router.get(
    '/:id',
    requirePermission('payment_receipts:view', 'payments_made:view'),
    async (req: Request, res: Response, next) => {
      try {
        const data = await service.getPayment(req.tenant!.organizationId, String(req.params.id));
        if (!canAccessPayments(req, data.partyType as 'customer' | 'supplier', 'view')) {
          throw new ForbiddenError('Insufficient permissions to see this payment');
        }
        res.json({ success: true, data });
      } catch (err) {
        next(err);
      }
    },
  );

  // Changing money that was saved needs the same permission as taking it out.
  router.put(
    '/:id',
    requirePermission('payment_receipts:delete', 'payments_made:delete'),
    validateBody(correctPaymentSchema),
    async (req: Request, res: Response, next) => {
      try {
        const { organizationId } = req.tenant!;
        const id = String(req.params.id);
        if (!canAccessPayments(req, await service.getSide(organizationId, 'payments', id), 'delete')) {
          throw new ForbiddenError('Insufficient permissions to change this payment');
        }
        const data = await service.correctPayment(organizationId, req.auth!.userId, id, req.body);
        res.json({ success: true, data });
      } catch (err) {
        next(err);
      }
    },
  );

  router.post(
    '/:id/undo',
    requirePermission('payment_receipts:delete', 'payments_made:delete'),
    async (req: Request, res: Response, next) => {
      try {
        const { organizationId } = req.tenant!;
        const id = String(req.params.id);
        if (!canAccessPayments(req, await service.getSide(organizationId, 'payments', id), 'delete')) {
          throw new ForbiddenError('Insufficient permissions to undo this payment');
        }
        const data = await service.undoPayment(organizationId, req.auth!.userId, id);
        res.json({ success: true, data });
      } catch (err) {
        next(err);
      }
    },
  );

  return router;
}
