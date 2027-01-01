import { and, asc, desc, eq, ilike, inArray, isNull, ne, or, sql } from 'drizzle-orm';
import type { AnyPgColumn } from 'drizzle-orm/pg-core';
import { Decimal } from 'decimal.js';
import {
  businessInventories,
  notifications,
  organizationSettings,
  organizations,
  productBatches,
  productCategories,
  products,
  productVariants,
  salesReturns,
  stockBalances,
  stockMovements,
  units,
  users,
  warehouses,
} from '../../database/schema.js';
import type { AppDb, DatabaseProvider } from '../../providers/interfaces.js';
import { writeAuditLog } from '../../utils/audit.js';
import { BadRequestError, ConflictError, ForbiddenError, NotFoundError } from '../../utils/errors.js';
import { dec, isoDaysAfter, round2, round4, todayIsoDate } from '../../utils/money.js';
import { indianDay, stockCost } from '../../utils/ledger.js';
import { buildPaginatedResult } from '../../utils/pagination.js';
import { roundStock, settlePieces, stockText } from '../../utils/stockUnits.js';
import {
  accessibleProductFilter,
  assertProductQuantities,
  assertProductsAccessible,
  looseUnits,
} from '../products/productAccess.js';

export type MovementType =
  | 'opening_stock'
  | 'purchase_received'
  | 'sales_dispatched'
  | 'positive_adjustment'
  | 'negative_adjustment'
  | 'customer_return'
  | 'sale_cancelled'
  | 'transfer_out'
  | 'transfer_in'
  | 'purchase_return'
  | 'stock_count_adjustment';

export interface StockChangeInput {
  organizationId: string;
  productId: string;
  variantId?: string | null;
  /**
   * Left out for a product with expiry dates, the batches are chosen here: the one that expires
   * first goes first. `null` with `batchSettled` means stock that has no batch.
   */
  batchId?: string | null;
  batchSettled?: boolean;
  warehouseId: string;
  movementType: MovementType;
  quantityDelta: string | number | Decimal;
  unitCost?: string | number | Decimal | null;
  referenceType?: string;
  referenceId?: string;
  referenceNumber?: string;
  remarks?: string;
  userId: string;
  allowNegativeOverride?: boolean;
}

/** Goods that come in. A product with expiry dates also needs the date, and may have a batch no. */
export interface StockReceiptInput
  extends Omit<StockChangeInput, 'quantityDelta' | 'batchId' | 'batchSettled'> {
  quantity: string | number | Decimal;
  batchNumber?: string | null;
  manufacturingDate?: string | null;
  expiryDate?: string | null;
}

interface StockProduct {
  id: string;
  name: string;
  unit: string;
  looseUnit: string | null;
  piecesPerUnit: number | null;
}

const spoken = (date: string) => date.split('-').reverse().join('/');

/** A batch that came from another warehouse can carry its date behind the number, see `batchInWarehouse`. */
const plainBatchNumber = (batchNumber: string | null) =>
  batchNumber?.replace(/ \(\d{2}\/\d{2}\/\d{4}\)$/, '') ?? null;

/** Refuses dates that can only be a typing mistake, such as the year 0026. */
function checkGoodsDates(
  name: string,
  madeOn: string | null | undefined,
  expiresOn: string | null | undefined,
): void {
  for (const date of [madeOn, expiresOn]) {
    if (date && (date < '2000-01-01' || date > '2100-12-31')) {
      throw new BadRequestError(`Check the date ${spoken(date)} of ${name}`);
    }
  }
  if (madeOn && expiresOn && madeOn > expiresOn) {
    throw new BadRequestError(`${name} cannot expire before the day it was made`);
  }
}

/** Stock without a variant, or of exactly this one. */
const sameVariant = (column: AnyPgColumn, variantId: string | null | undefined) =>
  variantId ? eq(column, variantId) : isNull(column);

/** All stock changes go through here, whatever caused them. It keeps quantity, batches, cost and history in step. */
export class InventoryService {
  constructor(private readonly dbProvider: DatabaseProvider) {}

  async getDefaultWarehouseId(tx: AppDb, organizationId: string): Promise<string> {
    const linkedDefault = await tx
      .select({ id: warehouses.id })
      .from(businessInventories)
      .innerJoin(warehouses, eq(warehouses.id, businessInventories.inventoryId))
      .where(
        and(
          eq(businessInventories.businessId, organizationId),
          eq(businessInventories.isDefault, true),
          eq(warehouses.isActive, true),
        ),
      )
      .limit(1);

    if (linkedDefault.length > 0) return linkedDefault[0].id;

    const anyLinked = await tx
      .select({ id: warehouses.id })
      .from(businessInventories)
      .innerJoin(warehouses, eq(warehouses.id, businessInventories.inventoryId))
      .where(and(eq(businessInventories.businessId, organizationId), eq(warehouses.isActive, true)))
      .orderBy(asc(businessInventories.createdAt))
      .limit(1);

    if (anyLinked.length > 0) return anyLinked[0].id;

    const rows = await tx
      .select({ id: warehouses.id })
      .from(warehouses)
      .where(
        and(
          eq(warehouses.organizationId, organizationId),
          eq(warehouses.isDefault, true),
          eq(warehouses.isActive, true),
        ),
      )
      .limit(1);

    if (rows.length > 0) return rows[0].id;

    const anyWh = await tx
      .select({ id: warehouses.id })
      .from(warehouses)
      .where(and(eq(warehouses.organizationId, organizationId), eq(warehouses.isActive, true)))
      .limit(1);

    if (anyWh.length > 0) return anyWh[0].id;
    throw new BadRequestError('No active inventory or warehouse linked to this business');
  }

  async assertWarehouseAccess(
    tx: AppDb,
    organizationId: string,
    warehouseId: string,
    requiredLevel: 'read' | 'sell' | 'write' = 'read',
  ) {
    const [linked] = await tx
      .select({
        warehouseId: warehouses.id,
        ownerOrgId: warehouses.organizationId,
        isActive: warehouses.isActive,
        accessMode: businessInventories.accessMode,
      })
      .from(businessInventories)
      .innerJoin(warehouses, eq(warehouses.id, businessInventories.inventoryId))
      .where(
        and(
          eq(businessInventories.businessId, organizationId),
          eq(businessInventories.inventoryId, warehouseId),
        ),
      )
      .limit(1);

    if (linked) {
      if (!linked.isActive) {
        throw new BadRequestError('Selected warehouse is inactive');
      }
      if (requiredLevel === 'sell' && linked.accessMode === 'read_only') {
        throw new ForbiddenError('This inventory is linked as read-only for the active business');
      }
      if (requiredLevel === 'write' && linked.accessMode !== 'read_write') {
        throw new ForbiddenError('This inventory does not allow stock additions or adjustments from this business');
      }
      return linked;
    }

    const [owned] = await tx
      .select({
        warehouseId: warehouses.id,
        ownerOrgId: warehouses.organizationId,
        isActive: warehouses.isActive,
      })
      .from(warehouses)
      .where(and(eq(warehouses.id, warehouseId), eq(warehouses.organizationId, organizationId)))
      .limit(1);

    if (!owned) {
      throw new ForbiddenError('Selected warehouse is not linked to the active business');
    }
    if (!owned.isActive) {
      throw new BadRequestError('Selected warehouse is inactive');
    }
    return { ...owned, accessMode: 'read_write' as const };
  }

  /**
   * Warehouses a sale may draw from. The business's own warehouse stands alone; a shared one is
   * backed by the Main Warehouse, so both linked inventories can be sold together.
   */
  async getSellableWarehouseIds(
    tx: AppDb,
    organizationId: string,
    warehouseId: string,
  ): Promise<string[]> {
    const linked = await tx
      .select({
        id: warehouses.id,
        ownerOrgId: warehouses.organizationId,
        accessMode: businessInventories.accessMode,
      })
      .from(businessInventories)
      .innerJoin(warehouses, eq(warehouses.id, businessInventories.inventoryId))
      .where(and(eq(businessInventories.businessId, organizationId), eq(warehouses.isActive, true)))
      .orderBy(desc(businessInventories.isDefault), asc(businessInventories.createdAt));

    const selected = linked.find((w) => w.id === warehouseId);
    if (!selected || selected.ownerOrgId === organizationId) return [warehouseId];
    const main = linked.find(
      (w) => w.ownerOrgId === organizationId && w.accessMode !== 'read_only',
    );
    return main ? [warehouseId, main.id] : [warehouseId];
  }

  /** Deducts a sold quantity from the given warehouses in order, splitting it when needed. */
  async dispatchInTx(
    tx: AppDb,
    warehouseIds: string[],
    input: Omit<StockChangeInput, 'warehouseId' | 'quantityDelta' | 'movementType'> & {
      quantity: string | number | Decimal;
    },
  ): Promise<void> {
    const { quantity, ...movement } = input;
    const { isService } = await this.stockProduct(tx, input.organizationId, input.productId);
    if (isService) return;
    const deduct = (warehouseId: string, qty: Decimal) =>
      this.recordMovementInTx(tx, {
        ...movement,
        warehouseId,
        movementType: 'sales_dispatched',
        quantityDelta: qty.negated(),
      });

    if (warehouseIds.length === 1) {
      await deduct(warehouseIds[0], dec(quantity));
      return;
    }

    if (input.batchId) {
      const [batch] = await tx
        .select({ warehouseId: productBatches.warehouseId })
        .from(productBatches)
        .where(
          and(eq(productBatches.id, input.batchId), inArray(productBatches.warehouseId, warehouseIds)),
        )
        .limit(1);
      if (!batch) throw new NotFoundError('Selected product batch was not found');
      await deduct(batch.warehouseId, dec(quantity));
      return;
    }

    const balances = await tx
      .select({ warehouseId: stockBalances.warehouseId, quantity: stockBalances.quantity })
      .from(stockBalances)
      .where(
        and(
          eq(stockBalances.productId, input.productId),
          sameVariant(stockBalances.variantId, input.variantId),
          inArray(stockBalances.warehouseId, warehouseIds),
        ),
      )
      .orderBy(asc(stockBalances.id))
      .for('update');
    const availableIn = (id: string) =>
      Decimal.max(0, dec(balances.find((b) => b.warehouseId === id)?.quantity));

    let remaining = dec(roundStock(quantity));
    const parts = warehouseIds.map((id) => {
      const take = Decimal.min(availableIn(id), remaining);
      remaining = remaining.minus(take);
      return { id, take };
    });

    if (remaining.gt(0)) {
      const [settings] = await tx
        .select({ allowNegativeStock: organizationSettings.allowNegativeStock })
        .from(organizationSettings)
        .where(eq(organizationSettings.organizationId, input.organizationId))
        .limit(1);
      if (!settings?.allowNegativeStock) {
        const prod = await this.stockProduct(tx, input.organizationId, input.productId);
        throw new ConflictError(
          `Not enough stock of ${prod.name}: ${stockText(dec(quantity).minus(remaining), prod)} in the shared and main warehouses, ${stockText(dec(quantity), prod)} needed`,
        );
      }
      parts[0].take = parts[0].take.plus(remaining);
    }

    for (const part of parts) {
      if (part.take.gt(0)) await deduct(part.id, part.take);
    }
  }

  private async stockProduct(tx: AppDb, organizationId: string, productId: string) {
    const [prod] = await tx
      .select({
        id: products.id,
        organizationId: products.organizationId,
        name: products.name,
        purchasePrice: products.purchasePrice,
        minStockLevel: products.minStockLevel,
        trackBatches: products.trackBatches,
        isService: products.isService,
        unit: units.shortName,
        looseUnit: looseUnits.shortName,
        piecesPerUnit: products.piecesPerUnit,
      })
      .from(products)
      .innerJoin(units, eq(units.id, products.unitId))
      .leftJoin(looseUnits, eq(looseUnits.id, products.looseUnitId))
      .where(and(eq(products.id, productId), accessibleProductFilter(organizationId)))
      .limit(1);
    if (!prod) throw new NotFoundError('Product not found or not accessible in linked inventories');
    return prod;
  }

  /**
   * Atomically updates stock_balances (+ optional batch) and inserts an immutable
   * stock_movements record using row-level locking (FOR UPDATE), maintaining
   * weighted moving average cost on incoming stock. A service has no stock, so nothing is written.
   */
  async recordMovementInTx(
    tx: AppDb,
    input: StockChangeInput,
  ): Promise<typeof stockMovements.$inferSelect | null> {
    const delta = dec(roundStock(input.quantityDelta));
    if (delta.isZero()) {
      throw new BadRequestError('Stock quantity change cannot be zero');
    }

    const variantId = input.variantId ?? null;
    const movementLevel = ['sales_dispatched', 'customer_return', 'sale_cancelled'].includes(
      input.movementType,
    )
      ? 'sell'
      : 'write';
    await this.assertWarehouseAccess(tx, input.organizationId, input.warehouseId, movementLevel);

    const prod = await this.stockProduct(tx, input.organizationId, input.productId);
    if (prod.isService) return null;
    const stockOwnerOrgId = prod.organizationId;
    // Batches only count for products that keep expiry dates.
    const batchId = prod.trackBatches ? (input.batchId ?? null) : null;

    await tx
      .insert(stockBalances)
      .values({
        organizationId: stockOwnerOrgId,
        productId: input.productId,
        variantId,
        warehouseId: input.warehouseId,
        quantity: '0',
        avgCost: '0.0000',
      })
      .onConflictDoNothing();

    const [lockedRow] = await tx
      .select({
        id: stockBalances.id,
        quantity: stockBalances.quantity,
        avgCost: stockBalances.avgCost,
      })
      .from(stockBalances)
      .where(
        and(
          eq(stockBalances.organizationId, stockOwnerOrgId),
          eq(stockBalances.productId, input.productId),
          eq(stockBalances.warehouseId, input.warehouseId),
          sameVariant(stockBalances.variantId, variantId),
        ),
      )
      .limit(1)
      .for('update');
    if (!lockedRow) throw new NotFoundError('Stock balance record not found');

    const [settings] = await tx
      .select({
        allowNegativeStock: organizationSettings.allowNegativeStock,
        blockExpiredSales: organizationSettings.blockExpiredSales,
      })
      .from(organizationSettings)
      .where(eq(organizationSettings.organizationId, input.organizationId))
      .limit(1);

    const previousBalance = dec(lockedRow.quantity);
    const newBalance = settlePieces(previousBalance.plus(delta), prod.piecesPerUnit);
    const mayGoNegative = Boolean(input.allowNegativeOverride || settings?.allowNegativeStock);

    if (delta.lt(0) && newBalance.lt(0) && !mayGoNegative) {
      throw new ConflictError(
        `Not enough stock of ${prod.name}: ${stockText(previousBalance, prod)} there, ${stockText(delta.abs(), prod)} needed`,
      );
    }

    if (prod.trackBatches && !batchId && !input.batchSettled) {
      if (delta.gt(0)) {
        if (['opening_stock', 'purchase_received', 'positive_adjustment'].includes(input.movementType)) {
          throw new BadRequestError(`Enter the expiry date of ${prod.name}`);
        }
      } else {
        const parts = await this.splitOverBatches(tx, {
          prod,
          variantId,
          warehouseId: input.warehouseId,
          stock: previousBalance,
          quantity: delta.abs(),
          mayGoNegative,
          // Expired goods are not sold, unless that batch is chosen by hand. They may be moved.
          expired:
            input.movementType === 'transfer_out'
              ? 'last'
              : input.movementType === 'sales_dispatched' && settings?.blockExpiredSales
                ? 'keep'
                : 'first',
        });
        let last: typeof stockMovements.$inferSelect | null = null;
        for (const part of parts) {
          last = await this.recordMovementInTx(tx, {
            ...input,
            batchId: part.batchId,
            batchSettled: true,
            quantityDelta: part.quantity.negated(),
          });
        }
        return last;
      }
    }

    const prevAvgCost = Number(lockedRow.avgCost) > 0 ? dec(lockedRow.avgCost) : dec(prod.purchasePrice);
    let nextAvgCost = prevAvgCost;
    const incomingCost = input.unitCost !== undefined && input.unitCost !== null ? dec(input.unitCost) : null;

    if (
      delta.gt(0) &&
      incomingCost !== null &&
      incomingCost.gte(0) &&
      ['purchase_received', 'opening_stock', 'positive_adjustment', 'transfer_in'].includes(
        input.movementType,
      )
    ) {
      const effectivePrevQty = previousBalance.gt(0) ? previousBalance : dec(0);
      const totalQty = effectivePrevQty.plus(delta);
      if (totalQty.gt(0)) {
        nextAvgCost = effectivePrevQty.times(prevAvgCost).plus(delta.times(incomingCost)).div(totalQty);
      } else {
        nextAvgCost = incomingCost;
      }
    }
    // Goods sent back take out what they cost, so the rest is worth what it cost.
    if (input.movementType === 'purchase_return' && incomingCost !== null && newBalance.gt(0)) {
      const rest = previousBalance.times(prevAvgCost).plus(delta.times(incomingCost));
      if (rest.gt(0)) nextAvgCost = rest.div(newBalance);
    }

    if (batchId) {
      const [batch] = await tx
        .select()
        .from(productBatches)
        .where(
          and(
            eq(productBatches.id, batchId),
            eq(productBatches.warehouseId, input.warehouseId),
            eq(productBatches.productId, input.productId),
            sameVariant(productBatches.variantId, variantId),
          ),
        )
        .limit(1)
        .for('update');
      if (!batch) throw new NotFoundError(`That batch of ${prod.name} is not in this warehouse`);

      if (
        input.movementType === 'sales_dispatched' &&
        settings?.blockExpiredSales &&
        batch.expiryDate &&
        batch.expiryDate < todayIsoDate()
      ) {
        throw new ConflictError(
          `Batch ${batch.batchNumber} of ${prod.name} expired on ${batch.expiryDate}, so it cannot be sold`,
        );
      }

      const left = settlePieces(dec(batch.quantityAvailable).plus(delta), prod.piecesPerUnit);
      if (left.lt(0)) {
        throw new ConflictError(
          `Batch ${batch.batchNumber} of ${prod.name} has only ${stockText(batch.quantityAvailable, prod)} left`,
        );
      }

      await tx
        .update(productBatches)
        .set({ quantityAvailable: roundStock(left), updatedAt: new Date() })
        .where(eq(productBatches.id, batch.id));
    }

    await tx
      .update(stockBalances)
      .set({
        quantity: roundStock(newBalance),
        avgCost: round4(nextAvgCost),
        updatedAt: new Date(),
      })
      .where(eq(stockBalances.id, lockedRow.id));

    const [movement] = await tx
      .insert(stockMovements)
      .values({
        organizationId: input.organizationId,
        businessId: input.organizationId,
        productId: input.productId,
        variantId,
        batchId,
        warehouseId: input.warehouseId,
        movementType: input.movementType,
        quantityChange: roundStock(delta),
        previousBalance: roundStock(previousBalance),
        newBalance: roundStock(newBalance),
        unitCostSnapshot: round4(incomingCost ?? prevAvgCost),
        referenceType: input.referenceType ?? null,
        referenceId: input.referenceId ?? null,
        referenceNumber: input.referenceNumber ?? null,
        remarks: input.remarks ?? null,
        createdBy: input.userId,
      })
      .returning();

    if (delta.lt(0)) await this.warnWhenLow(tx, input.organizationId, prod);

    return movement;
  }

  /**
   * Which batches an outgoing quantity comes from. Stock without a date is older than the expiry
   * dates of this product, so it goes first; then the batch that expires first.
   */
  private async splitOverBatches(
    tx: AppDb,
    out: {
      prod: StockProduct;
      variantId: string | null;
      warehouseId: string;
      stock: Decimal;
      quantity: Decimal;
      mayGoNegative: boolean;
      expired: 'first' | 'last' | 'keep';
    },
  ): Promise<Array<{ batchId: string | null; quantity: Decimal }>> {
    const { prod } = out;
    const settle = (quantity: Decimal) => settlePieces(quantity, prod.piecesPerUnit);
    const batches = await tx
      .select({
        id: productBatches.id,
        expiryDate: productBatches.expiryDate,
        available: productBatches.quantityAvailable,
      })
      .from(productBatches)
      .where(
        and(
          eq(productBatches.productId, prod.id),
          eq(productBatches.warehouseId, out.warehouseId),
          sameVariant(productBatches.variantId, out.variantId),
          sql`${productBatches.quantityAvailable} > 0`,
        ),
      )
      .orderBy(sql`${productBatches.expiryDate} ASC NULLS LAST`, asc(productBatches.createdAt))
      .for('update');

    const today = todayIsoDate();
    const inBatches = batches.reduce((sum, b) => sum.plus(dec(b.available)), dec(0));
    const isPast = (b: (typeof batches)[number]) => Boolean(b.expiryDate && b.expiryDate < today);
    const good = batches.filter((b) => !isPast(b));
    const past = batches.filter(isPast);
    const usable =
      out.expired === 'first' ? batches : out.expired === 'last' ? [...good, ...past] : good;

    let left = out.quantity;
    const parts: Array<{ batchId: string | null; quantity: Decimal }> = [];
    for (const source of [
      { id: null, available: settle(out.stock.minus(inBatches)) },
      ...usable.map((b) => ({ id: b.id, available: dec(b.available) })),
    ]) {
      const take = Decimal.min(source.available, left);
      if (take.lte(0)) continue;
      parts.push({ batchId: source.id, quantity: take });
      left = settle(left.minus(take));
    }

    if (left.gt(0)) {
      if (!out.mayGoNegative) {
        throw new ConflictError(
          `Only ${stockText(out.quantity.minus(left), prod)} of ${prod.name} has not expired, ${stockText(out.quantity, prod)} needed`,
        );
      }
      const loose = parts.find((p) => p.batchId === null);
      if (loose) loose.quantity = loose.quantity.plus(left);
      else parts.push({ batchId: null, quantity: left });
    }
    return parts;
  }

  /**
   * One notice per product while all its stock together is at or below the reorder level. A level
   * of 0 means: do not warn.
   */
  private async warnWhenLow(
    tx: AppDb,
    organizationId: string,
    prod: StockProduct & { minStockLevel: string },
  ): Promise<void> {
    if (dec(prod.minStockLevel).lte(0)) return;
    const [{ total }] = await tx
      .select({ total: sql<string>`COALESCE(SUM(${stockBalances.quantity}), 0)` })
      .from(stockBalances)
      .innerJoin(
        businessInventories,
        and(
          eq(businessInventories.inventoryId, stockBalances.warehouseId),
          eq(businessInventories.businessId, organizationId),
        ),
      )
      .where(eq(stockBalances.productId, prod.id));
    if (dec(total).gt(dec(prod.minStockLevel))) return;

    const empty = dec(total).lte(0);
    const eventType = empty ? 'out_of_stock' : 'low_stock';
    const dedupeKey = `${eventType}:${prod.id}`;
    const [open] = await tx
      .select({ id: notifications.id })
      .from(notifications)
      .where(
        and(
          eq(notifications.organizationId, organizationId),
          eq(notifications.dedupeKey, dedupeKey),
        ),
      )
      .limit(1);
    if (open) return;

    await tx.insert(notifications).values({
      organizationId,
      eventType,
      dedupeKey,
      title: empty ? `${prod.name} is out of stock` : `${prod.name} is running low`,
      message: empty
        ? 'Nothing is left. Order more to keep selling it.'
        : `${stockText(total, prod)} left. You asked to be warned at ${stockText(prod.minStockLevel, prod)}.`,
      entityType: 'product',
      entityId: prod.id,
    });
  }

  /** What one unit is worth now: the average of the stock that lies there, or the purchase price. */
  async costNow(
    tx: AppDb,
    productId: string,
    variantId: string | null | undefined,
    warehouseId: string,
  ): Promise<string> {
    const [row] = await tx
      .select({
        avgCost: stockBalances.avgCost,
        quantity: stockBalances.quantity,
        variantPrice: productVariants.purchasePrice,
        price: products.purchasePrice,
      })
      .from(products)
      .leftJoin(productVariants, variantId ? eq(productVariants.id, variantId) : sql`FALSE`)
      .leftJoin(
        stockBalances,
        and(
          eq(stockBalances.productId, products.id),
          eq(stockBalances.warehouseId, warehouseId),
          sameVariant(stockBalances.variantId, variantId),
        ),
      )
      .where(eq(products.id, productId))
      .limit(1);
    if (Number(row?.quantity) > 0 && Number(row?.avgCost) > 0) return row!.avgCost!;
    return Number(row?.variantPrice) > 0 ? row!.variantPrice! : (row?.price ?? '0');
  }

  /** Adds goods to stock, into their batch when the product keeps expiry dates. */
  async receiveInTx(tx: AppDb, input: StockReceiptInput) {
    const { quantity, batchNumber, manufacturingDate, expiryDate, ...movement } = input;
    const prod = await this.stockProduct(tx, input.organizationId, input.productId);
    if (prod.isService) return { movement: null, batchId: null };
    let batchId: string | null = null;
    if (prod.trackBatches) {
      if (!expiryDate) throw new BadRequestError(`Enter the expiry date of ${prod.name}`);
      const batch = await this.createBatchInTx(tx, {
        organizationId: input.organizationId,
        productId: input.productId,
        variantId: input.variantId,
        warehouseId: input.warehouseId,
        batchNumber,
        manufacturingDate,
        expiryDate,
        costPrice: input.unitCost ?? prod.purchasePrice,
        quantityReceived: quantity,
      });
      batchId = batch.id;
    }
    const record = await this.recordMovementInTx(tx, {
      ...movement,
      batchId,
      quantityDelta: dec(quantity),
    });
    return { movement: record, batchId };
  }

  /**
   * Gives an expiry date to goods that are in stock already but have none yet. The stock itself
   * stays the same.
   */
  async dateStockInTx(
    tx: AppDb,
    input: {
      organizationId: string;
      productId: string;
      variantId?: string | null;
      warehouseId: string;
      batchNumber?: string | null;
      manufacturingDate?: string | null;
      expiryDate: string;
      costPrice: string | number | Decimal;
      /** Left out, everything without a date gets this one. */
      quantity?: string | number | Decimal;
    },
  ) {
    const prod = await this.stockProduct(tx, input.organizationId, input.productId);
    const [balance] = await tx
      .select({ quantity: stockBalances.quantity })
      .from(stockBalances)
      .where(
        and(
          eq(stockBalances.productId, input.productId),
          eq(stockBalances.warehouseId, input.warehouseId),
          sameVariant(stockBalances.variantId, input.variantId),
        ),
      )
      .for('update');
    const [{ dated }] = await tx
      .select({ dated: sql<string>`COALESCE(SUM(${productBatches.quantityAvailable}), 0)` })
      .from(productBatches)
      .where(
        and(
          eq(productBatches.productId, input.productId),
          eq(productBatches.warehouseId, input.warehouseId),
          sameVariant(productBatches.variantId, input.variantId),
        ),
      );
    const undated = Decimal.max(
      0,
      settlePieces(dec(balance?.quantity).minus(dec(dated)), prod.piecesPerUnit),
    );
    const quantity = input.quantity === undefined ? undated : dec(roundStock(input.quantity));
    if (quantity.isZero()) return null;
    if (settlePieces(undated.minus(quantity), prod.piecesPerUnit).lt(0)) {
      throw new ConflictError(
        `Only ${stockText(undated, prod)} of ${prod.name} in this warehouse has no expiry date yet`,
      );
    }
    const batch = await this.createBatchInTx(tx, { ...input, quantityReceived: quantity });
    const [updated] = await tx
      .update(productBatches)
      .set({
        quantityAvailable: roundStock(
          settlePieces(dec(batch.quantityAvailable).plus(quantity), prod.piecesPerUnit),
        ),
      })
      .where(eq(productBatches.id, batch.id))
      .returning();
    return updated;
  }

  /** Expired goods in these warehouses, when they may not be sold. Keyed by product and variant. */
  async unsellableStock(
    tx: AppDb,
    organizationId: string,
    productIds: string[],
    warehouseIds: string[],
  ): Promise<Map<string, Decimal>> {
    if (productIds.length === 0) return new Map();
    const [settings] = await tx
      .select({ blockExpiredSales: organizationSettings.blockExpiredSales })
      .from(organizationSettings)
      .where(eq(organizationSettings.organizationId, organizationId))
      .limit(1);
    if (!settings?.blockExpiredSales) return new Map();
    const rows = await tx
      .select({
        productId: productBatches.productId,
        variantId: productBatches.variantId,
        expired: sql<string>`SUM(${productBatches.quantityAvailable})`,
      })
      .from(productBatches)
      .innerJoin(products, eq(products.id, productBatches.productId))
      .where(
        and(
          eq(products.trackBatches, true),
          inArray(productBatches.productId, productIds),
          inArray(productBatches.warehouseId, warehouseIds),
          sql`${productBatches.expiryDate} < ${todayIsoDate()}`,
        ),
      )
      .groupBy(productBatches.productId, productBatches.variantId);
    return new Map(rows.map((r) => [`${r.productId}:${r.variantId ?? ''}`, dec(r.expired)]));
  }

  /** The same batch in another warehouse, made when goods of it arrive there. */
  private async batchInWarehouse(
    tx: AppDb,
    organizationId: string,
    batchId: string,
    warehouseId: string,
    quantity: Decimal,
  ): Promise<string> {
    const [batch] = await tx
      .select()
      .from(productBatches)
      .where(eq(productBatches.id, batchId))
      .limit(1);
    if (!batch) throw new NotFoundError('Selected product batch was not found');
    if (batch.warehouseId === warehouseId) return batch.id;
    // The same number can stand on other goods there. Those keep their date, and these get their own.
    const [other] = await tx
      .select({ expiryDate: productBatches.expiryDate })
      .from(productBatches)
      .where(
        and(
          eq(productBatches.productId, batch.productId),
          eq(productBatches.warehouseId, warehouseId),
          sameVariant(productBatches.variantId, batch.variantId),
          eq(productBatches.batchNumber, batch.batchNumber),
        ),
      )
      .limit(1);
    const clash = other?.expiryDate && batch.expiryDate && other.expiryDate !== batch.expiryDate;
    const there = await this.createBatchInTx(tx, {
      organizationId,
      productId: batch.productId,
      variantId: batch.variantId,
      warehouseId,
      batchNumber: clash
        ? `${plainBatchNumber(batch.batchNumber)} (${spoken(batch.expiryDate!)})`
        : batch.batchNumber,
      manufacturingDate: batch.manufacturingDate,
      expiryDate: batch.expiryDate,
      costPrice: batch.costPrice,
      quantityReceived: quantity,
    });
    return there.id;
  }

  /**
   * Puts goods that went out with one document into a warehouse, into the batches they came from:
   * a transfer that arrives, or goods a customer brings back. Returns what went into which batch.
   */
  async putBackInTx(
    tx: AppDb,
    input: Omit<StockChangeInput, 'quantityDelta' | 'batchId' | 'batchSettled'> & {
      quantity: string | number | Decimal;
      /** What went out, one entry per batch, less what is back already. */
      from: Array<{ batchId: string | null; quantity: Decimal }>;
    },
  ): Promise<Array<{ batchId: string | null; quantity: Decimal }>> {
    const { quantity, from, ...movement } = input;
    const prod = await this.stockProduct(tx, input.organizationId, input.productId);
    if (prod.isService) return [];
    const settle = (value: Decimal) => settlePieces(value, prod.piecesPerUnit);
    let left = settle(dec(roundStock(quantity)));
    const parts: Array<{ batchId: string | null; quantity: Decimal }> = [];
    for (const source of from) {
      const take = Decimal.min(source.quantity, left);
      if (take.lte(0)) continue;
      parts.push({ batchId: source.batchId, quantity: take });
      left = settle(left.minus(take));
    }
    if (left.gt(0)) parts.push({ batchId: null, quantity: left });

    const booked: typeof parts = [];
    for (const part of parts) {
      const batchId =
        part.batchId && prod.trackBatches
          ? await this.batchInWarehouse(
              tx,
              input.organizationId,
              part.batchId,
              input.warehouseId,
              part.quantity,
            )
          : null;
      await this.recordMovementInTx(tx, {
        ...movement,
        batchId,
        batchSettled: true,
        quantityDelta: part.quantity,
      });
      booked.push({ batchId, quantity: part.quantity });
    }
    return booked;
  }

  /** What documents took out of stock, one entry per batch, oldest expiry first. */
  async takenOutBy(
    tx: AppDb,
    organizationId: string,
    movementType: 'sales_dispatched' | 'transfer_out',
    referenceId: string,
    line: { productId: string; variantId?: string | null },
  ) {
    const rows = await tx
      .select({
        batchId: stockMovements.batchId,
        batchNumber: productBatches.batchNumber,
        expiryDate: productBatches.expiryDate,
        unitCost: stockMovements.unitCostSnapshot,
        quantity: stockMovements.quantityChange,
      })
      .from(stockMovements)
      .leftJoin(productBatches, eq(productBatches.id, stockMovements.batchId))
      .where(
        and(
          eq(stockMovements.organizationId, organizationId),
          eq(stockMovements.movementType, movementType),
          eq(stockMovements.referenceId, referenceId),
          eq(stockMovements.productId, line.productId),
          sameVariant(stockMovements.variantId, line.variantId),
        ),
      )
      .orderBy(sql`${productBatches.expiryDate} ASC NULLS FIRST`, asc(stockMovements.createdAt));
    return rows.map((row) => ({ ...row, quantity: dec(row.quantity).negated() }));
  }

  /** What a sale took out and customers have not brought back yet, one entry per batch. */
  async notReturnedYet(
    tx: AppDb,
    organizationId: string,
    invoice: { id: string; parentInvoiceId: string | null },
    line: { productId: string; variantId?: string | null },
  ): Promise<Array<{ batchId: string | null; quantity: Decimal }>> {
    let taken = await this.takenOutBy(tx, organizationId, 'sales_dispatched', invoice.id, line);
    // Goods billed after a delivery challan left with that challan.
    if (taken.length === 0 && invoice.parentInvoiceId) {
      taken = await this.takenOutBy(
        tx,
        organizationId,
        'sales_dispatched',
        invoice.parentInvoiceId,
        line,
      );
    }
    const back = await tx
      .select({ batchNumber: productBatches.batchNumber, quantity: stockMovements.quantityChange })
      .from(stockMovements)
      .innerJoin(salesReturns, eq(salesReturns.id, stockMovements.referenceId))
      .leftJoin(productBatches, eq(productBatches.id, stockMovements.batchId))
      .where(
        and(
          eq(stockMovements.organizationId, organizationId),
          eq(stockMovements.movementType, 'customer_return'),
          eq(salesReturns.salesInvoiceId, invoice.id),
          eq(stockMovements.productId, line.productId),
          sameVariant(stockMovements.variantId, line.variantId),
        ),
      );
    // A returned batch can lie in another warehouse, so it is matched by its number.
    const returned = new Map<string | null, Decimal>();
    for (const row of back) {
      const key = plainBatchNumber(row.batchNumber);
      returned.set(key, (returned.get(key) ?? dec(0)).plus(dec(row.quantity)));
    }
    return taken.map((row) => {
      const key = plainBatchNumber(row.batchNumber);
      const already = Decimal.min(returned.get(key) ?? dec(0), row.quantity);
      returned.set(key, (returned.get(key) ?? dec(0)).minus(already));
      return { batchId: row.batchId, quantity: row.quantity.minus(already) };
    });
  }

  async listInventory(
    organizationId: string,
    query: { page: number; limit: number; search?: string; lowStockOnly?: boolean; warehouseId?: string },
  ) {
    return this.dbProvider.withTenant(organizationId, async (tx) => {
      const stockAgg = tx
        .select({
          productId: stockBalances.productId,
          totalQty: sql<string>`COALESCE(SUM(${stockBalances.quantity}), 0)`.as('total_qty'),
          totalValue: sql<string>`COALESCE(SUM(${stockBalances.quantity} * ${stockCost('stock_balances', 'products')}), 0)`.as('total_value'),
        })
        .from(stockBalances)
        .innerJoin(products, eq(products.id, stockBalances.productId))
        .innerJoin(
          businessInventories,
          and(
            eq(businessInventories.inventoryId, stockBalances.warehouseId),
            eq(businessInventories.businessId, organizationId),
          ),
        )
        .where(query.warehouseId ? eq(stockBalances.warehouseId, query.warehouseId) : undefined)
        .groupBy(stockBalances.productId)
        .as('stock_agg');

      const conditions = [
        or(
          eq(products.organizationId, organizationId),
          sql`EXISTS (
            SELECT 1 FROM stock_balances sb
            INNER JOIN business_inventories bi ON bi.inventory_id = sb.warehouse_id
            WHERE sb.product_id = ${products.id} AND bi.business_id = ${organizationId}
          )`,
        )!,
        isNull(products.deletedAt),
        eq(products.status, 'active'),
        eq(products.isService, false),
      ];
      const isLow = sql<boolean>`(${products.minStockLevel} > 0 AND COALESCE(${stockAgg.totalQty}, 0) <= ${products.minStockLevel})`;
      // Goods between two warehouses are in neither, and still belong to the business.
      const onTheWay = (what: 'quantity' | 'value') =>
        query.warehouseId
          ? sql`0`
          : sql`COALESCE((
              SELECT -SUM(m.quantity_change ${what === 'value' ? sql`* COALESCE(m.unit_cost_snapshot, 0)` : sql``})
              FROM stock_movements m
              INNER JOIN stock_transfers t ON t.id = m.reference_id
              WHERE m.movement_type = 'transfer_out' AND m.product_id = products.id
                AND t.organization_id = ${organizationId} AND t.status IN ('in_transit', 'dispatched')
            ), 0)`;

      if (query.search) {
        const pattern = `%${query.search}%`;
        conditions.push(
          or(
            ilike(products.name, pattern),
            ilike(products.sku, pattern),
            ilike(products.barcode, pattern),
            ilike(products.hsnSac, pattern),
          )!,
        );
      }

      if (query.lowStockOnly) {
        conditions.push(isLow);
      }

      const whereClause = and(...conditions);

      const [{ count }] = await tx
        .select({ count: sql<number>`count(*)::int` })
        .from(products)
        .leftJoin(stockAgg, eq(stockAgg.productId, products.id))
        .where(whereClause);

      const rows = await tx
        .select({
          productId: products.id,
          name: products.name,
          sku: products.sku,
          barcode: products.barcode,
          hsnSac: products.hsnSac,
          categoryName: productCategories.name,
          unitShortName: units.shortName,
          looseUnitShortName: looseUnits.shortName,
          piecesPerUnit: products.piecesPerUnit,
          purchasePrice: products.purchasePrice,
          sellingPrice: products.sellingPrice,
          minStockLevel: products.minStockLevel,
          trackBatches: products.trackBatches,
          currentStock: sql<string>`COALESCE(${stockAgg.totalQty}, 0)`,
          onTheWay: sql<string>`${onTheWay('quantity')}`,
          avgCost: sql<string>`ROUND((CASE WHEN COALESCE(${stockAgg.totalQty}, 0) > 0 THEN ${stockAgg.totalValue} / ${stockAgg.totalQty} ELSE ${products.purchasePrice} END)::numeric, 4)`,
          stockValue: sql<string>`ROUND((COALESCE(${stockAgg.totalValue}, 0) + ${onTheWay('value')})::numeric, 2)`,
          isLowStock: isLow,
        })
        .from(products)
        .leftJoin(productCategories, eq(productCategories.id, products.categoryId))
        .innerJoin(units, eq(units.id, products.unitId))
        .leftJoin(looseUnits, eq(looseUnits.id, products.looseUnitId))
        .leftJoin(stockAgg, eq(stockAgg.productId, products.id))
        .where(whereClause)
        .orderBy(products.name)
        .limit(query.limit)
        .offset((query.page - 1) * query.limit);

      return buildPaginatedResult(rows, count, query.page, query.limit);
    });
  }

  async listMovements(
    organizationId: string,
    query: {
      page: number;
      limit: number;
      productId?: string;
      warehouseId?: string;
      movementType?: string;
      search?: string;
      from?: string;
      to?: string;
    },
  ) {
    return this.dbProvider.withTenant(organizationId, async (tx) => {
      const conditions = [
        or(
          eq(stockMovements.organizationId, organizationId),
          sql`EXISTS (
            SELECT 1 FROM business_inventories bi
            WHERE bi.inventory_id = ${stockMovements.warehouseId}
              AND bi.business_id = ${organizationId}
          )`,
        )!,
      ];
      if (query.productId) {
        conditions.push(eq(stockMovements.productId, query.productId));
      }
      if (query.warehouseId) {
        conditions.push(eq(stockMovements.warehouseId, query.warehouseId));
      }
      if (query.movementType) {
        conditions.push(eq(stockMovements.movementType, query.movementType));
      }
      const day = indianDay('stock_movements.created_at');
      if (query.from) conditions.push(sql`${day} >= ${query.from}`);
      if (query.to) conditions.push(sql`${day} <= ${query.to}`);
      if (query.search) {
        const pattern = `%${query.search}%`;
        conditions.push(
          or(
            ilike(products.name, pattern),
            ilike(products.sku, pattern),
            ilike(stockMovements.referenceNumber, pattern),
          )!,
        );
      }

      const whereClause = and(...conditions);

      const [{ count }] = await tx
        .select({ count: sql<number>`count(*)::int` })
        .from(stockMovements)
        .innerJoin(products, eq(products.id, stockMovements.productId))
        .where(whereClause);

      const rows = await tx
        .select({
          id: stockMovements.id,
          productId: stockMovements.productId,
          variantId: stockMovements.variantId,
          batchId: stockMovements.batchId,
          warehouseId: stockMovements.warehouseId,
          warehouseName: warehouses.name,
          businessId: sql<string>`COALESCE(${stockMovements.businessId}, ${stockMovements.organizationId})`,
          businessName: organizations.name,
          productName: products.name,
          variantName: productVariants.name,
          sku: sql<string>`COALESCE(${productVariants.sku}, ${products.sku})`,
          unitShortName: units.shortName,
          looseUnitShortName: looseUnits.shortName,
          piecesPerUnit: products.piecesPerUnit,
          batchNumber: productBatches.batchNumber,
          expiryDate: productBatches.expiryDate,
          movementType: stockMovements.movementType,
          quantityChange: stockMovements.quantityChange,
          previousBalance: stockMovements.previousBalance,
          newBalance: stockMovements.newBalance,
          unitCostSnapshot: stockMovements.unitCostSnapshot,
          referenceType: stockMovements.referenceType,
          referenceId: stockMovements.referenceId,
          referenceNumber: stockMovements.referenceNumber,
          remarks: stockMovements.remarks,
          createdByName: users.fullName,
          createdAt: stockMovements.createdAt,
        })
        .from(stockMovements)
        .innerJoin(products, eq(products.id, stockMovements.productId))
        .innerJoin(units, eq(units.id, products.unitId))
        .leftJoin(looseUnits, eq(looseUnits.id, products.looseUnitId))
        .leftJoin(productVariants, eq(productVariants.id, stockMovements.variantId))
        .leftJoin(productBatches, eq(productBatches.id, stockMovements.batchId))
        .innerJoin(warehouses, eq(warehouses.id, stockMovements.warehouseId))
        .leftJoin(
          organizations,
          eq(organizations.id, sql`COALESCE(${stockMovements.businessId}, ${stockMovements.organizationId})`),
        )
        .innerJoin(users, eq(users.id, stockMovements.createdBy))
        .where(whereClause)
        .orderBy(desc(stockMovements.createdAt), desc(stockMovements.seq))
        .limit(query.limit)
        .offset((query.page - 1) * query.limit);

      return buildPaginatedResult(rows, count, query.page, query.limit);
    });
  }

  async adjustStock(
    organizationId: string,
    userId: string,
    input: {
      productId: string;
      warehouseId?: string;
      variantId?: string | null;
      batchId?: string | null;
      adjustmentType: 'positive' | 'negative';
      quantity: number;
      unitCost?: number;
      batchNumber?: string;
      manufacturingDate?: string;
      expiryDate?: string;
      remarks?: string;
    },
  ) {
    return this.dbProvider.withTenant(organizationId, async (tx) => {
      const [prod] = await tx
        .select()
        .from(products)
        .where(
          and(
            eq(products.id, input.productId),
            accessibleProductFilter(organizationId),
            isNull(products.deletedAt),
          ),
        )
        .limit(1);

      if (!prod) {
        throw new NotFoundError('Product not found');
      }
      if (prod.isService) throw new BadRequestError(`${prod.name} is a service, so it has no stock`);
      await assertProductsAccessible(tx, organizationId, [input]);
      await assertProductQuantities(tx, organizationId, [input], { pieces: true });

      const warehouseId = input.warehouseId || (await this.getDefaultWarehouseId(tx, organizationId));
      const change = {
        organizationId,
        productId: input.productId,
        variantId: input.variantId ?? null,
        warehouseId,
        // Found goods are worth what the same goods there are worth.
        unitCost:
          input.adjustmentType === 'positive'
            ? (input.unitCost ?? (await this.costNow(tx, prod.id, input.variantId, warehouseId)))
            : undefined,
        referenceType: 'manual_adjustment',
        remarks: input.remarks || 'Manual stock adjustment',
        userId,
      };
      const movement =
        input.adjustmentType === 'positive' && !input.batchId
          ? (
              await this.receiveInTx(tx, {
                ...change,
                movementType: 'positive_adjustment',
                quantity: input.quantity,
                batchNumber: input.batchNumber,
                manufacturingDate: input.manufacturingDate,
                expiryDate: input.expiryDate,
              })
            ).movement
          : await this.recordMovementInTx(tx, {
              ...change,
              batchId: input.batchId ?? null,
              movementType:
                input.adjustmentType === 'positive' ? 'positive_adjustment' : 'negative_adjustment',
              quantityDelta:
                input.adjustmentType === 'positive'
                  ? dec(input.quantity)
                  : dec(input.quantity).negated(),
            });

      await writeAuditLog(tx, {
        organizationId,
        userId,
        action: 'inventory.adjusted',
        entityType: 'stock_movement',
        entityId: movement!.id,
        metadata: {
          productId: input.productId,
          warehouseId,
          variantId: input.variantId ?? null,
          adjustmentType: input.adjustmentType,
          quantity: input.quantity,
          newBalance: movement!.newBalance,
        },
      });

      return movement;
    });
  }

  async listBatches(
    organizationId: string,
    query: {
      page: number;
      limit: number;
      productId?: string;
      warehouseId?: string;
      nearExpiryDays?: number;
      expiredOnly?: boolean;
      includeEmpty?: boolean;
    },
  ) {
    return this.dbProvider.withTenant(organizationId, async (tx) => {
      const conditions = [
        eq(productBatches.organizationId, organizationId),
        sql`${productBatches.productId} IN (SELECT id FROM products WHERE track_batches)`,
      ];
      if (query.productId) conditions.push(eq(productBatches.productId, query.productId));
      if (query.warehouseId) conditions.push(eq(productBatches.warehouseId, query.warehouseId));
      if (!query.includeEmpty) {
        conditions.push(sql`${productBatches.quantityAvailable} > 0`);
      }

      const today = todayIsoDate();
      if (query.expiredOnly) {
        conditions.push(sql`${productBatches.expiryDate} IS NOT NULL AND ${productBatches.expiryDate} < ${today}`);
      } else if (query.nearExpiryDays !== undefined) {
        const cutoffStr = isoDaysAfter(query.nearExpiryDays);
        conditions.push(
          sql`${productBatches.expiryDate} IS NOT NULL AND ${productBatches.expiryDate} >= ${today} AND ${productBatches.expiryDate} <= ${cutoffStr}`,
        );
      }

      const whereClause = and(...conditions);

      const [{ count }] = await tx
        .select({ count: sql<number>`count(*)::int` })
        .from(productBatches)
        .where(whereClause);

      const rows = await tx
        .select({
          id: productBatches.id,
          productId: productBatches.productId,
          productName: products.name,
          sku: products.sku,
          unitShortName: units.shortName,
          looseUnitShortName: looseUnits.shortName,
          piecesPerUnit: products.piecesPerUnit,
          variantId: productBatches.variantId,
          variantName: productVariants.name,
          warehouseId: productBatches.warehouseId,
          warehouseName: warehouses.name,
          batchNumber: productBatches.batchNumber,
          manufacturingDate: productBatches.manufacturingDate,
          expiryDate: productBatches.expiryDate,
          costPrice: productBatches.costPrice,
          quantityReceived: productBatches.quantityReceived,
          quantityAvailable: productBatches.quantityAvailable,
          stockValue: sql<string>`ROUND((${productBatches.quantityAvailable} * ${productBatches.costPrice})::numeric, 2)`,
          isExpired: sql<boolean>`${productBatches.expiryDate} IS NOT NULL AND ${productBatches.expiryDate} < ${today}`,
          createdAt: productBatches.createdAt,
        })
        .from(productBatches)
        .innerJoin(products, eq(products.id, productBatches.productId))
        .innerJoin(units, eq(units.id, products.unitId))
        .leftJoin(looseUnits, eq(looseUnits.id, products.looseUnitId))
        .innerJoin(warehouses, eq(warehouses.id, productBatches.warehouseId))
        .leftJoin(productVariants, eq(productVariants.id, productBatches.variantId))
        .where(whereClause)
        .orderBy(asc(productBatches.expiryDate), desc(productBatches.createdAt))
        .limit(query.limit)
        .offset((query.page - 1) * query.limit);

      return buildPaginatedResult(rows, count, query.page, query.limit);
    });
  }

  /** Stock of products with expiry dates that has no date yet, by warehouse. */
  async listUndatedStock(organizationId: string) {
    return this.dbProvider.withTenant(organizationId, async (tx) => {
      const undated = sql<string>`${stockBalances.quantity} - COALESCE((
        SELECT SUM(b.quantity_available) FROM product_batches b
        WHERE b.product_id = ${stockBalances.productId}
          AND b.warehouse_id = ${stockBalances.warehouseId}
          AND b.variant_id IS NOT DISTINCT FROM ${stockBalances.variantId}
      ), 0)`;
      return tx
        .select({
          productId: products.id,
          productName: products.name,
          variantId: stockBalances.variantId,
          variantName: productVariants.name,
          warehouseId: warehouses.id,
          warehouseName: warehouses.name,
          unitShortName: units.shortName,
          looseUnitShortName: looseUnits.shortName,
          piecesPerUnit: products.piecesPerUnit,
          quantity: undated,
        })
        .from(stockBalances)
        .innerJoin(products, eq(products.id, stockBalances.productId))
        .innerJoin(units, eq(units.id, products.unitId))
        .leftJoin(looseUnits, eq(looseUnits.id, products.looseUnitId))
        .leftJoin(productVariants, eq(productVariants.id, stockBalances.variantId))
        .innerJoin(warehouses, eq(warehouses.id, stockBalances.warehouseId))
        .where(
          and(
            eq(products.organizationId, organizationId),
            eq(products.trackBatches, true),
            isNull(products.deletedAt),
            sql`${undated} > 0.0001`,
          ),
        )
        .orderBy(asc(products.name), asc(warehouses.name));
    });
  }

  async createBatchInTx(
    tx: AppDb,
    input: {
      organizationId: string;
      productId: string;
      variantId?: string | null;
      warehouseId: string;
      /** Left out, the number is made from the expiry date. */
      batchNumber?: string | null;
      manufacturingDate?: string | null;
      expiryDate?: string | null;
      costPrice: string | number | Decimal;
      quantityReceived: string | number | Decimal;
    },
  ) {
    await this.assertWarehouseAccess(tx, input.organizationId, input.warehouseId, 'write');
    await assertProductsAccessible(tx, input.organizationId, [input]);
    const prod = await this.stockProduct(tx, input.organizationId, input.productId);
    checkGoodsDates(prod.name, input.manufacturingDate, input.expiryDate);
    const batchNumber =
      input.batchNumber?.trim() || (input.expiryDate ? `EXP-${input.expiryDate}` : 'NO-DATE');

    const [existing] = await tx
      .select()
      .from(productBatches)
      .where(
        and(
          eq(productBatches.productId, input.productId),
          eq(productBatches.warehouseId, input.warehouseId),
          sameVariant(productBatches.variantId, input.variantId),
          eq(productBatches.batchNumber, batchNumber),
        ),
      )
      .limit(1);

    if (existing) {
      if (input.expiryDate && existing.expiryDate && input.expiryDate !== existing.expiryDate) {
        throw new ConflictError(
          `Batch ${batchNumber} of ${prod.name} already has the date ${spoken(existing.expiryDate)}`,
        );
      }
      const more = dec(input.quantityReceived);
      const left = dec(existing.quantityAvailable);
      // What is left of the batch keeps its cost, so the two are averaged.
      const costPrice = left.plus(more).gt(0)
        ? left.mul(dec(existing.costPrice)).plus(more.mul(dec(input.costPrice))).div(left.plus(more))
        : dec(existing.costPrice);
      const [updated] = await tx
        .update(productBatches)
        .set({
          quantityReceived: roundStock(dec(existing.quantityReceived).plus(more)),
          manufacturingDate: existing.manufacturingDate ?? input.manufacturingDate ?? null,
          expiryDate: existing.expiryDate ?? input.expiryDate ?? null,
          costPrice: round4(costPrice),
          updatedAt: new Date(),
        })
        .where(eq(productBatches.id, existing.id))
        .returning();
      return updated;
    }

    const [created] = await tx
      .insert(productBatches)
      .values({
        organizationId: input.organizationId,
        productId: input.productId,
        variantId: input.variantId ?? null,
        warehouseId: input.warehouseId,
        batchNumber,
        manufacturingDate: input.manufacturingDate || null,
        expiryDate: input.expiryDate || null,
        costPrice: round4(input.costPrice),
        quantityReceived: roundStock(input.quantityReceived),
        quantityAvailable: '0',
      })
      .returning();

    return created;
  }

  async createManualBatch(
    organizationId: string,
    userId: string,
    input: {
      productId: string;
      variantId?: string | null;
      warehouseId?: string;
      batchNumber?: string;
      manufacturingDate?: string | null;
      expiryDate: string;
      costPrice?: number;
      quantity: number;
      /** The goods are in stock already and only get their date now. */
      alreadyInStock?: boolean;
    },
  ) {
    return this.dbProvider.withTenant(organizationId, async (tx) => {
      const [prod] = await tx
        .select()
        .from(products)
        .where(and(eq(products.id, input.productId), eq(products.organizationId, organizationId)))
        .limit(1);
      if (!prod) throw new NotFoundError('Product not found');
      if (!prod.trackBatches) {
        throw new BadRequestError(`Turn on expiry dates for ${prod.name} first`);
      }
      await assertProductQuantities(tx, organizationId, [input], { pieces: true });

      const warehouseId = input.warehouseId || (await this.getDefaultWarehouseId(tx, organizationId));
      await this.assertWarehouseAccess(tx, organizationId, warehouseId, 'write');
      await assertProductsAccessible(tx, organizationId, [input]);
      const costPrice =
        input.costPrice ?? (await this.costNow(tx, prod.id, input.variantId, warehouseId));
      const { quantity, alreadyInStock, costPrice: _cost, ...goods } = input;

      if (alreadyInStock) {
        const batch = await this.dateStockInTx(tx, {
          ...goods,
          organizationId,
          warehouseId,
          costPrice,
          quantity,
        });
        await writeAuditLog(tx, {
          organizationId,
          userId,
          action: 'inventory.expiry_date_added',
          entityType: 'product_batch',
          entityId: batch!.id,
          metadata: { productId: input.productId, quantity, expiryDate: input.expiryDate },
        });
        return batch;
      }

      const { batchId } = await this.receiveInTx(tx, {
        ...goods,
        organizationId,
        warehouseId,
        movementType: 'positive_adjustment',
        quantity,
        unitCost: costPrice,
        referenceType: 'manual_adjustment',
        remarks: 'New stock added with its expiry date',
        userId,
      });
      const [batch] = await tx.select().from(productBatches).where(eq(productBatches.id, batchId!));
      return batch;
    });
  }

  /** Corrects what was typed wrong on a batch. Its quantity only changes with stock. */
  async updateBatch(
    organizationId: string,
    userId: string,
    batchId: string,
    input: { batchNumber?: string; manufacturingDate?: string | null; expiryDate: string },
  ) {
    return this.dbProvider.withTenant(organizationId, async (tx) => {
      const [batch] = await tx
        .select()
        .from(productBatches)
        .where(
          and(eq(productBatches.id, batchId), eq(productBatches.organizationId, organizationId)),
        )
        .limit(1)
        .for('update');
      if (!batch) throw new NotFoundError('Batch not found');
      await this.assertWarehouseAccess(tx, organizationId, batch.warehouseId, 'write');
      const prod = await this.stockProduct(tx, organizationId, batch.productId);
      const madeOn =
        input.manufacturingDate === undefined ? batch.manufacturingDate : input.manufacturingDate || null;
      checkGoodsDates(prod.name, madeOn, input.expiryDate);

      // A number that was made from the date follows the date.
      const typed = input.batchNumber?.trim();
      const batchNumber =
        !typed || (typed === batch.batchNumber && typed === `EXP-${batch.expiryDate}`)
          ? `EXP-${input.expiryDate}`
          : typed;
      const [clash] = await tx
        .select({ id: productBatches.id })
        .from(productBatches)
        .where(
          and(
            eq(productBatches.productId, batch.productId),
            eq(productBatches.warehouseId, batch.warehouseId),
            sameVariant(productBatches.variantId, batch.variantId),
            eq(productBatches.batchNumber, batchNumber),
            ne(productBatches.id, batch.id),
          ),
        )
        .limit(1);
      if (clash) {
        throw new ConflictError(`${prod.name} has another batch ${batchNumber} in this warehouse`);
      }

      const [updated] = await tx
        .update(productBatches)
        .set({
          batchNumber,
          manufacturingDate: madeOn,
          expiryDate: input.expiryDate,
          updatedAt: new Date(),
        })
        .where(eq(productBatches.id, batch.id))
        .returning();
      await writeAuditLog(tx, {
        organizationId,
        userId,
        action: 'inventory.batch_updated',
        entityType: 'product_batch',
        entityId: batch.id,
        metadata: {
          before: { batchNumber: batch.batchNumber, expiryDate: batch.expiryDate },
          after: { batchNumber, expiryDate: input.expiryDate },
        },
      });
      return updated;
    });
  }
}

export { round2 };
