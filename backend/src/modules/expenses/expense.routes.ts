import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import { requirePermission } from '../../middleware/requirePermission.js';
import { validateBody } from '../../middleware/validate.js';
import type { DatabaseProvider } from '../../providers/interfaces.js';
import { isoDate, MAX_NUMBER } from '../../utils/inputs.js';
import { paginationQuerySchema } from '../../utils/pagination.js';
import { ExpenseService } from './expense.service.js';

const createCategorySchema = z.object({
  name: z.string().trim().min(1).max(120),
});

const updateCategorySchema = z.object({
  name: z.string().trim().min(1).max(120).optional(),
  isActive: z.boolean().optional(),
});

const method = z.enum(['cash', 'upi', 'card', 'bank_transfer', 'cheque']);

const expenseSchema = z.object({
  categoryId: z.string().uuid(),
  expenseDate: isoDate.optional(),
  vendorName: z.string().trim().max(200).optional(),
  vendorGstin: z.string().trim().max(20).optional(),
  title: z.string().trim().min(1).max(250),
  amount: z.coerce.number().positive().max(MAX_NUMBER),
  gstAmount: z.coerce.number().min(0).max(MAX_NUMBER).optional(),
  paymentMethod: method.optional().default('bank_transfer'),
  bankAccountId: z.string().uuid().nullish(),
  referenceNumber: z.string().trim().max(120).optional(),
});

const createExpenseSchema = expenseSchema.extend({
  status: z.enum(['draft', 'approved', 'paid']).optional(),
  submitForApproval: z.boolean().optional().default(false),
});

const payExpenseSchema = z.object({
  paymentDate: isoDate.optional(),
  paymentMethod: method.optional(),
  bankAccountId: z.string().uuid().nullish(),
  referenceNumber: z.string().trim().max(120).optional(),
});

const filterSchema = z.object({
  search: z.string().trim().optional(),
  status: z.string().optional(),
  categoryId: z.string().uuid().optional(),
  fromDate: isoDate.optional(),
  toDate: isoDate.optional(),
});

/** Routes of expenses and their categories. */
export function createExpenseRouter(dbProvider: DatabaseProvider): Router {
  const router = Router();
  const service = new ExpenseService(dbProvider);

  router.get('/categories', requirePermission('expenses:view'), async (req: Request, res: Response, next) => {
    try {
      const data = await service.listCategories(req.tenant!.organizationId);
      res.json({ success: true, data });
    } catch (err) {
      next(err);
    }
  });

  router.post(
    '/categories',
    requirePermission('expenses:create'),
    validateBody(createCategorySchema),
    async (req: Request, res: Response, next) => {
      try {
        const data = await service.createCategory(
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

  router.put(
    '/categories/:id',
    requirePermission('expenses:edit'),
    validateBody(updateCategorySchema),
    async (req: Request, res: Response, next) => {
      try {
        const data = await service.updateCategory(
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

  router.get('/summary', requirePermission('expenses:view'), async (req: Request, res: Response, next) => {
    try {
      const q = filterSchema.parse(req.query);
      const data = await service.getExpenseSummary(req.tenant!.organizationId, q);
      res.json({ success: true, data });
    } catch (err) {
      next(err);
    }
  });

  router.get('/', requirePermission('expenses:view'), async (req: Request, res: Response, next) => {
    try {
      const q = paginationQuerySchema.merge(filterSchema).parse(req.query);
      const data = await service.listExpenses(req.tenant!.organizationId, q);
      res.json({ success: true, data });
    } catch (err) {
      next(err);
    }
  });

  router.post(
    '/',
    requirePermission('expenses:create'),
    validateBody(createExpenseSchema),
    async (req: Request, res: Response, next) => {
      try {
        const data = await service.createExpense(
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

  router.put(
    '/:id',
    requirePermission('expenses:edit'),
    validateBody(expenseSchema),
    async (req: Request, res: Response, next) => {
      try {
        const data = await service.updateExpense(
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
    '/:id/approve',
    requirePermission('approvals:edit'),
    async (req: Request, res: Response, next) => {
      try {
        const data = await service.approveExpense(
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
    '/:id/pay',
    requirePermission('expenses:edit'),
    validateBody(payExpenseSchema),
    async (req: Request, res: Response, next) => {
      try {
        const data = await service.payExpense(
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
    '/:id/cancel',
    requirePermission('expenses:delete'),
    async (req: Request, res: Response, next) => {
      try {
        const data = await service.cancelExpense(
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

  return router;
}
