import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import { requirePermission } from '../../middleware/requirePermission.js';
import { PICKER_PERMISSIONS } from '../organizations/constants.js';
import { validateBody } from '../../middleware/validate.js';
import type { DatabaseProvider } from '../../providers/interfaces.js';
import { isoDate, MAX_NUMBER } from '../../utils/inputs.js';
import { paginationQuerySchema } from '../../utils/pagination.js';
import { canViewProductCosts } from '../products/productAccess.js';
import { InventoryService } from './inventory.service.js';

const adjustStockSchema = z.object({
  productId: z.string().uuid(),
  warehouseId: z.string().uuid().optional(),
  variantId: z.string().uuid().nullable().optional(),
  batchId: z.string().uuid().nullable().optional(),
  adjustmentType: z.enum(['positive', 'negative']),
  quantity: z.coerce.number().positive().max(MAX_NUMBER),
  unitCost: z.coerce.number().min(0).max(MAX_NUMBER).optional(),
  batchNumber: z.string().trim().max(100).optional(),
  manufacturingDate: isoDate.optional(),
  expiryDate: isoDate.optional(),
  remarks: z.string().trim().max(500).optional(),
});

const createBatchSchema = z.object({
  productId: z.string().uuid(),
  variantId: z.string().uuid().nullable().optional(),
  warehouseId: z.string().uuid().optional(),
  batchNumber: z.string().trim().max(100).optional(),
  manufacturingDate: isoDate.nullable().optional(),
  expiryDate: isoDate,
  costPrice: z.coerce.number().min(0).max(MAX_NUMBER).optional(),
  quantity: z.coerce.number().positive().max(MAX_NUMBER),
  alreadyInStock: z.boolean().optional(),
});

const updateBatchSchema = createBatchSchema.pick({
  batchNumber: true,
  manufacturingDate: true,
  expiryDate: true,
});

const COST_FIELDS = ['purchasePrice', 'avgCost', 'stockValue', 'unitCostSnapshot', 'costPrice'];

/** What goods cost is only for people who may see purchase prices. */
function withoutCosts<T extends object>(req: Request, row: T): T {
  if (canViewProductCosts(req)) return row;
  return Object.fromEntries(Object.entries(row).filter(([key]) => !COST_FIELDS.includes(key))) as T;
}

function listWithoutCosts<T extends object, L extends { items: T[] }>(req: Request, list: L): L {
  return { ...list, items: list.items.map((row) => withoutCosts(req, row)) };
}

/**
 * Routes for stock in hand, its history, corrections and batches. Costs are left out for people who may not see
 * them.
 */
export function createInventoryRouter(dbProvider: DatabaseProvider): Router {
  const router = Router();
  const service = new InventoryService(dbProvider);

  router.get('/', requirePermission('stock:view'), async (req: Request, res: Response, next) => {
    try {
      const q = paginationQuerySchema
        .extend({
          warehouseId: z.string().uuid().optional(),
          lowStockOnly: z
            .string()
            .optional()
            .transform((v) => v === 'true'),
        })
        .parse(req.query);

      const data = await service.listInventory(req.tenant!.organizationId, q);
      res.json({ success: true, data: listWithoutCosts(req, data) });
    } catch (err) {
      next(err);
    }
  });

  router.get(
    '/movements',
    requirePermission('stock:view'),
    async (req: Request, res: Response, next) => {
      try {
        const q = paginationQuerySchema
          .extend({
            productId: z.string().uuid().optional(),
            warehouseId: z.string().uuid().optional(),
            movementType: z.string().optional(),
            from: isoDate.optional(),
            to: isoDate.optional(),
          })
          .parse(req.query);

        const data = await service.listMovements(req.tenant!.organizationId, q);
        res.json({ success: true, data: listWithoutCosts(req, data) });
      } catch (err) {
        next(err);
      }
    },
  );

  router.post(
    '/adjustments',
    requirePermission('stock_adjustments:create'),
    validateBody(adjustStockSchema),
    async (req: Request, res: Response, next) => {
      try {
        const movement = await service.adjustStock(
          req.tenant!.organizationId,
          req.auth!.userId,
          req.body,
        );
        res.status(201).json({ success: true, data: withoutCosts(req, movement!) });
      } catch (err) {
        next(err);
      }
    },
  );

  router.get(
    '/batches',
    requirePermission('stock:view', ...PICKER_PERMISSIONS.products),
    async (req: Request, res: Response, next) => {
      try {
        const q = paginationQuerySchema
          .extend({
            productId: z.string().uuid().optional(),
            warehouseId: z.string().uuid().optional(),
            nearExpiryDays: z.coerce.number().int().min(0).max(3650).optional(),
            expiredOnly: z
              .string()
              .optional()
              .transform((v) => v === 'true'),
            includeEmpty: z
              .string()
              .optional()
              .transform((v) => v === 'true'),
          })
          .parse(req.query);

        const data = await service.listBatches(req.tenant!.organizationId, q);
        res.json({ success: true, data: listWithoutCosts(req, data) });
      } catch (err) {
        next(err);
      }
    },
  );

  router.get('/undated-stock', requirePermission('stock:view'), async (req, res, next) => {
    try {
      const data = await service.listUndatedStock(req.tenant!.organizationId);
      res.json({ success: true, data });
    } catch (err) {
      next(err);
    }
  });

  router.post(
    '/batches',
    requirePermission('stock_adjustments:create'),
    validateBody(createBatchSchema),
    async (req: Request, res: Response, next) => {
      try {
        const batch = await service.createManualBatch(
          req.tenant!.organizationId,
          req.auth!.userId,
          req.body,
        );
        res.status(201).json({ success: true, data: withoutCosts(req, batch!) });
      } catch (err) {
        next(err);
      }
    },
  );

  router.put(
    '/batches/:id',
    requirePermission('stock_adjustments:edit'),
    validateBody(updateBatchSchema),
    async (req: Request, res: Response, next) => {
      try {
        const batch = await service.updateBatch(
          req.tenant!.organizationId,
          req.auth!.userId,
          String(req.params.id),
          req.body,
        );
        res.json({ success: true, data: withoutCosts(req, batch) });
      } catch (err) {
        next(err);
      }
    },
  );

  return router;
}
