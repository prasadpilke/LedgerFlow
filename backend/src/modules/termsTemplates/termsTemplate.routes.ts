import { and, asc, desc, eq } from 'drizzle-orm';
import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import { termsTemplates } from '../../database/schema.js';
import { requirePermission } from '../../middleware/requirePermission.js';
import { validateBody } from '../../middleware/validate.js';
import type { AppDb, DatabaseProvider } from '../../providers/interfaces.js';
import { NotFoundError } from '../../utils/errors.js';
import type { PermissionCode } from '../organizations/constants.js';

const templateSchema = z.object({
  title: z.string().trim().min(2).max(120),
  body: z.string().trim().min(2).max(4000),
  isDefault: z.boolean().optional().default(false),
});

const READ: PermissionCode[] = [
  'settings:view',
  'invoices:create',
  'invoices:edit',
  'pos:create',
  'proforma:create',
  'quotations:create',
  'sales_orders:create',
  'delivery_challans:create',
];
/** Somebody who makes bills may save new terms, but the ones of the owner stay as they are. */
const ADD: PermissionCode[] = ['settings:edit', 'invoices:create'];

/** Routes of the saved terms that are printed on bills. Small enough to need no service. */
export function createTermsTemplateRouter(dbProvider: DatabaseProvider): Router {
  const router = Router();

  const clearDefault = (tx: AppDb, organizationId: string) =>
    tx
      .update(termsTemplates)
      .set({ isDefault: false })
      .where(eq(termsTemplates.organizationId, organizationId));

  router.get('/', requirePermission(...READ), async (req: Request, res: Response, next) => {
    try {
      const organizationId = req.tenant!.organizationId;
      const items = await dbProvider.withTenant(organizationId, (tx) =>
        tx
          .select()
          .from(termsTemplates)
          .where(eq(termsTemplates.organizationId, organizationId))
          .orderBy(desc(termsTemplates.isDefault), asc(termsTemplates.title)),
      );
      res.json({ success: true, data: { items } });
    } catch (err) {
      next(err);
    }
  });

  router.post(
    '/',
    requirePermission(...ADD),
    validateBody(templateSchema),
    async (req: Request, res: Response, next) => {
      try {
        const organizationId = req.tenant!.organizationId;
        const data = await dbProvider.withTenant(organizationId, async (tx) => {
          const { isOwner, permissions } = req.tenant!;
          const isDefault =
            req.body.isDefault && (isOwner || permissions.has('settings:edit'));
          if (isDefault) await clearDefault(tx, organizationId);
          const [created] = await tx
            .insert(termsTemplates)
            .values({ organizationId, ...req.body, isDefault })
            .returning();
          return created;
        });
        res.status(201).json({ success: true, data });
      } catch (err) {
        next(err);
      }
    },
  );

  router.put(
    '/:id',
    requirePermission('settings:edit'),
    validateBody(templateSchema),
    async (req: Request, res: Response, next) => {
      try {
        const organizationId = req.tenant!.organizationId;
        const data = await dbProvider.withTenant(organizationId, async (tx) => {
          if (req.body.isDefault) await clearDefault(tx, organizationId);
          const [updated] = await tx
            .update(termsTemplates)
            .set({ ...req.body, updatedAt: new Date() })
            .where(
              and(
                eq(termsTemplates.id, String(req.params.id)),
                eq(termsTemplates.organizationId, organizationId),
              ),
            )
            .returning();
          if (!updated) throw new NotFoundError('Terms template not found');
          return updated;
        });
        res.json({ success: true, data });
      } catch (err) {
        next(err);
      }
    },
  );

  router.delete('/:id', requirePermission('settings:edit'), async (req: Request, res: Response, next) => {
    try {
      const organizationId = req.tenant!.organizationId;
      await dbProvider.withTenant(organizationId, async (tx) => {
        const [deleted] = await tx
          .delete(termsTemplates)
          .where(
            and(
              eq(termsTemplates.id, String(req.params.id)),
              eq(termsTemplates.organizationId, organizationId),
            ),
          )
          .returning({ id: termsTemplates.id });
        if (!deleted) throw new NotFoundError('Terms template not found');
      });
      res.json({ success: true, data: { deleted: true } });
    } catch (err) {
      next(err);
    }
  });

  return router;
}
