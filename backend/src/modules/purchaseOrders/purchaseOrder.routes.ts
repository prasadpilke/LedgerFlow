import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import { requirePermission } from '../../middleware/requirePermission.js';
import { validateBody } from '../../middleware/validate.js';
import type { DatabaseProvider } from '../../providers/interfaces.js';
import { GST_TYPES } from '../../utils/gstOptions.js';
import { isoDate, MAX_NUMBER } from '../../utils/inputs.js';
import { paginationQuerySchema } from '../../utils/pagination.js';
import { PurchaseOrderService } from './purchaseOrder.service.js';

const createPoSchema = z.object({
  supplierId: z.string().uuid(),
  warehouseId: z.string().uuid().optional(),
  orderDate: isoDate.optional(),
  expectedDate: isoDate.optional(),
  discountAmount: z.coerce.number().min(0).optional().default(0),
  notes: z.string().trim().max(2000).optional(),
  submitForApproval: z.boolean().optional().default(false),
  items: z
    .array(
      z.object({
        productId: z.string().uuid(),
        variantId: z.string().uuid().nullable().optional(),
        quantity: z.coerce.number().positive().max(MAX_NUMBER),
        unitCost: z.coerce.number().min(0).max(MAX_NUMBER),
        discountAmount: z.coerce.number().min(0).optional().default(0),
        gstType: z.enum(GST_TYPES).nullable().optional(),
        taxRate: z.coerce.number().min(0).max(100).optional(),
      }),
    )
    .min(1),
});

const statusSchema = z.object({
  status: z.enum(['approved', 'ordered', 'cancelled']),
});

/** Routes of purchase orders. */
export function createPurchaseOrderRouter(dbProvider: DatabaseProvider): Router {
  const router = Router();
  const service = new PurchaseOrderService(dbProvider);

  router.get('/', requirePermission('purchase_orders:view'), async (req: Request, res: Response, next) => {
    try {
      const q = paginationQuerySchema.extend({ status: z.string().optional() }).parse(req.query);
      const data = await service.listPurchaseOrders(req.tenant!.organizationId, q);
      res.json({ success: true, data });
    } catch (err) {
      next(err);
    }
  });

  router.post(
    '/',
    requirePermission('purchase_orders:create'),
    validateBody(createPoSchema),
    async (req: Request, res: Response, next) => {
      try {
        const data = await service.createPurchaseOrder(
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
    requirePermission('purchase_orders:view'),
    async (req: Request, res: Response, next) => {
      try {
        const data = await service.getPurchaseOrderById(
          req.tenant!.organizationId,
          String(req.params.id),
        );
        res.json({ success: true, data });
      } catch (err) {
        next(err);
      }
    },
  );

  router.post(
    '/:id/status',
    requirePermission('purchase_orders:edit'),
    validateBody(statusSchema),
    async (req: Request, res: Response, next) => {
      try {
        const data = await service.updateStatus(
          req.tenant!.organizationId,
          req.auth!.userId,
          String(req.params.id),
          req.body.status,
        );
        res.json({ success: true, data });
      } catch (err) {
        next(err);
      }
    },
  );

  return router;
}
