import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import { requirePermission } from '../../middleware/requirePermission.js';
import { validateBody } from '../../middleware/validate.js';
import type { DatabaseProvider } from '../../providers/interfaces.js';
import { paginationQuerySchema } from '../../utils/pagination.js';
import { ApprovalService } from './approval.service.js';

const reviewSchema = z.object({
  reviewNotes: z.string().trim().max(500).optional(),
});

/** Routes for what waits for a yes: list it, approve it, reject it. */
export function createApprovalRouter(dbProvider: DatabaseProvider): Router {
  const router = Router();
  const service = new ApprovalService(dbProvider);

  router.get('/', requirePermission('approvals:view'), async (req: Request, res: Response, next) => {
    try {
      const q = paginationQuerySchema
        .extend({
          status: z.string().optional(),
          requestType: z.string().optional(),
        })
        .parse(req.query);
      const data = await service.listApprovals(req.tenant!.organizationId, q);
      res.json({ success: true, data });
    } catch (err) {
      next(err);
    }
  });

  router.post(
    '/:id/approve',
    requirePermission('approvals:edit'),
    validateBody(reviewSchema),
    async (req: Request, res: Response, next) => {
      try {
        const data = await service.approveRequest(
          req.tenant!.organizationId,
          req.auth!.userId,
          String(req.params.id),
          req.body.reviewNotes,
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
    validateBody(reviewSchema),
    async (req: Request, res: Response, next) => {
      try {
        const data = await service.rejectRequest(
          req.tenant!.organizationId,
          req.auth!.userId,
          String(req.params.id),
          req.body.reviewNotes,
        );
        res.json({ success: true, data });
      } catch (err) {
        next(err);
      }
    },
  );

  return router;
}
