import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import { validateBody } from '../../middleware/validate.js';
import type { DatabaseProvider } from '../../providers/interfaces.js';
import { paginationQuerySchema } from '../../utils/pagination.js';
import { AdminService, type AdminOwnerStatusFilter } from './admin.service.js';

const updateStatusSchema = z.object({
  action: z.enum(['activate', 'suspend', 'verify_email']),
});

/** Routes of the Super Admin: owners, their status, enquiries, activity and the profit share. */
export function createAdminRouter(dbProvider: DatabaseProvider): Router {
  const router = Router();
  const service = new AdminService(dbProvider);

  router.get('/overview', async (_req: Request, res: Response, next) => {
    try {
      const data = await service.getOverview();
      res.json({ success: true, data });
    } catch (err) {
      next(err);
    }
  });

  router.get('/owners', async (req: Request, res: Response, next) => {
    try {
      const q = paginationQuerySchema
        .extend({
          status: z
            .enum(['all', 'active', 'suspended', 'pending_verification'])
            .optional()
            .default('all'),
          joinedInDays: z.coerce.number().int().min(1).max(3650).optional(),
        })
        .parse(req.query);
      const data = await service.listOwners({
        page: q.page,
        limit: q.limit,
        search: q.search,
        status: q.status as AdminOwnerStatusFilter,
        joinedInDays: q.joinedInDays,
      });
      res.json({ success: true, data });
    } catch (err) {
      next(err);
    }
  });

  router.get('/owners/:organizationId', async (req: Request, res: Response, next) => {
    try {
      const data = await service.getOwnerDetail(String(req.params.organizationId));
      res.json({ success: true, data });
    } catch (err) {
      next(err);
    }
  });

  router.patch(
    '/owners/:organizationId/status',
    validateBody(updateStatusSchema),
    async (req: Request, res: Response, next) => {
      try {
        const data = await service.updateOwnerStatus(
          String(req.params.organizationId),
          req.auth!.userId,
          req.body.action,
        );
        res.json({ success: true, data });
      } catch (err) {
        next(err);
      }
    },
  );

  router.get('/partner-inquiries', async (req: Request, res: Response, next) => {
    try {
      const data = await service.listPartnerInquiries(paginationQuerySchema.parse(req.query));
      res.json({ success: true, data });
    } catch (err) {
      next(err);
    }
  });

  router.get('/activity', async (_req: Request, res: Response, next) => {
    try {
      const data = await service.getPlatformActivity();
      res.json({ success: true, data });
    } catch (err) {
      next(err);
    }
  });

  router.get('/analytics/profit-share', async (req: Request, res: Response, next) => {
    try {
      const q = z
        .object({
          range: z.enum(['30d', '90d', 'fy', 'all']).optional().default('fy'),
        })
        .parse(req.query);
      const data = await service.getProfitShareAnalytics(q.range);
      res.json({ success: true, data });
    } catch (err) {
      next(err);
    }
  });

  return router;
}
