import { and, asc, eq, inArray, isNotNull } from 'drizzle-orm';
import { productBatches, stockMovements } from '../../database/schema.js';
import type { AppDb } from '../../providers/interfaces.js';

export interface SoldBatch {
  batchNumber: string;
  expiryDate: string | null;
}

/** The batches a bill was served from, keyed by `productId:variantId`. */
export async function soldBatches(
  tx: AppDb,
  organizationId: string,
  invoice: { id: string; parentInvoiceId: string | null },
): Promise<Map<string, SoldBatch[]>> {
  // Goods billed after a delivery challan left with that challan.
  const documents = [invoice.id, invoice.parentInvoiceId].filter((id): id is string => Boolean(id));
  const rows = await tx
    .selectDistinct({
      productId: stockMovements.productId,
      variantId: stockMovements.variantId,
      batchNumber: productBatches.batchNumber,
      expiryDate: productBatches.expiryDate,
    })
    .from(stockMovements)
    .innerJoin(productBatches, eq(productBatches.id, stockMovements.batchId))
    .where(
      and(
        eq(stockMovements.organizationId, organizationId),
        eq(stockMovements.movementType, 'sales_dispatched'),
        isNotNull(stockMovements.batchId),
        inArray(stockMovements.referenceId, documents),
      ),
    )
    .orderBy(asc(productBatches.expiryDate), asc(productBatches.batchNumber));
  const byLine = new Map<string, SoldBatch[]>();
  for (const { productId, variantId, ...batch } of rows) {
    const key = `${productId}:${variantId ?? ''}`;
    byLine.set(key, [...(byLine.get(key) ?? []), batch]);
  }
  return byLine;
}
