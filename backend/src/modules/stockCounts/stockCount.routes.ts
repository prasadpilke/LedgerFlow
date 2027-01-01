import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import { requirePermission } from '../../middleware/requirePermission.js';
import { validateBody } from '../../middleware/validate.js';
import type { DatabaseProvider } from '../../providers/interfaces.js';
import { isoDate, MAX_NUMBER } from '../../utils/inputs.js';
import { paginationQuerySchema } from '../../utils/pagination.js';
import { StockCountService } from './stockCount.service.js';

const createSessionSchema = z.object({
  warehouseId: z.string().uuid(),
  countDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  notes: z.string().trim().max(1000).optional(),
  productIds: z.array(z.string().uuid()).optional(),
});

const updateItemsSchema = z.object({
  entries: z
    .array(
      z.object({
        itemId: z.string().uuid(),
        countedQuantity: z.number().min(0).max(MAX_NUMBER).nullable(),
        remarks: z.string().trim().max(500).nullable().optional(),
      }),
    )
    .min(1),
});

const foundGoodsSchema = z.object({
  productId: z.string().uuid(),
  variantId: z.string().uuid().nullable().optional(),
  expiryDate: isoDate,
  manufacturingDate: isoDate.optional(),
  batchNumber: z.string().trim().max(100).optional(),
  countedQuantity: z.coerce.number().positive().max(MAX_NUMBER),
});

const rejectSchema = z.object({
  notes: z.string().trim().max(500).optional(),
});

/** Routes for counting the shelves. */
export function createStockCountRouter(dbProvider: DatabaseProvider): Router {
  const router = Router();
  const service = new StockCountService(dbProvider);

  router.get('/', requirePermission('stock_adjustments:view'), async (req: Request, res: Response, next) => {
    try {
      const q = paginationQuerySchema.extend({ status: z.string().optional() }).parse(req.query);
      const data = await service.listCounts(req.tenant!.organizationId, q);
      res.json({ success: true, data });
    } catch (err) {
      next(err);
    }
  });

  router.post(
    '/',
    requirePermission('stock_adjustments:create'),
    validateBody(createSessionSchema),
    async (req: Request, res: Response, next) => {
      try {
        const data = await service.createCountSession(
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
    requirePermission('stock_adjustments:view'),
    async (req: Request, res: Response, next) => {
      try {
        const data = await service.getCountById(
          req.tenant!.organizationId,
          String(req.params.id),
        );
        res.json({ success: true, data });
      } catch (err) {
        next(err);
      }
    },
  );

  router.put(
    '/:id/items',
    requirePermission('stock_adjustments:edit'),
    validateBody(updateItemsSchema),
    async (req: Request, res: Response, next) => {
      try {
        const data = await service.updateCountItems(
          req.tenant!.organizationId,
          req.auth!.userId,
          String(req.params.id),
          req.body.entries,
        );
        res.json({ success: true, data });
      } catch (err) {
        next(err);
      }
    },
  );

  router.post(
    '/:id/items',
    requirePermission('stock_adjustments:edit'),
    validateBody(foundGoodsSchema),
    async (req: Request, res: Response, next) => {
      try {
        const data = await service.addFoundGoods(
          req.tenant!.organizationId,
          req.auth!.userId,
          String(req.params.id),
          req.body,
        );
        res.status(201).json({ success: true, data });
      } catch (err) {
        next(err);
      }
    },
  );

  router.post(
    '/:id/cancel',
    requirePermission('stock_adjustments:edit'),
    async (req: Request, res: Response, next) => {
      try {
        const data = await service.cancelCount(
          req.tenant!.organizationId,
          req.auth!.userId,
          String(req.params.id),
        );
        res.json({ success: true, data });
      } catch (err) {
        next(err);
      }
    },
  );

  router.post(
    '/:id/submit',
    requirePermission('stock_adjustments:edit'),
    async (req: Request, res: Response, next) => {
      try {
        const data = await service.submitCount(
          req.tenant!.organizationId,
          req.auth!.userId,
          String(req.params.id),
        );
        res.json({ success: true, data });
      } catch (err) {
        next(err);
      }
    },
  );

  router.post(
    '/:id/approve',
    requirePermission('approvals:edit'),
    async (req: Request, res: Response, next) => {
      try {
        const data = await service.approveAndApplyCount(
          req.tenant!.organizationId,
          req.auth!.userId,
          String(req.params.id),
        );
        res.json({ success: true, data });
      } catch (err) {
        next(err);
      }
    },
  );

  router.post(
    '/:id/reject',
    requirePermission('approvals:edit'),
    validateBody(rejectSchema),
    async (req: Request, res: Response, next) => {
      try {
        const data = await service.rejectCount(
          req.tenant!.organizationId,
          req.auth!.userId,
          String(req.params.id),
          req.body.notes,
        );
        res.json({ success: true, data });
      } catch (err) {
        next(err);
      }
    },
  );

  return router;
}
