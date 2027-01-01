import { Router, type Request, type Response } from 'express';
import multer from 'multer';
import { z } from 'zod';
import { requirePermission } from '../../middleware/requirePermission.js';
import type { DatabaseProvider } from '../../providers/interfaces.js';
import { BadRequestError, ForbiddenError } from '../../utils/errors.js';
import type { PermissionCode } from '../organizations/constants.js';
import {
  BusinessImageService,
  IMAGE_KINDS,
  MAX_BUSINESS_IMAGE_BYTES,
  type ImageKind,
} from './businessImage.service.js';

const DOCUMENT_EDITORS: PermissionCode[] = [
  'invoices:create',
  'invoices:edit',
  'quotations:create',
  'quotations:edit',
];
const SIGNATURE_UPLOADERS: PermissionCode[] = ['settings:edit', ...DOCUMENT_EDITORS];

const UPLOADERS: Record<ImageKind, PermissionCode[]> = {
  signature: SIGNATURE_UPLOADERS,
  stamp: SIGNATURE_UPLOADERS,
  company_logo: ['customers:create', 'customers:edit'],
  business_logo: ['settings:edit'],
};

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_BUSINESS_IMAGE_BYTES },
});

const uploadFieldsSchema = z.object({
  kind: z.enum(IMAGE_KINDS),
  name: z.string().trim().max(120).optional(),
});

/** Routes for the pictures of a business, such as its signature, stamp and buyer logos. */
export function createBusinessImageRouter(dbProvider: DatabaseProvider): Router {
  const router = Router();
  const service = new BusinessImageService(dbProvider);

  const can = (req: Request, codes: PermissionCode[]) =>
    req.tenant!.isOwner || codes.some((code) => req.tenant!.permissions.has(code));

  router.get(
    '/',
    requirePermission(
      'settings:view',
      ...DOCUMENT_EDITORS,
      'pos:create',
      'proforma:create',
      'delivery_challans:create',
      'sales_orders:create',
    ),
    async (req: Request, res: Response, next) => {
      try {
        res.json({ success: true, data: await service.list(req.tenant!.organizationId) });
      } catch (err) {
        next(err);
      }
    },
  );

  router.post(
    '/',
    requirePermission(...SIGNATURE_UPLOADERS, ...UPLOADERS.company_logo),
    upload.single('image'),
    async (req: Request, res: Response, next) => {
      try {
        const { kind, name } = uploadFieldsSchema.parse(req.body);
        if (!can(req, UPLOADERS[kind])) throw new ForbiddenError();
        if (!req.file) throw new BadRequestError('Choose an image to upload');
        const data = await service.upload(req.tenant!.organizationId, req.auth!.userId, {
          kind,
          name,
          buffer: req.file.buffer,
          canSetDefault: can(req, ['settings:edit']),
        });
        res.status(201).json({ success: true, data });
      } catch (err) {
        next(err);
      }
    },
  );

  router.put(
    '/:id/default',
    requirePermission('settings:edit'),
    async (req: Request, res: Response, next) => {
      try {
        const id = z.string().uuid().parse(req.params.id);
        res.json({ success: true, data: await service.setDefault(req.tenant!.organizationId, id) });
      } catch (err) {
        next(err);
      }
    },
  );

  router.delete(
    '/:id',
    requirePermission('settings:edit'),
    async (req: Request, res: Response, next) => {
      try {
        const id = z.string().uuid().parse(req.params.id);
        const data = await service.remove(req.tenant!.organizationId, req.auth!.userId, id);
        res.json({ success: true, data });
      } catch (err) {
        next(err);
      }
    },
  );

  return router;
}
