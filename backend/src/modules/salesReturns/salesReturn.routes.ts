import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import { requirePermission } from '../../middleware/requirePermission.js';
import { validateBody } from '../../middleware/validate.js';
import type { DatabaseProvider } from '../../providers/interfaces.js';
import { isoDate } from '../../utils/inputs.js';
import { paginationQuerySchema } from '../../utils/pagination.js';
import { SalesReturnService } from './salesReturn.service.js';

const createReturnSchema = z.object({
  salesInvoiceId: z.string().uuid(),
  warehouseId: z.string().uuid().optional(),
  returnDate: isoDate.optional(),
  reason: z.string().trim().min(2).max(500),
  items: z
    .array(
      z.object({
        salesInvoiceItemId: z.string().uuid(),
        quantity: z.coerce.number().positive(),
        condition: z.enum(['saleable', 'damaged']).default('saleable'),
      }),
    )
    .min(1),
});

const applyCreditNoteSchema = z.object({
  salesInvoiceId: z.string().uuid(),
  amount: z.coerce.number().positive(),
});

/** Routes for goods that customers bring back. */
export function createSalesReturnRouter(dbProvider: DatabaseProvider): Router {
  const router = Router();
  const service = new SalesReturnService(dbProvider);

  router.get('/', requirePermission('credit_notes:view'), async (req: Request, res: Response, next) => {
    try {
      const q = paginationQuerySchema
        .extend({ customerId: z.string().uuid().optional() })
        .parse(req.query);
      const data = await service.listSalesReturns(req.tenant!.organizationId, q);
      res.json({ success: true, data });
    } catch (err) {
      next(err);
    }
  });

  router.post(
    '/',
    requirePermission('credit_notes:create'),
    validateBody(createReturnSchema),
    async (req: Request, res: Response, next) => {
      try {
        const data = await service.createSalesReturn(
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
    requirePermission('credit_notes:view'),
    async (req: Request, res: Response, next) => {
      try {
        const data = await service.getSalesReturnById(
          req.tenant!.organizationId,
          String(req.params.id),
        );
        res.json({ success: true, data });
      } catch (err) {
        next(err);
      }
    },
  );

  return router;
}

export function createCreditNoteRouter(dbProvider: DatabaseProvider): Router {
  const router = Router();
  const service = new SalesReturnService(dbProvider);

  router.get('/', requirePermission('credit_notes:view'), async (req: Request, res: Response, next) => {
    try {
      const q = paginationQuerySchema
        .extend({ status: z.string().optional(), customerId: z.string().uuid().optional() })
        .parse(req.query);
      const data = await service.listCreditNotes(req.tenant!.organizationId, q);
      res.json({ success: true, data });
    } catch (err) {
      next(err);
    }
  });

  router.post(
    '/:id/apply',
    requirePermission('credit_notes:edit'),
    validateBody(applyCreditNoteSchema),
    async (req: Request, res: Response, next) => {
      try {
        const data = await service.applyCreditNote(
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

  return router;
}
