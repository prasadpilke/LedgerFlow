import { and, asc, eq, isNull, ne, sql } from 'drizzle-orm';
import {
  quotations,
  salesInvoices,
  salesOrderItems,
  salesOrders,
} from '../../database/schema.js';
import type { AppDb } from '../../providers/interfaces.js';
import { ConflictError } from '../../utils/errors.js';
import { dec, round4 } from '../../utils/money.js';

/**
 * Counts again how much of an order is on bills that still exist. Called whenever one of its bills
 * is made, edited, cancelled or thrown away, so the order never says "billed" for goods that are not.
 */
export async function recountOrder(tx: AppDb, organizationId: string, orderId: string) {
  const [order] = await tx
    .select()
    .from(salesOrders)
    .where(and(eq(salesOrders.id, orderId), eq(salesOrders.organizationId, organizationId)))
    .limit(1)
    .for('update');
  if (!order || order.status === 'cancelled') return;

  const billed = await tx.execute(sql`
    SELECT ii.product_id, ii.variant_id, ii.pieces_per_unit, SUM(ii.quantity)::text AS quantity
    FROM sales_invoice_items ii
    INNER JOIN sales_invoices si ON si.id = ii.invoice_id
    WHERE si.organization_id = ${organizationId} AND si.sales_order_id = ${orderId}
      AND si.deleted_at IS NULL AND si.status <> 'cancelled'
    GROUP BY ii.product_id, ii.variant_id, ii.pieces_per_unit
  `);
  const key = (p: string, v: string | null, pieces: number) => `${p}:${v ?? ''}:${pieces}`;
  const left = new Map(
    (
      billed.rows as Array<{
        product_id: string;
        variant_id: string | null;
        pieces_per_unit: number;
        quantity: string;
      }>
    ).map((r) => [key(r.product_id, r.variant_id, Number(r.pieces_per_unit)), dec(r.quantity)]),
  );

  const items = await tx
    .select()
    .from(salesOrderItems)
    .where(
      and(eq(salesOrderItems.organizationId, organizationId), eq(salesOrderItems.salesOrderId, orderId)),
    )
    .orderBy(asc(salesOrderItems.lineNo));

  let any = false;
  let all = true;
  for (const item of items) {
    const k = key(item.productId, item.variantId, item.piecesPerUnit);
    const available = left.get(k) ?? dec(0);
    const done = available.lt(dec(item.quantity)) ? available : dec(item.quantity);
    left.set(k, available.minus(done));
    if (done.gt(0)) any = true;
    if (done.lt(dec(item.quantity))) all = false;
    await tx
      .update(salesOrderItems)
      .set({ fulfilledQuantity: round4(done) })
      .where(eq(salesOrderItems.id, item.id));
  }
  await tx
    .update(salesOrders)
    .set({
      status: any && all ? 'fulfilled' : any ? 'partially_fulfilled' : 'confirmed',
      updatedAt: new Date(),
    })
    .where(eq(salesOrders.id, orderId));
}

/**
 * The quotation, order, proforma or challan a bill was made from can be billed again once that bill
 * is cancelled or thrown away.
 */
export async function reopenSources(
  tx: AppDb,
  organizationId: string,
  invoice: {
    id: string;
    salesOrderId: string | null;
    quotationId: string | null;
    parentInvoiceId: string | null;
  },
) {
  if (invoice.salesOrderId) await recountOrder(tx, organizationId, invoice.salesOrderId);
  if (invoice.quotationId) {
    await tx
      .update(quotations)
      .set({ status: 'accepted', convertedInvoiceId: null, updatedAt: new Date() })
      .where(
        and(
          eq(quotations.id, invoice.quotationId),
          eq(quotations.organizationId, organizationId),
          eq(quotations.convertedInvoiceId, invoice.id),
        ),
      );
  }
  if (invoice.parentInvoiceId) {
    await tx
      .update(salesInvoices)
      .set({
        // Goods of a challan are still with the customer. They come back when the challan is cancelled.
        status: sql`CASE WHEN ${salesInvoices.finalizedAt} IS NULL THEN 'draft'
                         WHEN ${salesInvoices.docType} = 'dispatch_challan' THEN 'dispatched'
                         ELSE 'finalized' END`,
        convertedInvoiceId: null,
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(salesInvoices.id, invoice.parentInvoiceId),
          eq(salesInvoices.organizationId, organizationId),
          eq(salesInvoices.convertedInvoiceId, invoice.id),
          isNull(salesInvoices.deletedAt),
        ),
      );
  }
}

/** A draft that comes back from the trash takes its quotation, proforma or challan with it. */
export async function relinkSources(
  tx: AppDb,
  organizationId: string,
  invoice: { id: string; status: string; quotationId: string | null; parentInvoiceId: string | null },
) {
  if (invoice.status === 'cancelled') return;
  if (invoice.quotationId) {
    const linked = await tx
      .update(quotations)
      .set({ status: 'converted', convertedInvoiceId: invoice.id, updatedAt: new Date() })
      .where(
        and(
          eq(quotations.id, invoice.quotationId),
          eq(quotations.organizationId, organizationId),
          isNull(quotations.convertedInvoiceId),
          ne(quotations.status, 'converted'),
        ),
      )
      .returning({ id: quotations.id });
    if (linked.length === 0) {
      throw new ConflictError('Its quotation was billed again in the meantime, so this draft stays in Trash');
    }
  }
  if (invoice.parentInvoiceId) {
    const linked = await tx
      .update(salesInvoices)
      .set({ status: 'converted', convertedInvoiceId: invoice.id, updatedAt: new Date() })
      .where(
        and(
          eq(salesInvoices.id, invoice.parentInvoiceId),
          eq(salesInvoices.organizationId, organizationId),
          isNull(salesInvoices.convertedInvoiceId),
          ne(salesInvoices.status, 'cancelled'),
        ),
      )
      .returning({ id: salesInvoices.id });
    if (linked.length === 0) {
      throw new ConflictError(
        'The paper it was made from was billed again or cancelled in the meantime, so this draft stays in Trash',
      );
    }
  }
}
