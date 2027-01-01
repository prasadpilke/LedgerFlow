import { Decimal } from 'decimal.js';
import { and, asc, desc, eq, inArray, isNull, sql } from 'drizzle-orm';
import {
  approvalRequests,
  productBatches,
  products,
  productVariants,
  stockBalances,
  stockCountItems,
  stockCounts,
  units,
  warehouses,
} from '../../database/schema.js';
import type { AppDb, DatabaseProvider } from '../../providers/interfaces.js';
import { writeAuditLog } from '../../utils/audit.js';
import { BadRequestError, ConflictError, NotFoundError } from '../../utils/errors.js';
import { dec, getFinancialYear, todayIsoDate } from '../../utils/money.js';
import { buildPaginatedResult } from '../../utils/pagination.js';
import { nextSequentialNumber } from '../../utils/sequences.js';
import { roundStock } from '../../utils/stockUnits.js';
import { InventoryService } from '../inventory/inventory.service.js';
import { assertProductQuantities, looseUnits } from '../products/productAccess.js';

/** Stock counts: compares the shelf with the app, and corrects the stock once the count is approved. */
export class StockCountService {
  private readonly inventoryService: InventoryService;

  constructor(private readonly dbProvider: DatabaseProvider) {
    this.inventoryService = new InventoryService(dbProvider);
  }

  async listCounts(
    organizationId: string,
    query: { page: number; limit: number; status?: string },
  ) {
    return this.dbProvider.withTenant(organizationId, async (tx) => {
      const conditions = [eq(stockCounts.organizationId, organizationId)];
      if (query.status) conditions.push(eq(stockCounts.status, query.status));
      const whereClause = and(...conditions);

      const [{ count }] = await tx
        .select({ count: sql<number>`count(*)::int` })
        .from(stockCounts)
        .where(whereClause);

      const rows = await tx
        .select({
          id: stockCounts.id,
          countNumber: stockCounts.countNumber,
          warehouseId: stockCounts.warehouseId,
          warehouseName: warehouses.name,
          status: stockCounts.status,
          notes: stockCounts.notes,
          submittedAt: stockCounts.submittedAt,
          appliedAt: stockCounts.appliedAt,
          createdAt: stockCounts.createdAt,
        })
        .from(stockCounts)
        .innerJoin(warehouses, eq(warehouses.id, stockCounts.warehouseId))
        .where(whereClause)
        .orderBy(desc(stockCounts.createdAt))
        .limit(query.limit)
        .offset((query.page - 1) * query.limit);

      return buildPaginatedResult(rows, count, query.page, query.limit);
    });
  }

  private async getCountByIdInTx(tx: AppDb, organizationId: string, countId: string) {
    const [session] = await tx
      .select({
        id: stockCounts.id,
        countNumber: stockCounts.countNumber,
        warehouseId: stockCounts.warehouseId,
        warehouseName: warehouses.name,
        status: stockCounts.status,
        notes: stockCounts.notes,
        submittedAt: stockCounts.submittedAt,
        appliedAt: stockCounts.appliedAt,
        createdAt: stockCounts.createdAt,
      })
      .from(stockCounts)
      .innerJoin(warehouses, eq(warehouses.id, stockCounts.warehouseId))
      .where(and(eq(stockCounts.id, countId), eq(stockCounts.organizationId, organizationId)))
      .limit(1);

    if (!session) throw new NotFoundError('Stock count session not found');

    const items = await tx
      .select({
        id: stockCountItems.id,
        productId: stockCountItems.productId,
        productName: products.name,
        sku: products.sku,
        unitShortName: units.shortName,
        looseUnitShortName: looseUnits.shortName,
        piecesPerUnit: products.piecesPerUnit,
        trackBatches: products.trackBatches,
        batchNumber: productBatches.batchNumber,
        expiryDate: productBatches.expiryDate,
        variantId: stockCountItems.variantId,
        variantName: productVariants.name,
        expectedQuantity: stockCountItems.expectedQuantity,
        physicalQuantity: stockCountItems.physicalQuantity,
        varianceQuantity: stockCountItems.varianceQuantity,
        remarks: stockCountItems.remarks,
      })
      .from(stockCountItems)
      .innerJoin(products, eq(products.id, stockCountItems.productId))
      .innerJoin(units, eq(units.id, products.unitId))
      .leftJoin(looseUnits, eq(looseUnits.id, products.looseUnitId))
      .leftJoin(productBatches, eq(productBatches.id, stockCountItems.batchId))
      .leftJoin(productVariants, eq(productVariants.id, stockCountItems.variantId))
      .where(and(eq(stockCountItems.organizationId, organizationId), eq(stockCountItems.stockCountId, countId)))
      .orderBy(
        asc(products.name),
        sql`${productVariants.name} ASC NULLS FIRST`,
        asc(productBatches.expiryDate),
      );

    return { ...session, items };
  }

  async getCountById(organizationId: string, countId: string) {
    return this.dbProvider.withTenant(organizationId, (tx) =>
      this.getCountByIdInTx(tx, organizationId, countId),
    );
  }

  async createCountSession(
    organizationId: string,
    userId: string,
    input: {
      warehouseId: string;
      notes?: string;
      productIds?: string[];
    },
  ) {
    return this.dbProvider.withTenant(organizationId, async (tx) => {
      const [wh] = await tx
        .select()
        .from(warehouses)
        .where(
          and(
            eq(warehouses.id, input.warehouseId),
            eq(warehouses.organizationId, organizationId),
            eq(warehouses.isActive, true),
          ),
        )
        .limit(1);
      if (!wh) throw new NotFoundError('Warehouse not found');

      const prodConditions = [
        eq(products.isService, false),
        eq(products.organizationId, organizationId),
        eq(products.status, 'active'),
        isNull(products.deletedAt),
      ];
      if (input.productIds && input.productIds.length > 0) {
        prodConditions.push(inArray(products.id, input.productIds));
      }

      const prodRows = await tx
        .select({
          id: products.id,
          hasVariants: products.hasVariants,
          trackBatches: products.trackBatches,
        })
        .from(products)
        .where(and(...prodConditions));

      if (prodRows.length === 0) {
        throw new BadRequestError('No active products available for stock count');
      }

      const countNumber = await nextSequentialNumber(tx, {
        organizationId,
        sequenceType: 'stock_count',
        financialYear: getFinancialYear(todayIsoDate()),
        prefix: 'CNT',
      });

      const [session] = await tx
        .insert(stockCounts)
        .values({
          organizationId,
          warehouseId: input.warehouseId,
          countNumber,
          status: 'draft',
          notes: input.notes || null,
          createdBy: userId,
        })
        .returning();

      const lines = await this.linesToCount(tx, input.warehouseId, prodRows);
      await tx.insert(stockCountItems).values(
        lines.map((line) => ({
          organizationId,
          stockCountId: session.id,
          productId: line.productId,
          variantId: line.variantId,
          batchId: line.batchId,
          expectedQuantity: roundStock(line.quantity),
          physicalQuantity: null,
          varianceQuantity: '0',
        })),
      );

      await writeAuditLog(tx, {
        organizationId,
        userId,
        action: 'stock_count.created',
        entityType: 'stock_count',
        entityId: session.id,
        metadata: { countNumber, itemCount: lines.length },
      });

      return this.getCountByIdInTx(tx, organizationId, session.id);
    });
  }

  /**
   * What lies in a warehouse, line by line: every variant on its own, and goods with expiry dates
   * batch by batch, with one more line for stock that has no date yet.
   */
  private async linesToCount(
    tx: AppDb,
    warehouseId: string,
    prods: Array<{ id: string; hasVariants: boolean; trackBatches: boolean }>,
  ) {
    const ids = prods.map((p) => p.id);
    const variants = await tx
      .select({ id: productVariants.id, productId: productVariants.productId })
      .from(productVariants)
      .where(and(inArray(productVariants.productId, ids), isNull(productVariants.deletedAt)));
    const balances = await tx
      .select({
        productId: stockBalances.productId,
        variantId: stockBalances.variantId,
        quantity: stockBalances.quantity,
      })
      .from(stockBalances)
      .where(
        and(eq(stockBalances.warehouseId, warehouseId), inArray(stockBalances.productId, ids)),
      );
    const batches = await tx
      .select({
        id: productBatches.id,
        productId: productBatches.productId,
        variantId: productBatches.variantId,
        quantity: productBatches.quantityAvailable,
      })
      .from(productBatches)
      .where(
        and(
          eq(productBatches.warehouseId, warehouseId),
          inArray(productBatches.productId, ids),
          sql`${productBatches.quantityAvailable} > 0`,
        ),
      );

    return prods.flatMap((prod) => {
      const kinds = [
        null,
        ...variants.filter((v) => v.productId === prod.id).map((v) => v.id),
      ].flatMap((variantId) => {
        const mine = (row: { productId: string; variantId: string | null }) =>
          row.productId === prod.id && row.variantId === variantId;
        const quantity = dec(balances.find(mine)?.quantity);
        // A product with variants keeps its stock on them.
        if (variantId === null && prod.hasVariants && quantity.isZero()) return [];
        return [{ variantId, quantity, batches: prod.trackBatches ? batches.filter(mine) : [] }];
      });
      return kinds.flatMap(({ variantId, quantity, batches: own }) => {
        const undated = own.reduce((left, b) => left.minus(dec(b.quantity)), quantity);
        const dated = own.map((b) => ({
          productId: prod.id,
          variantId,
          batchId: b.id as string | null,
          quantity: dec(b.quantity),
        }));
        return dated.length === 0 || undated.abs().gt(0.001)
          ? [...dated, { productId: prod.id, variantId, batchId: null, quantity: undated }]
          : dated;
      });
    });
  }

  /** The stock of counted lines as it is now, by line. Counting takes a while, and sales go on. */
  private async stockNow(
    tx: AppDb,
    warehouseId: string,
    items: Array<typeof stockCountItems.$inferSelect>,
  ): Promise<Map<string, Decimal>> {
    if (items.length === 0) return new Map();
    const prods = await tx
      .select({
        id: products.id,
        hasVariants: products.hasVariants,
        trackBatches: products.trackBatches,
      })
      .from(products)
      .where(inArray(products.id, [...new Set(items.map((i) => i.productId))]));
    const key = (l: { productId: string; variantId: string | null; batchId: string | null }) =>
      `${l.productId}:${l.variantId ?? ''}:${l.batchId ?? ''}`;
    const lines = new Map(
      (await this.linesToCount(tx, warehouseId, prods)).map((l) => [key(l), l.quantity]),
    );
    return new Map(items.map((i) => [i.id, lines.get(key(i)) ?? dec(0)]));
  }

  async updateCountItems(
    organizationId: string,
    userId: string,
    countId: string,
    /** A quantity of null means the line was not counted, so its stock stays as it is. */
    entries: Array<{ itemId: string; countedQuantity: number | null; remarks?: string | null }>,
  ) {
    return this.dbProvider.withTenant(organizationId, async (tx) => {
      const [session] = await tx
        .select()
        .from(stockCounts)
        .where(and(eq(stockCounts.id, countId), eq(stockCounts.organizationId, organizationId)))
        .limit(1)
        .for('update');
      if (!session) throw new NotFoundError('Stock count session not found');
      if (session.status !== 'draft') {
        throw new ConflictError(`Cannot modify entries while count is "${session.status}"`);
      }

      const existingItems = await tx
        .select()
        .from(stockCountItems)
        .where(and(eq(stockCountItems.organizationId, organizationId), eq(stockCountItems.stockCountId, countId)));
      const itemMap = new Map(existingItems.map((i) => [i.id, i]));

      await assertProductQuantities(
        tx,
        organizationId,
        entries.flatMap((entry) => {
          const item = itemMap.get(entry.itemId);
          return item && entry.countedQuantity !== null
            ? [{ productId: item.productId, quantity: entry.countedQuantity }]
            : [];
        }),
        { allowZero: true, pieces: true },
      );

      const now = await this.stockNow(tx, session.warehouseId, existingItems);
      for (const entry of entries) {
        const existing = itemMap.get(entry.itemId);
        if (!existing) continue;
        const counted = entry.countedQuantity === null ? null : roundStock(entry.countedQuantity);
        // A number that was typed earlier is compared with the stock of that moment.
        const changed = counted !== existing.physicalQuantity;
        const expected = changed ? roundStock(now.get(existing.id)!) : existing.expectedQuantity;
        await tx
          .update(stockCountItems)
          .set({
            expectedQuantity: expected,
            physicalQuantity: counted,
            varianceQuantity: counted === null ? '0' : roundStock(dec(counted).minus(dec(expected))),
            remarks: entry.remarks !== undefined ? entry.remarks : existing.remarks,
          })
          .where(and(eq(stockCountItems.organizationId, organizationId), eq(stockCountItems.id, existing.id)));
      }

      await tx
        .update(stockCounts)
        .set({ updatedAt: new Date() })
        .where(and(eq(stockCounts.organizationId, organizationId), eq(stockCounts.id, countId)));

      await writeAuditLog(tx, {
        organizationId,
        userId,
        action: 'stock_count.entries_updated',
        entityType: 'stock_count',
        entityId: countId,
      });

      return this.getCountByIdInTx(tx, organizationId, countId);
    });
  }

  /** Goods on the shelf with an expiry date the app does not know in this place yet. */
  async addFoundGoods(
    organizationId: string,
    userId: string,
    countId: string,
    input: {
      productId: string;
      variantId?: string | null;
      expiryDate: string;
      manufacturingDate?: string;
      batchNumber?: string;
      countedQuantity: number;
    },
  ) {
    return this.dbProvider.withTenant(organizationId, async (tx) => {
      const session = await this.openCount(tx, organizationId, countId);
      await assertProductQuantities(
        tx,
        organizationId,
        [{ productId: input.productId, quantity: input.countedQuantity }],
        { pieces: true },
      );
      const [prod] = await tx
        .select()
        .from(products)
        .where(and(eq(products.id, input.productId), eq(products.organizationId, organizationId)))
        .limit(1);
      if (!prod) throw new NotFoundError('Product not found');
      if (!prod.trackBatches) throw new BadRequestError(`${prod.name} keeps no expiry dates`);
      const batch = await this.inventoryService.createBatchInTx(tx, {
        organizationId,
        productId: input.productId,
        variantId: input.variantId,
        warehouseId: session.warehouseId,
        batchNumber: input.batchNumber,
        manufacturingDate: input.manufacturingDate,
        expiryDate: input.expiryDate,
        costPrice: prod.purchasePrice,
        quantityReceived: 0,
      });
      const [listed] = await tx
        .select({ id: stockCountItems.id })
        .from(stockCountItems)
        .where(
          and(eq(stockCountItems.stockCountId, countId), eq(stockCountItems.batchId, batch.id)),
        )
        .limit(1);
      if (listed) {
        throw new ConflictError(`${prod.name} with this date is on the list already. Count it there`);
      }
      await tx.insert(stockCountItems).values({
        organizationId,
        stockCountId: countId,
        productId: input.productId,
        variantId: input.variantId ?? null,
        batchId: batch.id,
        expectedQuantity: batch.quantityAvailable,
        physicalQuantity: roundStock(input.countedQuantity),
        varianceQuantity: roundStock(dec(input.countedQuantity).minus(dec(batch.quantityAvailable))),
      });
      await writeAuditLog(tx, {
        organizationId,
        userId,
        action: 'stock_count.goods_found',
        entityType: 'stock_count',
        entityId: countId,
      });
      return this.getCountByIdInTx(tx, organizationId, countId);
    });
  }

  /** A count that is still being counted, locked. */
  private async openCount(tx: AppDb, organizationId: string, countId: string) {
    const [session] = await tx
      .select()
      .from(stockCounts)
      .where(and(eq(stockCounts.id, countId), eq(stockCounts.organizationId, organizationId)))
      .limit(1)
      .for('update');
    if (!session) throw new NotFoundError('Stock count session not found');
    if (session.status !== 'draft') {
      throw new ConflictError('This count is not open for counting any more');
    }
    return session;
  }

  /** For a count that was started by mistake. */
  async cancelCount(organizationId: string, userId: string, countId: string) {
    return this.dbProvider.withTenant(organizationId, async (tx) => {
      await this.openCount(tx, organizationId, countId);
      const [updated] = await tx
        .update(stockCounts)
        .set({ status: 'cancelled', updatedAt: new Date() })
        .where(eq(stockCounts.id, countId))
        .returning();
      await writeAuditLog(tx, {
        organizationId,
        userId,
        action: 'stock_count.cancelled',
        entityType: 'stock_count',
        entityId: countId,
      });
      return updated;
    });
  }

  async submitCount(organizationId: string, userId: string, countId: string) {
    return this.dbProvider.withTenant(organizationId, async (tx) => {
      const [session] = await tx
        .select()
        .from(stockCounts)
        .where(and(eq(stockCounts.id, countId), eq(stockCounts.organizationId, organizationId)))
        .limit(1)
        .for('update');
      if (!session) throw new NotFoundError('Stock count session not found');
      if (session.status !== 'draft') {
        throw new ConflictError(`Cannot submit count in "${session.status}" status`);
      }

      const items = await tx
        .select()
        .from(stockCountItems)
        .where(and(eq(stockCountItems.organizationId, organizationId), eq(stockCountItems.stockCountId, countId)));

      const counted = items.filter((i) => i.physicalQuantity !== null);
      if (counted.length === 0) {
        throw new BadRequestError('Count at least one line first. Empty lines stay as they are');
      }
      const different = counted.filter((i) => !dec(i.varianceQuantity ?? 0).isZero()).length;

      await tx
        .update(stockCounts)
        .set({ status: 'submitted', submittedAt: new Date(), updatedAt: new Date() })
        .where(and(eq(stockCounts.organizationId, organizationId), eq(stockCounts.id, countId)));

      await tx.insert(approvalRequests).values({
        organizationId,
        entityType: 'stock_count',
        entityId: countId,
        referenceNumber: session.countNumber,
        requestedAction: 'apply_stock_count',
        requestedBy: userId,
        status: 'pending',
        reason:
          different === 0
            ? 'Everything was counted as expected'
            : `${different} of ${counted.length} counted lines differ from the books`,
        metadata: { countId, countNumber: session.countNumber, warehouseId: session.warehouseId },
      });

      await writeAuditLog(tx, {
        organizationId,
        userId,
        action: 'stock_count.submitted',
        entityType: 'stock_count',
        entityId: countId,
      });

      return this.getCountByIdInTx(tx, organizationId, countId);
    });
  }

  async applyCountInTx(tx: AppDb, organizationId: string, reviewerUserId: string, countId: string) {
    const [session] = await tx
      .select()
      .from(stockCounts)
      .where(and(eq(stockCounts.id, countId), eq(stockCounts.organizationId, organizationId)))
      .limit(1)
      .for('update');
    if (!session) throw new NotFoundError('Stock count session not found');
    if (session.status !== 'submitted') {
      throw new ConflictError(
        session.status === 'draft'
          ? 'This count is still being counted. It can be approved once it is sent'
          : `Stock count already ${session.status}`,
      );
    }

    const items = await tx
      .select()
      .from(stockCountItems)
      .where(and(eq(stockCountItems.organizationId, organizationId), eq(stockCountItems.stockCountId, countId)));

    const now = await this.stockNow(tx, session.warehouseId, items);
    for (const item of items) {
      // What was missing when it was counted can also have been sold since, so never below nothing.
      const variance = Decimal.max(
        dec(item.varianceQuantity ?? 0),
        Decimal.min(0, now.get(item.id)!.negated()),
      );
      if (!variance.isZero()) {
        await this.inventoryService.recordMovementInTx(tx, {
          organizationId,
          productId: item.productId,
          variantId: item.variantId,
          batchId: item.batchId,
          batchSettled: true,
          warehouseId: session.warehouseId,
          movementType: 'stock_count_adjustment',
          quantityDelta: variance,
          referenceType: 'stock_count',
          referenceId: session.id,
          referenceNumber: session.countNumber,
          remarks: `Stock count reconciliation (${session.countNumber})`,
          userId: reviewerUserId,
          allowNegativeOverride: false,
        });
      }
    }

    const [updated] = await tx
      .update(stockCounts)
      .set({
        status: 'applied',
        approvedBy: reviewerUserId,
        appliedAt: new Date(),
        updatedAt: new Date(),
      })
      .where(and(eq(stockCounts.organizationId, organizationId), eq(stockCounts.id, countId)))
      .returning();

    await tx
      .update(approvalRequests)
      .set({
        status: 'approved',
        approverId: reviewerUserId,
        decidedAt: new Date(),
      })
      .where(
        and(
          eq(approvalRequests.organizationId, organizationId),
          eq(approvalRequests.entityType, 'stock_count'),
          eq(approvalRequests.entityId, countId),
          eq(approvalRequests.status, 'pending'),
        ),
      );

    await writeAuditLog(tx, {
      organizationId,
      userId: reviewerUserId,
      action: 'stock_count.approved',
      entityType: 'stock_count',
      entityId: countId,
    });

    return updated;
  }

  async approveAndApplyCount(organizationId: string, reviewerUserId: string, countId: string) {
    return this.dbProvider.withTenant(organizationId, (tx) =>
      this.applyCountInTx(tx, organizationId, reviewerUserId, countId),
    );
  }

  async rejectCount(organizationId: string, reviewerUserId: string, countId: string, notes?: string) {
    return this.dbProvider.withTenant(organizationId, async (tx) => {
      const [session] = await tx
        .select()
        .from(stockCounts)
        .where(and(eq(stockCounts.id, countId), eq(stockCounts.organizationId, organizationId)))
        .limit(1)
        .for('update');
      if (!session) throw new NotFoundError('Stock count session not found');
      if (session.status !== 'submitted') {
        throw new ConflictError(
          session.status === 'draft'
            ? 'This count is still being counted'
            : `Stock count already ${session.status}`,
        );
      }

      const [updated] = await tx
        .update(stockCounts)
        // Back to the people who count, with their numbers kept.
        .set({ status: 'draft', submittedAt: null, updatedAt: new Date() })
        .where(and(eq(stockCounts.organizationId, organizationId), eq(stockCounts.id, countId)))
        .returning();

      await tx
        .update(approvalRequests)
        .set({
          status: 'rejected',
          approverId: reviewerUserId,
          decisionNotes: notes || 'Stock count rejected',
          decidedAt: new Date(),
        })
        .where(
          and(
            eq(approvalRequests.organizationId, organizationId),
            eq(approvalRequests.entityType, 'stock_count'),
            eq(approvalRequests.entityId, countId),
            eq(approvalRequests.status, 'pending'),
          ),
        );

      return updated;
    });
  }
}
