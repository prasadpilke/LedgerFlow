import { and, eq, inArray, or, sql } from 'drizzle-orm';
import { products, productVariants } from '../../database/schema.js';
import type { AppDb } from '../../providers/interfaces.js';
import { BadRequestError } from '../../utils/errors.js';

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
