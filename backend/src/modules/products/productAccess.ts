import type { Request } from 'express';
import { and, eq, inArray, or, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import type { Decimal } from 'decimal.js';
import { products, productVariants, units } from '../../database/schema.js';
import type { AppDb } from '../../providers/interfaces.js';
import { BadRequestError } from '../../utils/errors.js';
import { lineUnit, type StockUnits } from '../../utils/stockUnits.js';
import { assertQuantity, assertStockQuantity } from '../../utils/unitPrecision.js';

/** The `units` table a second time, for the smaller unit a product is also sold in. */
export const looseUnits = alias(units, 'loose_units');

/** Products this business owns, plus products stocked in an inventory linked to it. */
export function accessibleProductFilter(organizationId: string) {
  return or(
    eq(products.organizationId, organizationId),
    sql`EXISTS (
      SELECT 1 FROM stock_balances sb
      INNER JOIN business_inventories bi ON bi.inventory_id = sb.warehouse_id
      WHERE sb.product_id = ${products.id} AND bi.business_id = ${organizationId}
    )`,
  )!;
}

/** Rejects product or variant ids that are not usable by this business. */
export async function assertProductsAccessible(
  tx: AppDb,
  organizationId: string,
  lines: Array<{ productId: string; variantId?: string | null }>,
): Promise<void> {
  const productIds = Array.from(new Set(lines.map((l) => l.productId)));
  if (productIds.length === 0) return;
  const found = await tx
    .select({ id: products.id })
    .from(products)
    .where(and(inArray(products.id, productIds), accessibleProductFilter(organizationId)));
  if (found.length !== productIds.length) {
    throw new BadRequestError('One or more selected products do not belong to this business');
  }

  const variantIds = lines.map((l) => l.variantId).filter((v): v is string => Boolean(v));
  if (variantIds.length === 0) return;
  const variants = await tx
    .select({ id: productVariants.id, productId: productVariants.productId })
    .from(productVariants)
    .where(inArray(productVariants.id, variantIds));
  const productByVariant = new Map(variants.map((v) => [v.id, v.productId]));
  if (lines.some((l) => l.variantId && productByVariant.get(l.variantId) !== l.productId)) {
    throw new BadRequestError('A selected variant does not belong to its product');
  }
}

/** Name and units of products, for checks and messages. */
export async function loadStockUnits(
  tx: AppDb,
  organizationId: string,
  productIds: string[],
): Promise<Map<string, StockUnits & { id: string }>> {
  const ids = Array.from(new Set(productIds));
  if (ids.length === 0) return new Map();
  const rows = await tx
    .select({
      id: products.id,
      name: products.name,
      unit: units.shortName,
      looseUnit: looseUnits.shortName,
      piecesPerUnit: products.piecesPerUnit,
    })
    .from(products)
    .innerJoin(units, eq(units.id, products.unitId))
    .leftJoin(looseUnits, eq(looseUnits.id, products.looseUnitId))
    .where(and(inArray(products.id, ids), accessibleProductFilter(organizationId)));
  return new Map(rows.map((r) => [r.id, r]));
}

/**
 * Rejects quantities that do not fit the unit of their product, such as 1.5 PCS. With `pieces`,
 * a quantity in the main unit may hold loose pieces: 4.25 boxes of 12 are 4 boxes and 3 pieces.
 */
export async function assertProductQuantities(
  tx: AppDb,
  organizationId: string,
  lines: Array<{ productId: string; quantity: string | number | Decimal; loose?: boolean }>,
  options?: { allowZero?: boolean; pieces?: boolean },
): Promise<void> {
  const byId = await loadStockUnits(tx, organizationId, lines.map((l) => l.productId));
  for (const line of lines) {
    const prod = byId.get(line.productId);
    const label = `Quantity for ${prod?.name ?? 'product'}`;
    if (options?.pieces && prod) assertStockQuantity(line.quantity, prod, label, options);
    else assertQuantity(line.quantity, prod && lineUnit(prod, line.loose).unit, label, options);
  }
}

export function canViewProductCosts(req: Request): boolean {
  const tenant = req.tenant;
  if (!tenant) return false;
  return (
    tenant.isOwner ||
    tenant.permissions.has('purchase_bills:view') ||
    tenant.permissions.has('purchase_orders:view') ||
    tenant.permissions.has('reports:view')
  );
}
