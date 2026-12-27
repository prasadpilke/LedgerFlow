import { Router, type Request, type Response } from 'express';
import multer from 'multer';
import { z } from 'zod';
import { requirePermission } from '../../middleware/requirePermission.js';
import { PICKER_PERMISSIONS } from '../organizations/constants.js';
import { validateBody } from '../../middleware/validate.js';
import type { DatabaseProvider, FileStorageProvider } from '../../providers/interfaces.js';
import { GST_TYPES, isStandardGstRate } from '../../utils/gstOptions.js';
import { validateAndSanitizeImage } from '../../utils/imageValidation.js';
import { ForbiddenError } from '../../utils/errors.js';
import { paginationQuerySchema } from '../../utils/pagination.js';
import { ProductService } from './product.service.js';

const nullableOptionalPrice = z.preprocess(
  (val) => {
    if (val === undefined) return undefined;
    if (val === null || (typeof val === 'string' && val.trim() === '')) return null;
    return val;
  },
  z.coerce.number().min(0).nullable().optional(),
);

const requiredSellingPrice = z.coerce
  .number({ invalid_type_error: 'Selling price is required' })
  .positive('Selling price must be more than 0');

const nullableOptionalUuid = z.preprocess(
  (val) => {
    if (val === undefined) return undefined;
    if (val === null || (typeof val === 'string' && val.trim() === '')) return null;
    return val;
  },
  z.string().uuid().nullable().optional(),
);

const createProductSchema = z.object({
  name: z.string().trim().min(1).max(250),
  sku: z.string().trim().min(1).max(100),
  barcode: z.string().trim().max(120).nullable().optional(),
  hsnSac: z.string().trim().max(30).nullable().optional(),
  description: z.string().trim().max(2000).nullable().optional(),
  categoryId: nullableOptionalUuid,
  preferredSupplierId: nullableOptionalUuid,
  unitId: z.string().uuid(),
  purchasePrice: nullableOptionalPrice,
  sellingPrice: requiredSellingPrice,
  gstType: z.enum(GST_TYPES).nullable().optional(),
  taxRate: z.coerce
    .number()
    .refine(isStandardGstRate, 'Choose a GST rate from the list')
    .default(0),
  isTaxExempt: z.boolean().optional().default(false),
  openingStock: z.coerce.number().min(0).optional().default(0),
  minStockLevel: z.coerce.number().min(0).optional().default(0),
  hasVariants: z.boolean().optional().default(false),
  trackBatches: z.boolean().optional().default(false),
  warehouseId: z.string().uuid().optional(),
});

const updateProductSchema = createProductSchema
  .omit({ openingStock: true, warehouseId: true })
  .partial();

const createVariantSchema = z.object({
  variantName: z.string().trim().min(1).max(150),
  sku: z.string().trim().min(1).max(100),
  barcode: z.string().trim().max(120).nullable().optional(),
  attributes: z.record(z.string()).optional().default({}),
  purchasePrice: z.coerce.number().min(0).nullable().optional(),
  sellingPrice: nullableOptionalPrice,
  openingStock: z.coerce.number().min(0).optional().default(0),
  warehouseId: z.string().uuid().optional(),
});

const updateVariantSchema = createVariantSchema
  .omit({ openingStock: true, warehouseId: true })
  .partial()
  .extend({ isActive: z.boolean().optional() });

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024 },
});

function canViewProductCosts(req: Request): boolean {
  const tenant = req.tenant;
  if (!tenant) return false;
  return (
    tenant.isOwner ||
    tenant.permissions.has('purchase_bills:view') ||
    tenant.permissions.has('purchase_orders:view') ||
    tenant.permissions.has('reports:view')
  );
}

function assertOpeningStockAllowed(req: Request): void {
  const { isOwner, permissions } = req.tenant!;
  if (req.body.openingStock > 0 && !isOwner && !permissions.has('opening_stock:create')) {
    throw new ForbiddenError('You do not have permission to enter opening stock');
  }
}

function redactProductCost<T extends Record<string, any>>(product: T, allowed: boolean): T {
  if (allowed || !product) return product;
  const copy: Record<string, any> = { ...product };
  if ('purchasePrice' in copy) copy.purchasePrice = null;
  if ('purchase_price' in copy) copy.purchase_price = null;
  if (Array.isArray(copy.variants)) {
    copy.variants = copy.variants.map((v: Record<string, any>) => ({
      ...v,
      ...('purchasePrice' in v ? { purchasePrice: null } : {}),
    }));
  }
  if (Array.isArray(copy.warehouseStock)) {
    copy.warehouseStock = copy.warehouseStock.map((w: Record<string, any>) => ({
      ...w,
      ...('avgCost' in w ? { avgCost: null } : {}),
    }));
  }
  return copy as T;
}

export function createProductRouter(
  dbProvider: DatabaseProvider,
  storageProvider: FileStorageProvider,
): Router {
  const router = Router();
  const service = new ProductService(dbProvider);

  router.get('/', requirePermission(...PICKER_PERMISSIONS.products), async (req: Request, res: Response, next) => {
    try {
      const q = paginationQuerySchema
        .extend({
          categoryId: z.string().uuid().optional(),
          warehouseId: z.string().uuid().optional(),
          status: z.enum(['active', 'archived', 'all']).optional(),
          lowStockOnly: z
            .string()
            .optional()
            .transform((v) => v === 'true'),
        })
        .parse(req.query);

      const data = await service.listProducts(req.tenant!.organizationId, q);
      const allowCost = canViewProductCosts(req);
      res.json({
        success: true,
        data: allowCost
          ? data
          : { ...data, items: data.items.map((item) => redactProductCost(item, false)) },
      });
    } catch (err) {
      next(err);
    }
  });

  router.get(
    '/lookup',
    requirePermission(...PICKER_PERMISSIONS.products),
    async (req: Request, res: Response, next) => {
      try {
        const code = String(req.query.code || '');
        const warehouseId = z.string().uuid().optional().parse(req.query.warehouseId);
        const match = await service.lookupByCode(req.tenant!.organizationId, code, warehouseId);
        res.json({
          success: true,
          data: match ? redactProductCost(match, canViewProductCosts(req)) : null,
        });
      } catch (err) {
        next(err);
      }
    },
  );

  router.post(
    '/',
    requirePermission('products:create'),
    validateBody(createProductSchema),
    async (req: Request, res: Response, next) => {
      try {
        assertOpeningStockAllowed(req);
        const product = await service.createProduct(
          req.tenant!.organizationId,
          req.auth!.userId,
          req.body,
        );
        res.status(201).json({ success: true, data: product });
      } catch (err) {
        next(err);
      }
    },
  );

  router.get(
    '/:id',
    requirePermission('products:view'),
    async (req: Request, res: Response, next) => {
      try {
        const product = await service.getProductById(
          req.tenant!.organizationId,
          String(req.params.id),
        );
        res.json({ success: true, data: redactProductCost(product, canViewProductCosts(req)) });
      } catch (err) {
        next(err);
      }
    },
  );

  router.put(
    '/:id',
    requirePermission('products:edit'),
    validateBody(updateProductSchema),
    async (req: Request, res: Response, next) => {
      try {
        const product = await service.updateProduct(
          req.tenant!.organizationId,
          req.auth!.userId,
          String(req.params.id),
          req.body,
        );
        res.json({ success: true, data: product });
      } catch (err) {
        next(err);
      }
    },
  );

  router.post(
    '/:id/generate-barcode',
    requirePermission('products:edit'),
    async (req: Request, res: Response, next) => {
      try {
        const product = await service.generateBarcodeForProduct(
          req.tenant!.organizationId,
          req.auth!.userId,
          String(req.params.id),
        );
        res.json({ success: true, data: product });
      } catch (err) {
        next(err);
      }
    },
  );

  router.get(
    '/:id/variants',
    requirePermission(...PICKER_PERMISSIONS.products),
    async (req: Request, res: Response, next) => {
      try {
        const variants = await service.listVariants(
          req.tenant!.organizationId,
          String(req.params.id),
        );
        const allowCost = canViewProductCosts(req);
        res.json({
          success: true,
          data: allowCost ? variants : variants.map((v) => redactProductCost(v, false)),
        });
      } catch (err) {
        next(err);
      }
    },
  );

  router.post(
    '/:id/variants',
    requirePermission('products:edit'),
    validateBody(createVariantSchema),
    async (req: Request, res: Response, next) => {
      try {
        assertOpeningStockAllowed(req);
        const variant = await service.createVariant(
          req.tenant!.organizationId,
          req.auth!.userId,
          String(req.params.id),
          req.body,
        );
        res.status(201).json({ success: true, data: variant });
      } catch (err) {
        next(err);
      }
    },
  );

  router.put(
    '/:id/variants/:variantId',
    requirePermission('products:edit'),
    validateBody(updateVariantSchema),
    async (req: Request, res: Response, next) => {
      try {
        const variant = await service.updateVariant(
          req.tenant!.organizationId,
          req.auth!.userId,
          String(req.params.id),
          String(req.params.variantId),
          req.body,
        );
        res.json({ success: true, data: variant });
      } catch (err) {
        next(err);
      }
    },
  );

  router.post(
    '/:id/image',
    requirePermission('products:edit'),
    upload.single('image'),
    async (req: Request, res: Response, next) => {
      try {
        if (!req.file) {
          res.status(400).json({
            success: false,
            error: { code: 'BAD_REQUEST', message: 'Image file is required' },
          });
          return;
        }
        const sanitized = validateAndSanitizeImage(req.file.buffer);
        const uploaded = await storageProvider.upload({
          bucket: 'product-images',
          path: `${req.tenant!.organizationId}/products/${sanitized.filename}`,
          buffer: sanitized.buffer,
          contentType: sanitized.mimeType,
        });
        const updated = await service.updateProduct(
          req.tenant!.organizationId,
          req.auth!.userId,
          String(req.params.id),
          { imageUrl: uploaded.url },
        );
        res.json({ success: true, data: updated });
      } catch (err) {
        next(err);
      }
    },
  );

  router.delete(
    '/:id',
    requirePermission('products:delete'),
    async (req: Request, res: Response, next) => {
      try {
        const product = await service.archiveProduct(
          req.tenant!.organizationId,
          req.auth!.userId,
          String(req.params.id),
        );
        res.json({ success: true, data: product });
      } catch (err) {
        next(err);
      }
    },
  );

  return router;
}
