import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import { requirePermission } from '../../middleware/requirePermission.js';
import { PICKER_PERMISSIONS } from '../organizations/constants.js';
import { validateBody } from '../../middleware/validate.js';
import type { DatabaseProvider } from '../../providers/interfaces.js';
import { MAX_NUMBER } from '../../utils/inputs.js';
import { paginationQuerySchema } from '../../utils/pagination.js';
import { SupplierService } from './supplier.service.js';

const supplierSchema = z.object({
  name: z.string().trim().min(1).max(200),
  contactPerson: z.string().trim().max(200).nullable().optional(),
  phone: z.string().trim().max(30).nullable().optional(),
  email: z.string().trim().email().nullable().optional().or(z.literal('')),
  address: z.string().trim().max(1000).nullable().optional(),
  gstin: z.string().trim().toUpperCase().max(20).nullable().optional(),
  state: z.string().trim().max(100).nullable().optional(),
  pinCode: z.string().trim().max(20).nullable().optional(),
  openingBalance: z.coerce.number().min(0).max(MAX_NUMBER).optional().default(0),
  creditLimit: z.coerce.number().min(0).max(MAX_NUMBER).optional().default(0),
  paymentTerms: z.string().trim().max(100).nullable().optional(),
  notes: z.string().trim().max(2000).nullable().optional(),
});

/** Routes of suppliers and of what is still to be paid to them. */
export function createSupplierRouter(dbProvider: DatabaseProvider): Router {
  const router = Router();
  const service = new SupplierService(dbProvider);

  router.get(
    '/',
    requirePermission(...PICKER_PERMISSIONS.vendors),
    async (req: Request, res: Response, next) => {
      try {
        const q = paginationQuerySchema
          .extend({ status: z.enum(['active', 'archived', 'all']).optional() })
          .parse(req.query);
        const data = await service.listSuppliers(req.tenant!.organizationId, q);
        res.json({ success: true, data });
      } catch (err) {
        next(err);
      }
    },
  );

  router.post(
    '/',
    requirePermission('vendors:create'),
    validateBody(supplierSchema),
    async (req: Request, res: Response, next) => {
      try {
        const created = await service.createSupplier(
          req.tenant!.organizationId,
          req.auth!.userId,
          req.body,
        );
        res.status(201).json({ success: true, data: created });
      } catch (err) {
        next(err);
      }
    },
  );

  router.get(
    '/ageing',
    requirePermission('vendors:view', 'reports:view'),
    async (req: Request, res: Response, next) => {
      try {
        const data = await service.getPayablesAgeing(req.tenant!.organizationId);
        res.json({ success: true, data });
      } catch (err) {
        next(err);
      }
    },
  );

  router.get(
    '/:id',
    requirePermission('vendors:view'),
    async (req: Request, res: Response, next) => {
      try {
        const data = await service.getSupplierDetails(
          req.tenant!.organizationId,
          String(req.params.id),
          req.tenant!.isOwner ||
            req.tenant!.permissions.has('payments_made:view'),
        );
        res.json({ success: true, data });
      } catch (err) {
        next(err);
      }
    },
  );

  router.put(
    '/:id',
    requirePermission('vendors:edit'),
    validateBody(supplierSchema.partial()),
    async (req: Request, res: Response, next) => {
      try {
        const updated = await service.updateSupplier(
          req.tenant!.organizationId,
          req.auth!.userId,
          String(req.params.id),
          req.body,
        );
        res.json({ success: true, data: updated });
      } catch (err) {
        next(err);
      }
    },
  );

  router.post(
    '/:id/restore',
    requirePermission('vendors:edit'),
    async (req: Request, res: Response, next) => {
      try {
        const data = await service.restoreSupplier(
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

  router.delete(
    '/:id',
    requirePermission('vendors:delete'),
    async (req: Request, res: Response, next) => {
      try {
        const archived = await service.archiveSupplier(
          req.tenant!.organizationId,
          req.auth!.userId,
          String(req.params.id),
        );
        res.json({ success: true, data: archived });
      } catch (err) {
        next(err);
      }
    },
  );

  return router;
}
