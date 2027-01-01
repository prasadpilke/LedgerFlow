import { and, desc, eq, ilike, isNull, ne, or, sql } from 'drizzle-orm';
import {
  goodsReceiptItems,
  goodsReceipts,
  organizations,
  productBatches,
  products,
  productVariants,
  purchaseOrderItems,
  purchaseOrders,
  purchases,
  suppliers,
  units,
  warehouses,
} from '../../database/schema.js';
import type { DatabaseProvider } from '../../providers/interfaces.js';
import { writeAuditLog } from '../../utils/audit.js';
import { assertNotFuture } from '../../utils/dateRules.js';
import { BadRequestError, ConflictError, NotFoundError } from '../../utils/errors.js';
import { dec, getFinancialYear, round4, todayIsoDate } from '../../utils/money.js';
import { buildPaginatedResult } from '../../utils/pagination.js';
import { nextSequentialNumber } from '../../utils/sequences.js';
import { roundStock } from '../../utils/stockUnits.js';
import { InventoryService } from '../inventory/inventory.service.js';
import { landedCosts } from '../purchases/landedCosts.js';
import { isGstClaimable, PurchaseService, type PurchaseLineInput } from '../purchases/purchase.service.js';
import {
  assertProductQuantities,
  assertProductsAccessible,
  looseUnits,
} from '../products/productAccess.js';

export interface CreateGoodsReceiptInput {
  supplierId: string;
  purchaseOrderId?: string | null;
  warehouseId?: string;
  receiptDate?: string;
  notes?: string;
  createPurchaseBill?: boolean;
  supplierInvoiceNumber?: string;
  items: Array<{
    purchaseOrderItemId?: string | null;
    productId: string;
    variantId?: string | null;
    receivedQuantity: number;
    damagedQuantity?: number;
    unitCost: number;
    batchNumber?: string;
    manufacturingDate?: string;
    expiryDate?: string;
  }>;
}

/** A delivery whose bill was cancelled can be billed again. */
const liveBillOf = (organizationId: string, grnId: string) =>
  and(
    eq(purchases.goodsReceiptId, grnId),
    eq(purchases.organizationId, organizationId),
    ne(purchases.status, 'cancelled'),
    isNull(purchases.deletedAt),
  );

/**
 * The GST of a line on the bill of a delivery: what was ordered, else what the product says. A
 * supplier without a GSTIN does not charge any.
 */
function deliveryGst(
  supplier: { gstin: string | null },
  orderItem: { taxRate: string } | undefined,
): Pick<PurchaseLineInput, 'gstType' | 'taxRate'> {
  if (!supplier.gstin?.trim()) return { gstType: 'NOT_APPLICABLE', taxRate: 0 };
  return orderItem && Number(orderItem.taxRate) > 0
    ? { gstType: 'GST', taxRate: Number(orderItem.taxRate) }
    : {};
}

/** Goods received: puts them in stock, and makes the purchase bill from them later. */
export class GoodsReceiptService {
  private readonly inventoryService: InventoryService;
  private readonly purchaseService: PurchaseService;

  constructor(private readonly dbProvider: DatabaseProvider) {
    this.inventoryService = new InventoryService(dbProvider);
    this.purchaseService = new PurchaseService(dbProvider);
  }

  async listGoodsReceipts(
    organizationId: string,
    query: { page: number; limit: number; search?: string },
  ) {
    return this.dbProvider.withTenant(organizationId, async (tx) => {
      const conditions = [eq(goodsReceipts.organizationId, organizationId)];
      if (query.search) {
        const p = `%${query.search}%`;
        conditions.push(
          or(ilike(goodsReceipts.grnNumber, p), ilike(suppliers.name, p))!,
        );
      }

      const whereClause = and(...conditions);
      const [{ count }] = await tx
        .select({ count: sql<number>`count(*)::int` })
        .from(goodsReceipts)
        .innerJoin(suppliers, eq(suppliers.id, goodsReceipts.supplierId))
        .where(whereClause);

      const rows = await tx
        .select({
          id: goodsReceipts.id,
          grnNumber: goodsReceipts.grnNumber,
          receiptDate: goodsReceipts.receiptDate,
          purchaseOrderId: goodsReceipts.purchaseOrderId,
          poNumber: purchaseOrders.poNumber,
          supplierId: goodsReceipts.supplierId,
          supplierName: suppliers.name,
          warehouseId: goodsReceipts.warehouseId,
          warehouseName: warehouses.name,
          notes: goodsReceipts.notes,
          createdAt: goodsReceipts.createdAt,
        })
        .from(goodsReceipts)
        .innerJoin(suppliers, eq(suppliers.id, goodsReceipts.supplierId))
        .innerJoin(warehouses, eq(warehouses.id, goodsReceipts.warehouseId))
        .leftJoin(purchaseOrders, eq(purchaseOrders.id, goodsReceipts.purchaseOrderId))
        .where(whereClause)
        .orderBy(desc(goodsReceipts.receiptDate), desc(goodsReceipts.createdAt))
        .limit(query.limit)
        .offset((query.page - 1) * query.limit);

      return buildPaginatedResult(rows, count, query.page, query.limit);
    });
  }

  async getGoodsReceiptById(organizationId: string, grnId: string) {
    return this.dbProvider.withTenant(organizationId, async (tx) => {
      const [grn] = await tx
        .select({
          id: goodsReceipts.id,
          grnNumber: goodsReceipts.grnNumber,
          receiptDate: goodsReceipts.receiptDate,
          purchaseOrderId: goodsReceipts.purchaseOrderId,
          poNumber: purchaseOrders.poNumber,
          supplierId: goodsReceipts.supplierId,
          supplierName: suppliers.name,
          warehouseId: goodsReceipts.warehouseId,
          warehouseName: warehouses.name,
          notes: goodsReceipts.notes,
          createdAt: goodsReceipts.createdAt,
        })
        .from(goodsReceipts)
        .innerJoin(suppliers, eq(suppliers.id, goodsReceipts.supplierId))
        .innerJoin(warehouses, eq(warehouses.id, goodsReceipts.warehouseId))
        .leftJoin(purchaseOrders, eq(purchaseOrders.id, goodsReceipts.purchaseOrderId))
        .where(and(eq(goodsReceipts.id, grnId), eq(goodsReceipts.organizationId, organizationId)))
        .limit(1);

      if (!grn) throw new NotFoundError('Goods receipt not found');

      const items = await tx
        .select({
          id: goodsReceiptItems.id,
          purchaseOrderItemId: goodsReceiptItems.purchaseOrderItemId,
          productId: goodsReceiptItems.productId,
          productName: products.name,
          sku: products.sku,
          unitShortName: units.shortName,
          looseUnitShortName: looseUnits.shortName,
          piecesPerUnit: products.piecesPerUnit,
          variantId: goodsReceiptItems.variantId,
          variantName: productVariants.name,
          receivedQuantity: goodsReceiptItems.receivedQuantity,
          damagedQuantity: goodsReceiptItems.damagedQuantity,
          unitCost: goodsReceiptItems.unitCost,
          batchNumber: goodsReceiptItems.batchNumber,
          manufacturingDate: goodsReceiptItems.manufacturingDate,
          expiryDate: goodsReceiptItems.expiryDate,
        })
        .from(goodsReceiptItems)
        .innerJoin(products, eq(products.id, goodsReceiptItems.productId))
        .innerJoin(units, eq(units.id, products.unitId))
        .leftJoin(looseUnits, eq(looseUnits.id, products.looseUnitId))
        .leftJoin(productVariants, eq(productVariants.id, goodsReceiptItems.variantId))
        .where(and(eq(goodsReceiptItems.organizationId, organizationId), eq(goodsReceiptItems.goodsReceiptId, grnId)));

      const [linkedBill] = await tx
        .select({ id: purchases.id, purchaseNumber: purchases.purchaseNumber })
        .from(purchases)
        .where(liveBillOf(organizationId, grnId))
        .limit(1);

      return { goodsReceipt: grn, items, linkedBill: linkedBill ?? null };
    });
  }

  async createGoodsReceipt(
    organizationId: string,
    userId: string,
    input: CreateGoodsReceiptInput,
  ) {
    if (!input.items.length) {
      throw new BadRequestError('At least one receipt line item is required');
    }

    return this.dbProvider.withTenant(organizationId, async (tx) => {
      const [supplier] = await tx
        .select()
        .from(suppliers)
        .where(and(eq(suppliers.id, input.supplierId), eq(suppliers.organizationId, organizationId)))
        .limit(1);
      if (!supplier) throw new NotFoundError('Supplier not found');

      const [org] = await tx
        .select()
        .from(organizations)
        .where(eq(organizations.id, organizationId))
        .limit(1);

      let poRow: typeof purchaseOrders.$inferSelect | null = null;
      let poItemMap = new Map<string, typeof purchaseOrderItems.$inferSelect>();

      if (input.purchaseOrderId) {
        await tx.execute(sql`
          SELECT id FROM purchase_orders
          WHERE id = ${input.purchaseOrderId} AND organization_id = ${organizationId}
          FOR UPDATE
        `);
        const [po] = await tx
          .select()
          .from(purchaseOrders)
          .where(
            and(
              eq(purchaseOrders.id, input.purchaseOrderId),
              eq(purchaseOrders.organizationId, organizationId),
            ),
          )
          .limit(1);
        if (!po) throw new NotFoundError('Purchase order not found');
        if (po.status === 'cancelled' || po.status === 'received') {
          throw new ConflictError(`Purchase order is already "${po.status}"`);
        }
        if (po.status === 'pending_approval') {
          throw new ConflictError(`${po.poNumber} is still waiting for approval`);
        }
        if (po.supplierId !== supplier.id) {
          throw new BadRequestError(
            `${po.poNumber} was ordered from ${po.supplierNameSnapshot}, not from ${supplier.name}`,
          );
        }
        poRow = po;
        const poItems = await tx
          .select()
          .from(purchaseOrderItems)
          .where(and(eq(purchaseOrderItems.organizationId, organizationId), eq(purchaseOrderItems.purchaseOrderId, po.id)));
        poItemMap = new Map(poItems.map((i) => [i.id, i]));
      }

      const warehouseId =
        input.warehouseId ||
        poRow?.warehouseId ||
        (await this.inventoryService.getDefaultWarehouseId(tx, organizationId));
      await this.inventoryService.assertWarehouseAccess(tx, organizationId, warehouseId, 'write');
      await assertProductsAccessible(tx, organizationId, input.items);
      await assertProductQuantities(
        tx,
        organizationId,
        input.items.flatMap((i) => [
          { productId: i.productId, quantity: i.receivedQuantity },
          { productId: i.productId, quantity: i.damagedQuantity ?? 0 },
        ]),
        { allowZero: true, pieces: true },
      );

      const receiptDate = input.receiptDate || todayIsoDate();
      assertNotFuture('receiptDate', 'The delivery date', receiptDate);

      // Every line of a delivery on an order belongs to a line of that order.
      const lines = input.items.map((line) => {
        if (!poRow) return { ...line, orderItem: undefined };
        const same = (i: typeof purchaseOrderItems.$inferSelect) =>
          i.productId === line.productId && (i.variantId ?? null) === (line.variantId ?? null);
        const orderItem = line.purchaseOrderItemId
          ? poItemMap.get(line.purchaseOrderItemId)
          : [...poItemMap.values()].find(same);
        if (!orderItem || !same(orderItem)) {
          throw new BadRequestError(
            `One of the products is not on order ${poRow.poNumber}. Save it as a delivery of its own`,
          );
        }
        return { ...line, orderItem };
      });
      const good = lines.filter((line) => line.receivedQuantity > 0);
      const costs = new Map<(typeof lines)[number], ReturnType<typeof dec>>();
      if (good.length > 0) {
        const { computedItems, grandTotal } = await this.purchaseService.computePurchaseLines(
          tx,
          organizationId,
          good.map((line) => ({
            productId: line.productId,
            variantId: line.variantId,
            quantity: line.receivedQuantity,
            unitCost: line.unitCost,
            ...deliveryGst(supplier, line.orderItem),
          })),
          { headerDiscount: 0 },
        );
        const landed = landedCosts(
          { grandTotal, gstClaimable: isGstClaimable(org, supplier) },
          computedItems,
        );
        good.forEach((line, index) => costs.set(line, landed[index]));
      }

      const grnNumber = await nextSequentialNumber(tx, {
        organizationId,
        sequenceType: 'goods_receipt',
        financialYear: getFinancialYear(receiptDate, org.financialYearStartMonth ?? 4),
        prefix: 'GRN',
      });

      const [grn] = await tx
        .insert(goodsReceipts)
        .values({
          organizationId,
          purchaseOrderId: poRow?.id ?? null,
          supplierId: supplier.id,
          warehouseId,
          grnNumber,
          receiptDate,
          notes: input.notes || null,
          createdBy: userId,
        })
        .returning();

      const insertedItems: Array<
        typeof goodsReceiptItems.$inferSelect & {
          batchId: string | null;
          gst: ReturnType<typeof deliveryGst>;
        }
      > = [];
      for (const line of lines) {
        const recQty = dec(line.receivedQuantity);
        const dmgQty = dec(line.damagedQuantity ?? 0);
        if (recQty.lt(0) || dmgQty.lt(0) || (recQty.isZero() && dmgQty.isZero())) {
          throw new BadRequestError('Received or damaged quantity must be greater than zero');
        }

        const poItem = line.orderItem;
        if (poItem) {
          // Damaged pieces go back, so they stay open on the order.
          const remaining = dec(poItem.orderedQuantity).minus(dec(poItem.receivedQuantity));
          if (recQty.gt(remaining)) {
            throw new BadRequestError(
              `Receipt quantity (${recQty.toFixed(2)}) exceeds PO remaining (${remaining.toFixed(2)}) for ${poItem.productNameSnapshot}`,
            );
          }
          poItem.receivedQuantity = round4(dec(poItem.receivedQuantity).plus(recQty));
          await tx
            .update(purchaseOrderItems)
            .set({ receivedQuantity: poItem.receivedQuantity })
            .where(and(eq(purchaseOrderItems.organizationId, organizationId), eq(purchaseOrderItems.id, poItem.id)));
        }

        let batchId: string | null = null;
        if (recQty.gt(0)) {
          ({ batchId } = await this.inventoryService.receiveInTx(tx, {
            organizationId,
            productId: line.productId,
            variantId: line.variantId ?? null,
            batchNumber: line.batchNumber,
            manufacturingDate: line.manufacturingDate,
            expiryDate: line.expiryDate,
            warehouseId,
            movementType: 'purchase_received',
            quantity: recQty,
            unitCost: costs.get(line)!,
            referenceType: 'goods_receipt',
            referenceId: grn.id,
            referenceNumber: grn.grnNumber,
            remarks: `Goods receipt ${grnNumber}${dmgQty.gt(0) ? ' (damaged goods sent back)' : ''}`,
            userId,
          }));
        }

        const [grnItem] = await tx
          .insert(goodsReceiptItems)
          .values({
            organizationId,
            goodsReceiptId: grn.id,
            purchaseOrderItemId: poItem?.id ?? null,
            productId: line.productId,
            variantId: line.variantId ?? null,
            receivedQuantity: roundStock(recQty),
            damagedQuantity: roundStock(dmgQty),
            unitCost: round4(line.unitCost),
            batchNumber: line.batchNumber || null,
            manufacturingDate: line.manufacturingDate || null,
            expiryDate: line.expiryDate || null,
          })
          .returning();
        insertedItems.push({ ...grnItem, batchId, gst: deliveryGst(supplier, poItem) });
      }

      if (poRow) {
        const refreshedPoItems = await tx
          .select()
          .from(purchaseOrderItems)
          .where(and(eq(purchaseOrderItems.organizationId, organizationId), eq(purchaseOrderItems.purchaseOrderId, poRow.id)));

        const allReceived = refreshedPoItems.every((i) =>
          dec(i.receivedQuantity).gte(dec(i.orderedQuantity)),
        );
        const anyReceived = refreshedPoItems.some((i) => dec(i.receivedQuantity).gt(0));
        await tx
          .update(purchaseOrders)
          .set({
            status: allReceived ? 'received' : anyReceived ? 'partially_received' : poRow.status,
            updatedAt: new Date(),
          })
          .where(and(eq(purchaseOrders.organizationId, organizationId), eq(purchaseOrders.id, poRow.id)));
      }

      let linkedBill = null;
      if (input.createPurchaseBill) {
        const billItems = insertedItems
          .filter((i) => Number(i.receivedQuantity) > 0)
          .map((i) => ({
            productId: i.productId,
            variantId: i.variantId,
            batchId: i.batchId,
            batchNumber: i.batchNumber,
            manufacturingDate: i.manufacturingDate,
            expiryDate: i.expiryDate,
            quantity: Number(i.receivedQuantity),
            unitCost: Number(i.unitCost),
            ...i.gst,
          }));

        if (billItems.length > 0) {
          const billRes = await this.purchaseService.createPurchaseInTx(
            tx,
            organizationId,
            userId,
            {
              supplierId: supplier.id,
              warehouseId,
              purchaseOrderId: poRow?.id ?? null,
              goodsReceiptId: grn.id,
              supplierInvoiceNumber: input.supplierInvoiceNumber,
              purchaseDate: receiptDate,
              receiveImmediately: true,
              skipStockReceipt: true,
              notes: `Bill for the delivery ${grnNumber}`,
              items: billItems,
            },
          );
          linkedBill = billRes.purchase;
        }
      }

      await writeAuditLog(tx, {
        organizationId,
        userId,
        action: 'goods_receipt.created',
        entityType: 'goods_receipt',
        entityId: grn.id,
        metadata: { grnNumber, purchaseOrderId: poRow?.id ?? null },
      });

      return { goodsReceipt: grn, items: insertedItems, linkedBill };
    });
  }

  async createBillFromGrn(
    organizationId: string,
    userId: string,
    grnId: string,
    input?: { supplierInvoiceNumber?: string; supplierInvoiceDate?: string; dueDate?: string },
  ) {
    return this.dbProvider.withTenant(organizationId, async (tx) => {
      const [grn] = await tx
        .select()
        .from(goodsReceipts)
        .where(and(eq(goodsReceipts.id, grnId), eq(goodsReceipts.organizationId, organizationId)))
        .limit(1);
      if (!grn) throw new NotFoundError('Goods receipt not found');

      const [existingBill] = await tx
        .select({ id: purchases.id })
        .from(purchases)
        .where(liveBillOf(organizationId, grnId))
        .limit(1);
      if (existingBill) {
        throw new ConflictError('A purchase bill has already been created for this goods receipt');
      }

      const [supplier] = await tx
        .select()
        .from(suppliers)
        .where(and(eq(suppliers.id, grn.supplierId), eq(suppliers.organizationId, organizationId)))
        .limit(1);
      const grnItems = await tx
        .select({
          item: goodsReceiptItems,
          batchId: productBatches.id,
          orderTaxRate: purchaseOrderItems.taxRate,
        })
        .from(goodsReceiptItems)
        .leftJoin(purchaseOrderItems, eq(purchaseOrderItems.id, goodsReceiptItems.purchaseOrderItemId))
        .leftJoin(
          productBatches,
          and(
            eq(productBatches.organizationId, organizationId),
            eq(productBatches.warehouseId, grn.warehouseId),
            eq(productBatches.productId, goodsReceiptItems.productId),
            or(
              eq(productBatches.variantId, goodsReceiptItems.variantId),
              and(isNull(productBatches.variantId), isNull(goodsReceiptItems.variantId)),
            ),
            eq(
              productBatches.batchNumber,
              sql`COALESCE(${goodsReceiptItems.batchNumber}, 'EXP-' || ${goodsReceiptItems.expiryDate})`,
            ),
          ),
        )
        .where(and(eq(goodsReceiptItems.organizationId, organizationId), eq(goodsReceiptItems.goodsReceiptId, grnId)));

      const billItems = grnItems
        .filter(({ item }) => Number(item.receivedQuantity) > 0)
        .map(({ item: i, batchId, orderTaxRate }) => ({
          productId: i.productId,
          variantId: i.variantId,
          batchId,
          batchNumber: i.batchNumber,
          manufacturingDate: i.manufacturingDate,
          expiryDate: i.expiryDate,
          quantity: Number(i.receivedQuantity),
          unitCost: Number(i.unitCost),
          ...deliveryGst(supplier, orderTaxRate ? { taxRate: orderTaxRate } : undefined),
        }));

      if (!billItems.length) {
        throw new BadRequestError('No received quantity available to bill on this GRN');
      }

      return this.purchaseService.createPurchaseInTx(tx, organizationId, userId, {
        supplierId: grn.supplierId,
        warehouseId: grn.warehouseId,
        purchaseOrderId: grn.purchaseOrderId,
        goodsReceiptId: grn.id,
        supplierInvoiceNumber: input?.supplierInvoiceNumber,
        supplierInvoiceDate: input?.supplierInvoiceDate,
        dueDate: input?.dueDate,
        purchaseDate: grn.receiptDate,
        receiveImmediately: true,
        skipStockReceipt: true,
        notes: `Bill for the delivery ${grn.grnNumber}`,
        items: billItems,
      });
    });
  }
}
