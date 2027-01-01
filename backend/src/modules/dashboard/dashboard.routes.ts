import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import { requirePermission } from '../../middleware/requirePermission.js';
import type { DatabaseProvider } from '../../providers/interfaces.js';
import { DashboardService, type DashboardScope } from './dashboard.service.js';

const dateRangeSchema = z.object({
  preset: z
    .enum([
      'today',
      'yesterday',
      'last_7_days',
      'last_30_days',
      'this_month',
      'prev_month',
      'current_fy',
      'custom',
    ])
    .optional(),
  fromDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  toDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
});

function buildDashboardScope(req: Request): DashboardScope {
  const tenant = req.tenant!;
  const isOwner = tenant.isOwner;
  const p = tenant.permissions;
  return {
    canViewFinancials: isOwner || p.has('reports:view'),
    canViewSales: isOwner || p.has('invoices:view') || p.has('reports:view'),
    canViewPurchases: isOwner || p.has('purchase_bills:view') || p.has('reports:view'),
    canViewExpenses: isOwner || p.has('expenses:view') || p.has('reports:view'),
    canViewApprovals: isOwner || p.has('approvals:view'),
    canViewCustomers: isOwner || p.has('customers:view'),
    canViewSuppliers: isOwner || p.has('vendors:view'),
  };
}

/** Routes of the Today page and of the search box. */
export function createDashboardRouter(dbProvider: DatabaseProvider): Router {
  const router = Router();
  const service = new DashboardService(dbProvider);

  router.get(
    '/summary',
    requirePermission('dashboard:view'),
    async (req: Request, res: Response, next) => {
      try {
        const range = dateRangeSchema.parse(req.query);
        const scope = buildDashboardScope(req);
        const data = await service.getSummary(req.tenant!.organizationId, range, scope);
        res.json({ success: true, data });
      } catch (err) {
        next(err);
      }
    },
  );

  router.get(
    '/recent-activity',
    requirePermission('dashboard:view'),
    async (req: Request, res: Response, next) => {
      try {
        const range = dateRangeSchema.parse(req.query);
        const scope = buildDashboardScope(req);
        const data = await service.getRecentActivity(req.tenant!.organizationId, range, scope);
        res.json({ success: true, data });
      } catch (err) {
        next(err);
      }
    },
  );

  router.get(
    '/sales-chart',
    requirePermission('dashboard:view'),
    async (req: Request, res: Response, next) => {
      try {
        const range = dateRangeSchema.parse(req.query);
        const scope = buildDashboardScope(req);
        const data = await service.getCharts(req.tenant!.organizationId, range, scope);
        res.json({ success: true, data });
      } catch (err) {
        next(err);
      }
    },
  );

  router.get(
    '/search',
    async (req: Request, res: Response, next) => {
      try {
        const q = typeof req.query.q === 'string' ? req.query.q : '';
        const { organizationId, isOwner, permissions } = req.tenant!;
        const data = await service.globalSearch(
          organizationId,
          q,
          (...codes) => isOwner || codes.some((code) => permissions.has(code)),
        );
        res.json({ success: true, data });
      } catch (err) {
        next(err);
      }
    },
  );

  return router;
}
