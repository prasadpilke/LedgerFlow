import crypto from 'node:crypto';
import { and, asc, desc, eq, ilike, inArray, isNull, ne, or, sql } from 'drizzle-orm';
import {
  businessInventories,
  productBatches,
  productCategories,
  products,
  productVariants,
  stockBalances,
  suppliers,
  units,
  warehouses,
} from '../../database/schema.js';
import type { AppDb, DatabaseProvider } from '../../providers/interfaces.js';
import { writeAuditLog } from '../../utils/audit.js';
import { BadRequestError, ConflictError, NotFoundError } from '../../utils/errors.js';
import { resolveGst } from '../../utils/gstOptions.js';
import { dec, round4 } from '../../utils/money.js';
import { buildPaginatedResult } from '../../utils/pagination.js';
import { roundStock, stockText } from '../../utils/stockUnits.js';
import { assertStockQuantity } from '../../utils/unitPrecision.js';
import { InventoryService } from '../inventory/inventory.service.js';
import {
  accessibleProductFilter,
  assertProductQuantities,
  loadStockUnits,
  looseUnits,
} from './productAccess.js';

export interface ProductInput {
  name: string;
  sku: string;
  barcode?: string | null;
  hsnSac?: string | null;
  description?: string | null;
  categoryId?: string | null;
  preferredSupplierId?: string | null;
  unitId: string;
  /** Optional: a blank cost is stored as 0. */
  purchasePrice?: number | null;
  sellingPrice: number;
  gstType?: string | null;
  taxRate: number;
  isTaxExempt?: boolean;
  openingStock?: number;
  minStockLevel?: number;
  hasVariants?: boolean;
  trackBatches?: boolean;
  isService?: boolean;
  openingBatchNumber?: string;
  openingExpiryDate?: string;
  openingManufacturingDate?: string;
  looseUnitId?: string | null;
  piecesPerUnit?: number | null;
  loosePrice?: number | null;
  looseBarcode?: string | null;
  warehouseId?: string;
}

export interface ProductVariantInput {
  variantName: string;
  sku: string;
  barcode?: string | null;
  attributes?: Record<string, string>;
  purchasePrice?: number | null;
  sellingPrice?: number | null;
  openingStock?: number;
  openingBatchNumber?: string;
  openingExpiryDate?: string;
  openingManufacturingDate?: string;
  warehouseId?: string;
}

function generateAutoBarcode(): string {
  const digits = crypto.randomInt(100000000000, 999999999999).toString();
  // EAN-13 check digit
  let sum = 0;
  for (let i = 0; i < 12; i++) {
    sum += Number(digits[i]) * (i % 2 === 0 ? 1 : 3);
  }
  const check = (10 - (sum % 10)) % 10;
  return `${digits}${check}`;
}

/** Products and their variants: details, prices, GST, units, barcodes and archiving. */
export class ProductService {
  private readonly inventoryService: InventoryService;

  constructor(private readonly dbProvider: DatabaseProvider) {
    this.inventoryService = new InventoryService(dbProvider);
  }

  async listProducts(
    organizationId: string,
    query: {
      page: number;
      limit: number;
      search?: string;
      categoryId?: string;
      status?: string;
      lowStockOnly?: boolean;
      /** Limits products and stock to what can be sold from this warehouse. */
      warehouseId?: string;
      /** Lists every variant with its own stock next to its product, for forms that pick items. */
      withVariants?: boolean;
      sortBy?: string;
      sortOrder?: 'asc' | 'desc';
    },
  ) {
    return this.dbProvider.withTenant(organizationId, async (tx) => {
      const scope = await this.sellableScope(tx, organizationId, query.warehouseId);
      const stockAgg = tx
        .select({
          productId: stockBalances.productId,
          // A sale without a variant only deducts the base balance, so billing screens show that.
          totalQty: (scope || query.withVariants
            ? sql<string>`COALESCE(SUM(${stockBalances.quantity}) FILTER (WHERE ${stockBalances.variantId} IS NULL), 0)`
            : sql<string>`COALESCE(SUM(${stockBalances.quantity}), 0)`
          ).as('total_qty'),
        })
        .from(stockBalances)
        .innerJoin(
          businessInventories,
          and(
            eq(businessInventories.inventoryId, stockBalances.warehouseId),
            eq(businessInventories.businessId, organizationId),
          ),
        )
        .where(scope ? inArray(stockBalances.warehouseId, scope) : undefined)
        .groupBy(stockBalances.productId)
        .as('prod_stock_agg');

      const conditions = [accessibleProductFilter(organizationId)];
      if (scope) conditions.push(sql`${stockAgg.productId} IS NOT NULL`);

      if (query.status === 'archived') {
        conditions.push(eq(products.status, 'archived'));
      } else if (query.status !== 'all') {
        conditions.push(eq(products.status, 'active'));
        conditions.push(isNull(products.deletedAt));
      }

      if (query.categoryId) {
        conditions.push(eq(products.categoryId, query.categoryId));
      }

      if (query.search) {
        const pattern = `%${query.search}%`;
        conditions.push(
          or(
            ilike(products.name, pattern),
            ilike(products.sku, pattern),
            ilike(products.barcode, pattern),
            ilike(products.looseBarcode, pattern),
            ilike(products.hsnSac, pattern),
          )!,
        );
      }

      if (query.lowStockOnly) {
        // No warning level means no warning.
        conditions.push(
          eq(products.isService, false),
          sql`${products.minStockLevel} > 0`,
          sql`COALESCE(${stockAgg.totalQty}, 0) <= ${products.minStockLevel}`,
        );
      }

      const whereClause = and(...conditions);

      const [{ count }] = await tx
        .select({ count: sql<number>`count(*)::int` })
        .from(products)
        .leftJoin(stockAgg, eq(stockAgg.productId, products.id))
        .where(whereClause);

      const orderDir = query.sortOrder === 'asc' ? asc : desc;
      const orderColumn =
        query.sortBy === 'name'
          ? orderDir(products.name)
          : query.sortBy === 'sellingPrice'
            ? orderDir(products.sellingPrice)
            : query.sortBy === 'sku'
              ? orderDir(products.sku)
              : orderDir(products.createdAt);

      const rows = await tx
        .select({
          id: products.id,
          name: products.name,
          sku: products.sku,
          barcode: products.barcode,
          hsnSac: products.hsnSac,
          description: products.description,
          categoryId: products.categoryId,
          categoryName: productCategories.name,
          preferredSupplierId: products.preferredSupplierId,
          preferredSupplierName: suppliers.name,
          unitId: products.unitId,
          unitName: units.name,
          unitShortName: units.shortName,
          looseUnitId: products.looseUnitId,
          looseUnitShortName: looseUnits.shortName,
          piecesPerUnit: products.piecesPerUnit,
          loosePrice: products.loosePrice,
          looseBarcode: products.looseBarcode,
          purchasePrice: products.purchasePrice,
          sellingPrice: products.sellingPrice,
          taxRate: products.taxRate,
          gstType: products.gstType,
          isTaxExempt: products.isTaxExempt,
          openingStock: products.openingStock,
          currentStock: sql<string>`COALESCE(${stockAgg.totalQty}, 0)`,
          minStockLevel: products.minStockLevel,
          hasVariants: products.hasVariants,
          trackBatches: products.trackBatches,
          isService: products.isService,
          imageUrl: products.imageUrl,
          status: products.status,
          createdAt: products.createdAt,
          updatedAt: products.updatedAt,
        })
        .from(products)
        .leftJoin(productCategories, eq(productCategories.id, products.categoryId))
        .leftJoin(suppliers, eq(suppliers.id, products.preferredSupplierId))
        .innerJoin(units, eq(units.id, products.unitId))
        .leftJoin(looseUnits, eq(looseUnits.id, products.looseUnitId))
        .leftJoin(stockAgg, eq(stockAgg.productId, products.id))
        .where(whereClause)
        .orderBy(orderColumn)
        .limit(query.limit)
        .offset((query.page - 1) * query.limit);

      const variantScope =
        scope ??
        (query.withVariants
          ? (
              await tx
                .select({ id: businessInventories.inventoryId })
                .from(businessInventories)
                .where(eq(businessInventories.businessId, organizationId))
            ).map((w) => w.id)
          : undefined);
      const items = variantScope
        ? await this.withSellableVariants(tx, organizationId, rows, variantScope)
        : rows;
      return buildPaginatedResult(items, count, query.page, query.limit);
    });
  }

  private async sellableScope(tx: AppDb, organizationId: string, warehouseId?: string) {
    if (!warehouseId) return undefined;
    await this.inventoryService.assertWarehouseAccess(tx, organizationId, warehouseId, 'read');
    return this.inventoryService.getSellableWarehouseIds(tx, organizationId, warehouseId);
  }

  /** Variants hold their own stock, so billing screens need them next to the product. */
  private async withSellableVariants<
    T extends { id: string; hasVariants: boolean; currentStock: string },
  >(
    tx: AppDb,
    organizationId: string,
    rows: T[],
    scope: string[],
  ) {
    const expired = await this.inventoryService.unsellableStock(
      tx,
      organizationId,
      rows.map((row) => row.id),
      scope,
    );
    const sellable = (stock: string, productId: string, variantId = '') =>
      roundStock(dec(stock).minus(expired.get(`${productId}:${variantId}`) ?? 0));
    const listed = rows.map((row) => ({
      ...row,
      currentStock: sellable(row.currentStock, row.id),
    }));
    const parentIds = rows.filter((row) => row.hasVariants).map((row) => row.id);
    if (parentIds.length === 0) return listed;
    const variants = await tx
      .select({
        id: productVariants.id,
        productId: productVariants.productId,
        variantName: productVariants.name,
        sku: productVariants.sku,
        barcode: productVariants.barcode,
        purchasePrice: productVariants.purchasePrice,
        sellingPrice: productVariants.sellingPrice,
        currentStock: sql<string>`COALESCE(SUM(${stockBalances.quantity}), 0)`,
      })
      .from(productVariants)
      .leftJoin(
        stockBalances,
        and(
          eq(stockBalances.variantId, productVariants.id),
          inArray(stockBalances.warehouseId, scope),
        ),
      )
      .where(
        and(
          inArray(productVariants.productId, parentIds),
          eq(productVariants.status, 'active'),
          isNull(productVariants.deletedAt),
        ),
      )
      .groupBy(productVariants.id)
      .orderBy(asc(productVariants.name));
    return listed.map((row) =>
      row.hasVariants
        ? {
            ...row,
            variants: variants
              .filter((v) => v.productId === row.id)
              .map((v) => ({ ...v, currentStock: sellable(v.currentStock, row.id, v.id) })),
          }
        : row,
    );
  }

  /** Stock of one product or variant that this business can see, or sell from `scope`. */
  private async lookupStock(
    tx: AppDb,
    organizationId: string,
    match: { productId: string; variantId: string | null; name: string },
    scope: string[] | undefined,
  ): Promise<string> {
    const [{ stock, balances }] = await tx
      .select({
        stock: sql<string>`COALESCE(SUM(${stockBalances.quantity}), 0)`,
        balances: sql<number>`COUNT(*)::int`,
      })
      .from(stockBalances)
      .innerJoin(
        businessInventories,
        and(
          eq(businessInventories.inventoryId, stockBalances.warehouseId),
          eq(businessInventories.businessId, organizationId),
        ),
      )
      .where(
        and(
          eq(stockBalances.productId, match.productId),
          match.variantId
            ? eq(stockBalances.variantId, match.variantId)
            : scope && isNull(stockBalances.variantId),
          scope && inArray(stockBalances.warehouseId, scope),
        ),
      );
    if (scope && balances === 0) {
      throw new NotFoundError(`${match.name} is not stocked in the selected warehouse`);
    }
    if (!scope) return stock;
    const expired = await this.inventoryService.unsellableStock(
      tx,
      organizationId,
      [match.productId],
      scope,
    );
    return roundStock(
      dec(stock).minus(expired.get(`${match.productId}:${match.variantId ?? ''}`) ?? 0),
    );
  }

  async lookupByCode(organizationId: string, code: string, warehouseId?: string) {
    const trimmed = code.trim();
    if (!trimmed) throw new BadRequestError('Code parameter is required');

    return this.dbProvider.withTenant(organizationId, async (tx) => {
      const scope = await this.sellableScope(tx, organizationId, warehouseId);
      // First check variants by exact barcode or SKU
      const [variantMatch] = await tx
        .select({
          variantId: productVariants.id,
          variantName: productVariants.name,
          variantSku: productVariants.sku,
          variantBarcode: productVariants.barcode,
          attributes: productVariants.attributes,
          variantPurchasePrice: productVariants.purchasePrice,
          variantSellingPrice: productVariants.sellingPrice,
          productId: products.id,
          name: products.name,
          sku: products.sku,
          barcode: products.barcode,
          hsnSac: products.hsnSac,
          purchasePrice: products.purchasePrice,
          sellingPrice: products.sellingPrice,
          taxRate: products.taxRate,
          gstType: products.gstType,
          isTaxExempt: products.isTaxExempt,
          trackBatches: products.trackBatches,
          isService: products.isService,
          unitShortName: units.shortName,
          looseUnitId: products.looseUnitId,
          looseUnitShortName: looseUnits.shortName,
          piecesPerUnit: products.piecesPerUnit,
          loosePrice: products.loosePrice,
          looseBarcode: products.looseBarcode,
        })
        .from(productVariants)
        .innerJoin(products, eq(products.id, productVariants.productId))
        .innerJoin(units, eq(units.id, products.unitId))
        .leftJoin(looseUnits, eq(looseUnits.id, products.looseUnitId))
        .where(
          and(
            eq(productVariants.status, 'active'),
            isNull(products.deletedAt),
            accessibleProductFilter(organizationId),
            or(
              sql`LOWER(${productVariants.barcode}) = LOWER(${trimmed})`,
              sql`LOWER(${productVariants.sku}) = LOWER(${trimmed})`,
            ),
          ),
        )
        .limit(1);

      if (variantMatch) {
        const name = `${variantMatch.name} (${variantMatch.variantName})`;
        const stock = await this.lookupStock(tx, organizationId, { ...variantMatch, name }, scope);

        return {
          matchType: 'variant' as const,
          productId: variantMatch.productId,
          variantId: variantMatch.variantId,
          name,
          sku: variantMatch.variantSku,
          barcode: variantMatch.variantBarcode || variantMatch.barcode,
          hsnSac: variantMatch.hsnSac,
          purchasePrice: variantMatch.variantPurchasePrice ?? variantMatch.purchasePrice,
          sellingPrice: variantMatch.variantSellingPrice ?? variantMatch.sellingPrice,
          taxRate: variantMatch.taxRate,
          gstType: variantMatch.gstType,
          isTaxExempt: variantMatch.isTaxExempt,
          trackBatches: variantMatch.trackBatches,
          isService: variantMatch.isService,
          unitShortName: variantMatch.unitShortName,
          looseUnitShortName: variantMatch.looseUnitShortName,
          piecesPerUnit: variantMatch.piecesPerUnit,
          loosePrice: null,
          loose: false,
          currentStock: stock,
        };
      }

      const [productMatch] = await tx
        .select({
          productId: products.id,
          name: products.name,
          sku: products.sku,
          barcode: products.barcode,
          hsnSac: products.hsnSac,
          purchasePrice: products.purchasePrice,
          sellingPrice: products.sellingPrice,
          taxRate: products.taxRate,
          gstType: products.gstType,
          isTaxExempt: products.isTaxExempt,
          hasVariants: products.hasVariants,
          trackBatches: products.trackBatches,
          isService: products.isService,
          unitShortName: units.shortName,
          looseUnitId: products.looseUnitId,
          looseUnitShortName: looseUnits.shortName,
          piecesPerUnit: products.piecesPerUnit,
          loosePrice: products.loosePrice,
          looseBarcode: products.looseBarcode,
        })
        .from(products)
        .innerJoin(units, eq(units.id, products.unitId))
        .leftJoin(looseUnits, eq(looseUnits.id, products.looseUnitId))
        .where(
          and(
            isNull(products.deletedAt),
            accessibleProductFilter(organizationId),
            or(
              sql`LOWER(${products.barcode}) = LOWER(${trimmed})`,
              sql`LOWER(${products.looseBarcode}) = LOWER(${trimmed})`,
              sql`LOWER(${products.sku}) = LOWER(${trimmed})`,
            ),
          ),
        )
        .limit(1);

      if (!productMatch) {
        throw new NotFoundError(`No active product or variant found matching "${trimmed}"`);
      }

      const stock = await this.lookupStock(
        tx,
        organizationId,
        { ...productMatch, variantId: null },
        scope,
      );

      return {
        matchType: 'product' as const,
        variantId: null,
        ...productMatch,
        // The barcode on a single piece sells one piece, not a whole box.
        loose: productMatch.looseBarcode?.toLowerCase() === trimmed.toLowerCase(),
        currentStock: stock,
      };
    });
  }

  async getProductById(organizationId: string, productId: string) {
    return this.dbProvider.withTenant(organizationId, async (tx) => {
      const stockAgg = tx
        .select({
          productId: stockBalances.productId,
          totalQty: sql<string>`COALESCE(SUM(${stockBalances.quantity}), 0)`.as('total_qty'),
        })
        .from(stockBalances)
        .innerJoin(
          businessInventories,
          and(
            eq(businessInventories.inventoryId, stockBalances.warehouseId),
            eq(businessInventories.businessId, organizationId),
          ),
        )
        .groupBy(stockBalances.productId)
        .as('prod_detail_stock');

      const [row] = await tx
        .select({
          id: products.id,
          name: products.name,
          sku: products.sku,
          barcode: products.barcode,
          hsnSac: products.hsnSac,
          description: products.description,
          categoryId: products.categoryId,
          categoryName: productCategories.name,
          preferredSupplierId: products.preferredSupplierId,
          preferredSupplierName: suppliers.name,
          unitId: products.unitId,
          unitName: units.name,
          unitShortName: units.shortName,
          looseUnitId: products.looseUnitId,
          looseUnitShortName: looseUnits.shortName,
          piecesPerUnit: products.piecesPerUnit,
          loosePrice: products.loosePrice,
          looseBarcode: products.looseBarcode,
          purchasePrice: products.purchasePrice,
          sellingPrice: products.sellingPrice,
          taxRate: products.taxRate,
          gstType: products.gstType,
          isTaxExempt: products.isTaxExempt,
          openingStock: products.openingStock,
          currentStock: sql<string>`COALESCE(${stockAgg.totalQty}, 0)`,
          minStockLevel: products.minStockLevel,
          hasVariants: products.hasVariants,
          trackBatches: products.trackBatches,
          isService: products.isService,
          imageUrl: products.imageUrl,
          status: products.status,
          createdAt: products.createdAt,
          updatedAt: products.updatedAt,
        })
        .from(products)
        .leftJoin(productCategories, eq(productCategories.id, products.categoryId))
        .leftJoin(suppliers, eq(suppliers.id, products.preferredSupplierId))
        .innerJoin(units, eq(units.id, products.unitId))
        .leftJoin(looseUnits, eq(looseUnits.id, products.looseUnitId))
        .leftJoin(stockAgg, eq(stockAgg.productId, products.id))
        .where(and(eq(products.id, productId), accessibleProductFilter(organizationId)))
        .limit(1);

      if (!row) throw new NotFoundError('Product not found');

      const variants = await tx
        .select()
        .from(productVariants)
        .where(and(eq(productVariants.productId, productId), isNull(productVariants.deletedAt)))
        .orderBy(asc(productVariants.name));

      const warehouseStock = await tx
        .select({
          id: stockBalances.id,
          warehouseId: warehouses.id,
          warehouseName: warehouses.name,
          warehouseCode: warehouses.code,
          variantId: stockBalances.variantId,
          variantName: productVariants.name,
          quantity: stockBalances.quantity,
          inTransitQuantity: stockBalances.inTransitQuantity,
          avgCost: stockBalances.avgCost,
        })
        .from(stockBalances)
        .innerJoin(warehouses, eq(warehouses.id, stockBalances.warehouseId))
        .innerJoin(
          businessInventories,
          and(
            eq(businessInventories.inventoryId, warehouses.id),
            eq(businessInventories.businessId, organizationId),
          ),
        )
        .leftJoin(productVariants, eq(productVariants.id, stockBalances.variantId))
        .where(eq(stockBalances.productId, productId))
        .orderBy(asc(warehouses.name));

      return {
        ...row,
        variants,
        warehouseStock,
      };
    });
  }

  /** The smaller unit a product is also sold in, checked. Both parts are given, or neither. */
  private async looseUnitOf(
    tx: AppDb,
    organizationId: string,
    input: { unitId: string; looseUnitId?: string | null; piecesPerUnit?: number | null },
  ) {
    if (!input.looseUnitId) return { looseUnitId: null, looseUnit: null, piecesPerUnit: null };
    if (input.looseUnitId === input.unitId) {
      throw new BadRequestError('The loose unit must be different from the main unit');
    }
    if (!input.piecesPerUnit) throw new BadRequestError('Enter how many loose pieces are in one unit');
    const [row] = await tx
      .select({ shortName: units.shortName })
      .from(units)
      .where(and(eq(units.id, input.looseUnitId), eq(units.organizationId, organizationId)))
      .limit(1);
    if (!row) throw new BadRequestError('Invalid loose unit selected');
    return {
      looseUnitId: input.looseUnitId,
      looseUnit: row.shortName,
      piecesPerUnit: input.piecesPerUnit,
    };
  }

  /** A scanned code must lead to one product only. */
  private async assertCodesFree(
    tx: AppDb,
    organizationId: string,
    codes: Array<string | null | undefined>,
    own: { productId?: string; variantId?: string } = {},
  ): Promise<void> {
    const wanted = codes.filter((c): c is string => Boolean(c)).map((c) => c.toLowerCase());
    if (new Set(wanted).size !== wanted.length) {
      throw new ConflictError('The two barcodes of a product must be different');
    }
    for (const code of wanted) {
      const [product] = await tx
        .select({ name: products.name })
        .from(products)
        .where(
          and(
            eq(products.organizationId, organizationId),
            isNull(products.deletedAt),
            own.productId ? ne(products.id, own.productId) : undefined,
            or(
              sql`LOWER(${products.barcode}) = ${code}`,
              sql`LOWER(${products.looseBarcode}) = ${code}`,
              sql`LOWER(${products.sku}) = ${code}`,
            ),
          ),
        )
        .limit(1);
      const [variant] = await tx
        .select({ name: productVariants.name })
        .from(productVariants)
        .innerJoin(products, eq(products.id, productVariants.productId))
        .where(
          and(
            eq(productVariants.organizationId, organizationId),
            isNull(productVariants.deletedAt),
            isNull(products.deletedAt),
            own.variantId ? ne(productVariants.id, own.variantId) : undefined,
            or(
              sql`LOWER(${productVariants.barcode}) = ${code}`,
              sql`LOWER(${productVariants.sku}) = ${code}`,
            ),
          ),
        )
        .limit(1);
      const taken = product ?? variant;
      if (taken) throw new ConflictError(`The code "${code}" is already used by ${taken.name}`);
    }
  }

  async createProduct(organizationId: string, userId: string, input: ProductInput) {
    return this.dbProvider.withTenant(organizationId, async (tx) => {
      const duplicate = await tx
        .select({ id: products.id })
        .from(products)
        .where(
          and(
            eq(products.organizationId, organizationId),
            sql`LOWER(${products.sku}) = LOWER(${input.sku})`,
            isNull(products.deletedAt),
          ),
        )
        .limit(1);

      if (duplicate.length > 0) {
        throw new ConflictError(`A product with SKU "${input.sku}" already exists`);
      }

      const [unitRow] = await tx
        .select()
        .from(units)
        .where(and(eq(units.id, input.unitId), eq(units.organizationId, organizationId)))
        .limit(1);
      if (!unitRow) throw new BadRequestError('Invalid unit selected');

      if (input.categoryId) {
        const [catRow] = await tx
          .select()
          .from(productCategories)
          .where(
            and(
              eq(productCategories.id, input.categoryId),
              eq(productCategories.organizationId, organizationId),
              isNull(productCategories.deletedAt),
            ),
          )
          .limit(1);
        if (!catRow) throw new BadRequestError('Invalid category selected');
      }

      if (input.preferredSupplierId) {
        const [supRow] = await tx
          .select({ id: suppliers.id })
          .from(suppliers)
          .where(
            and(
              eq(suppliers.id, input.preferredSupplierId),
              eq(suppliers.organizationId, organizationId),
              isNull(suppliers.deletedAt),
            ),
          )
          .limit(1);
        if (!supRow) throw new BadRequestError('Invalid supplier selected');
      }

      const { looseUnit, ...loose } = await this.looseUnitOf(tx, organizationId, input);
      await this.assertCodesFree(tx, organizationId, [
        input.barcode,
        loose.looseUnitId ? input.looseBarcode : null,
      ]);
      await this.assertCodesFree(tx, organizationId, [input.sku]);

      const stockUnits = { unit: unitRow.shortName, looseUnit, piecesPerUnit: loose.piecesPerUnit };
      const openingQty = dec(input.openingStock ?? 0);
      assertStockQuantity(openingQty, stockUnits, 'Opening stock', { allowZero: true });
      assertStockQuantity(input.minStockLevel ?? 0, stockUnits, 'Minimum stock', {
        allowZero: true,
      });
      const gst = resolveGst(input);
      const purchasePrice = input.purchasePrice ?? 0;

      const [created] = await tx
        .insert(products)
        .values({
          organizationId,
          categoryId: input.categoryId || null,
          preferredSupplierId: input.preferredSupplierId || null,
          unitId: input.unitId,
          name: input.name,
          sku: input.sku,
          barcode: input.barcode || null,
          hsnSac: input.hsnSac || null,
          description: input.description || null,
          purchasePrice: round4(purchasePrice),
          sellingPrice: round4(input.sellingPrice),
          gstType: gst.gstType,
          taxRate: round4(gst.taxRate),
          isTaxExempt: gst.isTaxExempt,
          openingStock: roundStock(openingQty),
          minStockLevel: roundStock(input.minStockLevel ?? 0),
          ...loose,
          loosePrice: loose.looseUnitId && input.loosePrice != null ? round4(input.loosePrice) : null,
          looseBarcode: (loose.looseUnitId && input.looseBarcode) || null,
          hasVariants: Boolean(input.hasVariants),
          trackBatches: Boolean(input.trackBatches) && !input.isService,
          isService: Boolean(input.isService),
          createdBy: userId,
        })
        .returning();

      const warehouseId =
        input.warehouseId || (await this.inventoryService.getDefaultWarehouseId(tx, organizationId));
      await this.inventoryService.assertWarehouseAccess(tx, organizationId, warehouseId, 'write');

      if (openingQty.gt(0)) {
        if (created.isService) throw new BadRequestError('A service has no stock');
        await this.inventoryService.receiveInTx(tx, {
          organizationId,
          productId: created.id,
          warehouseId,
          movementType: 'opening_stock',
          quantity: openingQty,
          batchNumber: input.openingBatchNumber,
          expiryDate: input.openingExpiryDate,
          manufacturingDate: input.openingManufacturingDate,
          unitCost: purchasePrice,
          referenceType: 'product',
          referenceId: created.id,
          referenceNumber: created.sku,
          remarks: 'Initial opening stock',
          userId,
        });
      } else {
        await tx
          .insert(stockBalances)
          .values({
            organizationId,
            productId: created.id,
            variantId: null,
            warehouseId,
            quantity: '0.0000',
            avgCost: round4(purchasePrice),
          })
          .onConflictDoNothing();
      }

      await writeAuditLog(tx, {
        organizationId,
        userId,
        action: 'product.created',
        entityType: 'product',
        entityId: created.id,
        metadata: { sku: created.sku, name: created.name, openingStock: round4(openingQty) },
      });

      return created;
    });
  }

  async updateProduct(
    organizationId: string,
    userId: string,
    productId: string,
    input: Partial<Omit<ProductInput, 'openingStock'>> & { imageUrl?: string | null },
  ) {
    return this.dbProvider.withTenant(organizationId, async (tx) => {
      const [existing] = await tx
        .select()
        .from(products)
        .where(and(eq(products.id, productId), eq(products.organizationId, organizationId)))
        .limit(1);

      if (!existing) throw new NotFoundError('Product not found');

      if (input.sku && input.sku.toLowerCase() !== existing.sku.toLowerCase()) {
        const duplicate = await tx
          .select({ id: products.id })
          .from(products)
          .where(
            and(
              eq(products.organizationId, organizationId),
              sql`LOWER(${products.sku}) = LOWER(${input.sku})`,
              ne(products.id, productId),
              isNull(products.deletedAt),
            ),
          )
          .limit(1);
        if (duplicate.length > 0) {
          throw new ConflictError(`A product with SKU "${input.sku}" already exists`);
        }
        await this.assertCodesFree(tx, organizationId, [input.sku], { productId });
      }

      if (input.preferredSupplierId) {
        const [supRow] = await tx
          .select({ id: suppliers.id })
          .from(suppliers)
          .where(
            and(
              eq(suppliers.id, input.preferredSupplierId),
              eq(suppliers.organizationId, organizationId),
              isNull(suppliers.deletedAt),
            ),
          )
          .limit(1);
        if (!supRow) throw new BadRequestError('Invalid supplier selected');
      }

      const nextUnits = {
        unitId: input.unitId ?? existing.unitId,
        looseUnitId: input.looseUnitId !== undefined ? input.looseUnitId : existing.looseUnitId,
        piecesPerUnit:
          input.piecesPerUnit !== undefined ? input.piecesPerUnit : existing.piecesPerUnit,
      };
      const [unitRow] = await tx
        .select({ shortName: units.shortName })
        .from(units)
        .where(and(eq(units.id, nextUnits.unitId), eq(units.organizationId, organizationId)))
        .limit(1);
      if (!unitRow) throw new BadRequestError('Invalid unit selected');
      const { looseUnit, ...loose } = await this.looseUnitOf(tx, organizationId, nextUnits);
      const stockUnits = { unit: unitRow.shortName, looseUnit, piecesPerUnit: loose.piecesPerUnit };
      const unitsChanged =
        nextUnits.unitId !== existing.unitId ||
        loose.looseUnitId !== existing.looseUnitId ||
        loose.piecesPerUnit !== existing.piecesPerUnit;
      if (unitsChanged || input.minStockLevel !== undefined) {
        assertStockQuantity(
          input.minStockLevel ?? existing.minStockLevel,
          stockUnits,
          'Minimum stock',
          { allowZero: true },
        );
      }
      const balances = await tx
        .select({
          variantId: stockBalances.variantId,
          warehouseId: stockBalances.warehouseId,
          quantity: stockBalances.quantity,
          onTheWay: stockBalances.inTransitQuantity,
        })
        .from(stockBalances)
        .where(
          and(
            eq(stockBalances.productId, productId),
            sql`(${stockBalances.quantity} <> 0 OR ${stockBalances.inTransitQuantity} <> 0)`,
          ),
        );
      if (balances.length > 0) {
        const now = await this.stockInWords(tx, organizationId, productId);
        // The number would stay and mean something else: 10 boxes would become 10 pieces.
        if (nextUnits.unitId !== existing.unitId) {
          throw new ConflictError(
            `${existing.name} has ${now} in stock. Take that away with Correct stock first, then change the unit`,
          );
        }
        if (
          existing.piecesPerUnit &&
          loose.piecesPerUnit &&
          existing.piecesPerUnit !== loose.piecesPerUnit
        ) {
          throw new ConflictError(
            `${existing.name} has ${now} in stock, counted with ${existing.piecesPerUnit} in one. Take that away with Correct stock first, then change the number`,
          );
        }
        if (input.isService && !existing.isService) {
          throw new ConflictError(
            `${existing.name} has ${now} in stock. Take that away with Correct stock first, then make it a service`,
          );
        }
      }
      if (unitsChanged) {
        for (const balance of balances) {
          if (Number(balance.quantity) > 0) {
            assertStockQuantity(balance.quantity, stockUnits, 'Stock you have now');
          }
        }
      }
      const barcode = input.barcode !== undefined ? input.barcode : existing.barcode;
      const looseBarcode =
        loose.looseUnitId &&
        (input.looseBarcode !== undefined ? input.looseBarcode : existing.looseBarcode);
      if ((barcode || null) !== existing.barcode || (looseBarcode || null) !== existing.looseBarcode) {
        await this.assertCodesFree(tx, organizationId, [barcode, looseBarcode], { productId });
      }

      const patch: Record<string, unknown> = { updatedAt: new Date() };
      if (input.name !== undefined) patch.name = input.name;
      if (input.sku !== undefined) patch.sku = input.sku;
      if (input.barcode !== undefined) patch.barcode = input.barcode || null;
      if (input.hsnSac !== undefined) patch.hsnSac = input.hsnSac || null;
      if (input.description !== undefined) patch.description = input.description || null;
      if (input.categoryId !== undefined) patch.categoryId = input.categoryId || null;
      if (input.preferredSupplierId !== undefined) {
        patch.preferredSupplierId = input.preferredSupplierId || null;
      }
      patch.unitId = nextUnits.unitId;
      patch.looseUnitId = loose.looseUnitId;
      patch.piecesPerUnit = loose.piecesPerUnit;
      patch.looseBarcode = looseBarcode || null;
      if (!loose.looseUnitId) patch.loosePrice = null;
      else if (input.loosePrice !== undefined) {
        patch.loosePrice = input.loosePrice === null ? null : round4(input.loosePrice);
      }
      if (input.purchasePrice !== undefined) patch.purchasePrice = round4(input.purchasePrice ?? 0);
      if (input.sellingPrice !== undefined) patch.sellingPrice = round4(input.sellingPrice);
      if (
        input.gstType !== undefined ||
        input.isTaxExempt !== undefined ||
        input.taxRate !== undefined
      ) {
        const gst = resolveGst({
          gstType: input.gstType ?? (input.isTaxExempt === undefined ? existing.gstType : null),
          taxRate: input.taxRate ?? existing.taxRate,
          isTaxExempt: input.isTaxExempt ?? existing.isTaxExempt,
        });
        patch.gstType = gst.gstType;
        patch.taxRate = round4(gst.taxRate);
        patch.isTaxExempt = gst.isTaxExempt;
      }
      if (input.minStockLevel !== undefined) patch.minStockLevel = roundStock(input.minStockLevel);
      if (input.hasVariants !== undefined) patch.hasVariants = input.hasVariants;
      if (input.trackBatches !== undefined) patch.trackBatches = input.trackBatches;
      if (input.isService !== undefined) patch.isService = input.isService;
      if (input.isService) patch.trackBatches = false;
      if (input.imageUrl !== undefined) patch.imageUrl = input.imageUrl;

      const [updated] = await tx
        .update(products)
        .set(patch)
        .where(and(eq(products.id, productId), eq(products.organizationId, organizationId)))
        .returning();

      if (existing.trackBatches && input.trackBatches === false) {
        // Batches are not kept up to date from here on, so they must not come back later.
        await tx
          .update(productBatches)
          .set({ quantityAvailable: '0', updatedAt: new Date() })
          .where(eq(productBatches.productId, productId));
      }
      if (updated.trackBatches && input.openingExpiryDate) {
        for (const balance of balances.filter((row) => Number(row.quantity) > 0)) {
          await this.inventoryService.dateStockInTx(tx, {
            organizationId,
            productId,
            variantId: balance.variantId,
            warehouseId: balance.warehouseId,
            batchNumber: input.openingBatchNumber,
            manufacturingDate: input.openingManufacturingDate,
            expiryDate: input.openingExpiryDate,
            costPrice: updated.purchasePrice,
          });
        }
      }

      await writeAuditLog(tx, {
        organizationId,
        userId,
        action: 'product.updated',
        entityType: 'product',
        entityId: productId,
      });

      return updated;
    });
  }

  async generateBarcodeForProduct(organizationId: string, userId: string, productId: string) {
    return this.dbProvider.withTenant(organizationId, async (tx) => {
      const [existing] = await tx
        .select()
        .from(products)
        .where(and(eq(products.id, productId), eq(products.organizationId, organizationId)))
        .limit(1);
      if (!existing) throw new NotFoundError('Product not found');

      const barcode = generateAutoBarcode();
      const [updated] = await tx
        .update(products)
        .set({ barcode, updatedAt: new Date() })
        .where(and(eq(products.id, productId), accessibleProductFilter(organizationId)))
        .returning();

      await writeAuditLog(tx, {
        organizationId,
        userId,
        action: 'product.barcode_generated',
        entityType: 'product',
        entityId: productId,
        metadata: { barcode },
      });

      return updated;
    });
  }

  /** What is in stock of a product in all places together, such as "4 BOX + 3 PCS". */
  private async stockInWords(tx: AppDb, organizationId: string, productId: string) {
    const [prod] = (await loadStockUnits(tx, organizationId, [productId])).values();
    const [{ total }] = await tx
      .select({
        total: sql<string>`COALESCE(SUM(${stockBalances.quantity} + ${stockBalances.inTransitQuantity}), 0)`,
      })
      .from(stockBalances)
      .where(eq(stockBalances.productId, productId));
    return prod ? stockText(total, prod) : total;
  }

  async archiveProduct(organizationId: string, userId: string, productId: string) {
    return this.dbProvider.withTenant(organizationId, async (tx) => {
      const [held] = await tx
        .select({ name: products.name })
        .from(stockBalances)
        .innerJoin(products, eq(products.id, stockBalances.productId))
        .where(
          and(
            eq(stockBalances.productId, productId),
            eq(products.organizationId, organizationId),
            sql`(${stockBalances.quantity} <> 0 OR ${stockBalances.inTransitQuantity} <> 0)`,
          ),
        )
        .limit(1);
      if (held) {
        const now = await this.stockInWords(tx, organizationId, productId);
        throw new ConflictError(
          `${held.name} still has ${now} in stock. Sell it or take it away with Correct stock first`,
        );
      }
      const [updated] = await tx
        .update(products)
        .set({
          status: 'archived',
          deletedAt: new Date(),
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(products.id, productId),
            eq(products.organizationId, organizationId),
            isNull(products.deletedAt),
          ),
        )
        .returning();

      if (!updated) throw new NotFoundError('Product not found');

      await writeAuditLog(tx, {
        organizationId,
        userId,
        action: 'product.archived',
        entityType: 'product',
        entityId: productId,
      });

      return updated;
    });
  }

  async restoreProduct(organizationId: string, userId: string, productId: string) {
    return this.dbProvider.withTenant(organizationId, async (tx) => {
      const [existing] = await tx
        .select()
        .from(products)
        .where(
          and(
            eq(products.id, productId),
            eq(products.organizationId, organizationId),
            eq(products.status, 'archived'),
          ),
        )
        .limit(1);
      if (!existing) throw new NotFoundError('Product not found');
      // Another product may have taken its codes in the meantime.
      await this.assertCodesFree(tx, organizationId, [existing.sku], { productId });
      await this.assertCodesFree(tx, organizationId, [existing.barcode, existing.looseBarcode], {
        productId,
      });
      const [updated] = await tx
        .update(products)
        .set({ status: 'active', deletedAt: null, updatedAt: new Date() })
        .where(eq(products.id, productId))
        .returning();
      await writeAuditLog(tx, {
        organizationId,
        userId,
        action: 'product.restored',
        entityType: 'product',
        entityId: productId,
      });
      return updated;
    });
  }

  // Product Variants
  async listVariants(organizationId: string, productId: string) {
    return this.dbProvider.withTenant(organizationId, async (tx) => {
      const stockAgg = tx
        .select({
          variantId: stockBalances.variantId,
          totalQty: sql<string>`COALESCE(SUM(${stockBalances.quantity}), 0)`.as('var_qty'),
        })
        .from(stockBalances)
        .where(
          and(
            eq(stockBalances.organizationId, organizationId),
            eq(stockBalances.productId, productId),
          ),
        )
        .groupBy(stockBalances.variantId)
        .as('var_stock_agg');

      return tx
        .select({
          id: productVariants.id,
          productId: productVariants.productId,
          variantName: productVariants.name,
          sku: productVariants.sku,
          barcode: productVariants.barcode,
          attributes: productVariants.attributes,
          purchasePrice: productVariants.purchasePrice,
          sellingPrice: productVariants.sellingPrice,
          status: productVariants.status,
          currentStock: sql<string>`COALESCE(${stockAgg.totalQty}, 0)`,
          createdAt: productVariants.createdAt,
        })
        .from(productVariants)
        .leftJoin(stockAgg, eq(stockAgg.variantId, productVariants.id))
        .where(
          and(
            eq(productVariants.organizationId, organizationId),
            eq(productVariants.productId, productId),
            isNull(productVariants.deletedAt),
          ),
        )
        .orderBy(asc(productVariants.name));
    });
  }

  async createVariant(
    organizationId: string,
    userId: string,
    productId: string,
    input: ProductVariantInput,
  ) {
    return this.dbProvider.withTenant(organizationId, async (tx) => {
      const [prod] = await tx
        .select()
        .from(products)
        .where(
          and(
            eq(products.id, productId),
            eq(products.organizationId, organizationId),
            isNull(products.deletedAt),
          ),
        )
        .limit(1);
      if (!prod) throw new NotFoundError('Product not found');

      const dup = await tx
        .select({ id: productVariants.id })
        .from(productVariants)
        .where(
          and(
            eq(productVariants.organizationId, organizationId),
            sql`LOWER(${productVariants.sku}) = LOWER(${input.sku})`,
          ),
        )
        .limit(1);
      if (dup.length > 0) {
        throw new ConflictError(`A variant with SKU "${input.sku}" already exists`);
      }
      await this.assertCodesFree(tx, organizationId, [input.barcode]);
      await this.assertCodesFree(tx, organizationId, [input.sku]);

      const openingQty = dec(input.openingStock ?? 0);
      if (openingQty.gt(0)) {
        await assertProductQuantities(tx, organizationId, [{ productId, quantity: openingQty }], {
          pieces: true,
        });
      }

      const [variant] = await tx
        .insert(productVariants)
        .values({
          organizationId,
          productId,
          name: input.variantName,
          sku: input.sku,
          barcode: input.barcode || null,
          attributes: input.attributes ?? {},
          purchasePrice: round4(input.purchasePrice ?? prod.purchasePrice),
          // Left empty it follows the price of the product.
          sellingPrice: input.sellingPrice ? round4(input.sellingPrice) : null,
        })
        .returning();

      if (!prod.hasVariants) {
        await tx
          .update(products)
          .set({ hasVariants: true, updatedAt: new Date() })
          .where(and(eq(products.id, productId), accessibleProductFilter(organizationId)));
      }

      const warehouseId =
        input.warehouseId || (await this.inventoryService.getDefaultWarehouseId(tx, organizationId));
      await this.inventoryService.assertWarehouseAccess(tx, organizationId, warehouseId, 'write');
      const effectiveCost = input.purchasePrice ?? Number(prod.purchasePrice);

      if (openingQty.gt(0)) {
        await this.inventoryService.receiveInTx(tx, {
          organizationId,
          productId,
          variantId: variant.id,
          warehouseId,
          movementType: 'opening_stock',
          quantity: openingQty,
          batchNumber: input.openingBatchNumber,
          expiryDate: input.openingExpiryDate,
          manufacturingDate: input.openingManufacturingDate,
          unitCost: effectiveCost,
          referenceType: 'product_variant',
          referenceId: variant.id,
          referenceNumber: variant.sku,
          remarks: `Opening stock for variant ${variant.name}`,
          userId,
        });
      }

      await writeAuditLog(tx, {
        organizationId,
        userId,
        action: 'product.variant_created',
        entityType: 'product_variant',
        entityId: variant.id,
        metadata: { productId, sku: variant.sku, variantName: variant.name },
      });

      return variant;
    });
  }

  async updateVariant(
    organizationId: string,
    userId: string,
    productId: string,
    variantId: string,
    input: Partial<Omit<ProductVariantInput, 'openingStock' | 'warehouseId'>> & {
      isActive?: boolean;
    },
  ) {
    return this.dbProvider.withTenant(organizationId, async (tx) => {
      const [existing] = await tx
        .select()
        .from(productVariants)
        .where(
          and(
            eq(productVariants.id, variantId),
            eq(productVariants.productId, productId),
            eq(productVariants.organizationId, organizationId),
          ),
        )
        .limit(1);
      if (!existing) throw new NotFoundError('Product variant not found');
      const changed = (next: string | null | undefined, old: string | null) =>
        next && next.toLowerCase() !== old?.toLowerCase() ? next : null;
      for (const code of [changed(input.sku, existing.sku), changed(input.barcode, existing.barcode)]) {
        await this.assertCodesFree(tx, organizationId, [code], { variantId });
      }

      const patch: Record<string, unknown> = { updatedAt: new Date() };
      if (input.variantName !== undefined) patch.name = input.variantName;
      if (input.sku !== undefined) patch.sku = input.sku;
      if (input.barcode !== undefined) patch.barcode = input.barcode || null;
      if (input.attributes !== undefined) patch.attributes = input.attributes;
      if (input.purchasePrice !== undefined && input.purchasePrice !== null) {
        patch.purchasePrice = round4(input.purchasePrice);
      }
      if (input.sellingPrice !== undefined) {
        patch.sellingPrice = input.sellingPrice === null ? null : round4(input.sellingPrice);
      }
      if (input.isActive !== undefined) patch.status = input.isActive ? 'active' : 'inactive';

      const [updated] = await tx
        .update(productVariants)
        .set(patch)
        .where(eq(productVariants.id, variantId))
        .returning();

      await writeAuditLog(tx, {
        organizationId,
        userId,
        action: 'product.variant_updated',
        entityType: 'product_variant',
        entityId: variantId,
      });

      return updated;
    });
  }

  // Categories
  async listCategories(organizationId: string, includeArchived = false) {
    return this.dbProvider.withTenant(organizationId, async (tx) => {
      const conditions = [eq(productCategories.organizationId, organizationId)];
      if (!includeArchived) {
        conditions.push(isNull(productCategories.deletedAt));
      }
      return tx
        .select()
        .from(productCategories)
        .where(and(eq(productCategories.organizationId, organizationId), ...conditions))
        .orderBy(asc(productCategories.name));
    });
  }

  async createCategory(
    organizationId: string,
    userId: string,
    input: { name: string; description?: string },
  ) {
    return this.dbProvider.withTenant(organizationId, async (tx) => {
      const existing = await tx
        .select()
        .from(productCategories)
        .where(
          and(
            eq(productCategories.organizationId, organizationId),
            sql`LOWER(${productCategories.name}) = LOWER(${input.name})`,
            isNull(productCategories.deletedAt),
          ),
        )
        .limit(1);
      if (existing.length > 0) {
        throw new ConflictError(`You already have a category ${existing[0].name}`);
      }

      const [created] = await tx
        .insert(productCategories)
        .values({
          organizationId,
          name: input.name,
          description: input.description || null,
        })
        .returning();

      await writeAuditLog(tx, {
        organizationId,
        userId,
        action: 'category.created',
        entityType: 'product_category',
        entityId: created.id,
      });

      return created;
    });
  }

  async updateCategory(
    organizationId: string,
    categoryId: string,
    input: { name?: string; description?: string | null; isActive?: boolean },
  ) {
    return this.dbProvider.withTenant(organizationId, async (tx) => {
      if (input.name) {
        const [taken] = await tx
          .select({ name: productCategories.name })
          .from(productCategories)
          .where(
            and(
              eq(productCategories.organizationId, organizationId),
              sql`LOWER(${productCategories.name}) = LOWER(${input.name})`,
              ne(productCategories.id, categoryId),
              isNull(productCategories.deletedAt),
            ),
          )
          .limit(1);
        if (taken) throw new ConflictError(`You already have a category ${taken.name}`);
      }
      const [updated] = await tx
        .update(productCategories)
        .set({
          ...input,
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(productCategories.id, categoryId),
            eq(productCategories.organizationId, organizationId),
          ),
        )
        .returning();
      if (!updated) throw new NotFoundError('Category not found');
      return updated;
    });
  }

  async archiveCategory(organizationId: string, categoryId: string) {
    return this.dbProvider.withTenant(organizationId, async (tx) => {
      const [updated] = await tx
        .update(productCategories)
        .set({ isActive: false, deletedAt: new Date(), updatedAt: new Date() })
        .where(
          and(
            eq(productCategories.id, categoryId),
            eq(productCategories.organizationId, organizationId),
            isNull(productCategories.deletedAt),
          ),
        )
        .returning();
      if (!updated) throw new NotFoundError('Category not found');
      return updated;
    });
  }

  // Units
  async listUnits(organizationId: string) {
    return this.dbProvider.withTenant(organizationId, async (tx) => {
      return tx
        .select()
        .from(units)
        .where(and(eq(units.organizationId, organizationId), eq(units.isActive, true)))
        .orderBy(asc(units.name));
    });
  }

  private async assertUnitFree(
    tx: AppDb,
    organizationId: string,
    input: { name?: string; shortName?: string },
    ownId?: string,
  ) {
    const [taken] = await tx
      .select({ name: units.name, shortName: units.shortName })
      .from(units)
      .where(
        and(
          eq(units.organizationId, organizationId),
          ownId ? ne(units.id, ownId) : undefined,
          or(
            sql`LOWER(${units.shortName}) = LOWER(${input.shortName ?? ''})`,
            sql`LOWER(${units.name}) = LOWER(${input.name ?? ''})`,
          ),
        ),
      )
      .limit(1);
    if (taken) throw new ConflictError(`You already have the unit ${taken.name} (${taken.shortName})`);
  }

  async createUnit(organizationId: string, input: { name: string; shortName: string }) {
    return this.dbProvider.withTenant(organizationId, async (tx) => {
      await this.assertUnitFree(tx, organizationId, input);
      const [created] = await tx
        .insert(units)
        .values({
          organizationId,
          name: input.name,
          shortName: input.shortName.toUpperCase(),
          isSystem: false,
        })
        .returning();
      return created;
    });
  }

  async updateUnit(
    organizationId: string,
    unitId: string,
    input: { name?: string; shortName?: string; isActive?: boolean },
  ) {
    return this.dbProvider.withTenant(organizationId, async (tx) => {
      await this.assertUnitFree(tx, organizationId, input, unitId);
      const [updated] = await tx
        .update(units)
        .set({
          ...input,
          shortName: input.shortName ? input.shortName.toUpperCase() : undefined,
          updatedAt: new Date(),
        })
        .where(and(eq(units.id, unitId), eq(units.organizationId, organizationId)))
        .returning();
      if (!updated) throw new NotFoundError('Unit not found');
      return updated;
    });
  }
}
