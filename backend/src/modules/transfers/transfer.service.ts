import { and, desc, eq, inArray, isNull, sql } from 'drizzle-orm';
import { Decimal } from 'decimal.js';
import {
  businessInventories,
  products,
  productVariants,
  stockBalances,
  stockTransferItems,
  stockTransfers,
  units,
  users,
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
import {
  accessibleProductFilter,
  assertProductQuantities,
  assertProductsAccessible,
  looseUnits,
} from '../products/productAccess.js';

export interface CreateTransferInput {
  fromWarehouseId: string;
  toWarehouseId: string;
  transferDate?: string;
  dispatchImmediately?: boolean;
  notes?: string;
  items: Array<{
    productId: string;
    variantId?: string | null;
    quantity: number;
  }>;
}

/** Moving stock: it leaves one warehouse when sent, and is in the other one when it has arrived. */
export class TransferService {
  private readonly inventoryService: InventoryService;

  constructor(private readonly dbProvider: DatabaseProvider) {
    this.inventoryService = new InventoryService(dbProvider);
  }

  /** The goods of a transfer, with one entry for a product that stands on two lines. */
  private async goodsOf(tx: AppDb, organizationId: string, transferId: string) {
    const rows = await tx
      .select({
        productId: stockTransferItems.productId,
        variantId: stockTransferItems.variantId,
        quantity: sql<string>`SUM(${stockTransferItems.quantity})`,
      })
      .from(stockTransferItems)
      .where(
        and(
          eq(stockTransferItems.organizationId, organizationId),
          eq(stockTransferItems.transferId, transferId),
        ),
      )
      .groupBy(stockTransferItems.productId, stockTransferItems.variantId);
    return rows.map((row) => ({ ...row, quantity: dec(row.quantity) }));
  }

  private async adjustInTransit(
    tx: AppDb,
    input: {
      organizationId: string;
      warehouseId: string;
      productId: string;
      variantId: string | null;
      delta: string | Decimal;
    },
  ) {
    const [prod] = await tx
      .select({ organizationId: products.organizationId })
      .from(products)
      .where(eq(products.id, input.productId))
      .limit(1);
    const stockOwnerOrgId = prod?.organizationId ?? input.organizationId;

    await tx
      .insert(stockBalances)
      .values({
        organizationId: stockOwnerOrgId,
        productId: input.productId,
        variantId: input.variantId,
        warehouseId: input.warehouseId,
        quantity: '0.0000',
        inTransitQuantity: '0.0000',
        avgCost: '0.0000',
      })
      .onConflictDoNothing();

    const lockRes = input.variantId
      ? await tx.execute(sql`
          SELECT id, in_transit_quantity
          FROM stock_balances
          WHERE organization_id = ${stockOwnerOrgId}
            AND product_id = ${input.productId}
            AND warehouse_id = ${input.warehouseId}
            AND variant_id = ${input.variantId}
          FOR UPDATE
        `)
      : await tx.execute(sql`
          SELECT id, in_transit_quantity
          FROM stock_balances
          WHERE organization_id = ${stockOwnerOrgId}
            AND product_id = ${input.productId}
            AND warehouse_id = ${input.warehouseId}
            AND variant_id IS NULL
          FOR UPDATE
        `);

    const row = (lockRes.rows?.[0] ?? null) as { id: string; in_transit_quantity: string } | null;
    if (!row) throw new NotFoundError('Destination stock balance record not found');

    const nextInTransit = dec(row.in_transit_quantity).plus(dec(input.delta));
    await tx
      .update(stockBalances)
      .set({
        inTransitQuantity: roundStock(nextInTransit.lt(0.000001) ? dec(0) : nextInTransit),
        updatedAt: new Date(),
      })
      .where(eq(stockBalances.id, row.id));
  }

  async listTransfers(
    organizationId: string,
    query: { page: number; limit: number; status?: string; search?: string },
  ) {
    return this.dbProvider.withTenant(organizationId, async (tx) => {
      const conditions = [eq(stockTransfers.organizationId, organizationId)];
      if (query.status) conditions.push(eq(stockTransfers.status, query.status));
      if (query.search) {
        const p = `%${query.search}%`;
        conditions.push(sql`${stockTransfers.transferNumber} ILIKE ${p}`);
      }

      const whereClause = and(...conditions);
      const [{ count }] = await tx
        .select({ count: sql<number>`count(*)::int` })
        .from(stockTransfers)
        .where(whereClause);

      const rows = await tx
        .select()
        .from(stockTransfers)
        .where(whereClause)
        .orderBy(desc(stockTransfers.createdAt))
        .limit(query.limit)
        .offset((query.page - 1) * query.limit);

      const whRows = await tx
        .select({ id: warehouses.id, name: warehouses.name, code: warehouses.code })
        .from(warehouses)
        .where(eq(warehouses.organizationId, organizationId));
      const whMap = new Map(whRows.map((w) => [w.id, w]));

      const enriched = rows.map((r) => ({
        ...r,
        fromWarehouseId: r.sourceWarehouseId,
        toWarehouseId: r.destinationWarehouseId,
        fromWarehouseName: whMap.get(r.sourceWarehouseId)?.name ?? 'Warehouse',
        toWarehouseName: whMap.get(r.destinationWarehouseId)?.name ?? 'Warehouse',
      }));

      return buildPaginatedResult(enriched, count, query.page, query.limit);
    });
  }

  async getTransferById(organizationId: string, transferId: string) {
    return this.dbProvider.withTenant(organizationId, async (tx) => {
      const [transfer] = await tx
        .select()
        .from(stockTransfers)
        .where(
          and(eq(stockTransfers.id, transferId), eq(stockTransfers.organizationId, organizationId)),
        )
        .limit(1);
      if (!transfer) throw new NotFoundError('Stock transfer not found');

      const [fromWh] = await tx
        .select({ id: warehouses.id, name: warehouses.name, code: warehouses.code })
        .from(warehouses)
        .where(eq(warehouses.id, transfer.sourceWarehouseId))
        .limit(1);
      const [toWh] = await tx
        .select({ id: warehouses.id, name: warehouses.name, code: warehouses.code })
        .from(warehouses)
        .where(eq(warehouses.id, transfer.destinationWarehouseId))
        .limit(1);

      const items = await tx
        .select({
          id: stockTransferItems.id,
          productId: stockTransferItems.productId,
          productName: products.name,
          sku: products.sku,
          unitShortName: units.shortName,
          looseUnitShortName: looseUnits.shortName,
          piecesPerUnit: products.piecesPerUnit,
          variantId: stockTransferItems.variantId,
          variantName: productVariants.name,
          quantity: stockTransferItems.quantity,
          receivedQuantity: stockTransferItems.receivedQuantity,
        })
        .from(stockTransferItems)
        .innerJoin(products, eq(products.id, stockTransferItems.productId))
        .innerJoin(units, eq(units.id, products.unitId))
        .leftJoin(looseUnits, eq(looseUnits.id, products.looseUnitId))
        .leftJoin(productVariants, eq(productVariants.id, stockTransferItems.variantId))
        .where(and(eq(stockTransferItems.organizationId, organizationId), eq(stockTransferItems.transferId, transferId)));

      const [creator] = await tx
        .select({ fullName: users.fullName })
        .from(users)
        .where(eq(users.id, transfer.createdBy))
        .limit(1);

      return {
        ...transfer,
        fromWarehouseId: transfer.sourceWarehouseId,
        toWarehouseId: transfer.destinationWarehouseId,
        fromWarehouse: fromWh,
        toWarehouse: toWh,
        createdByName: creator?.fullName ?? 'User',
        items,
      };
    });
  }

  async createTransfer(organizationId: string, userId: string, input: CreateTransferInput) {
    if (input.fromWarehouseId === input.toWarehouseId) {
      throw new BadRequestError('Source and destination warehouses must be different');
    }
    if (!input.items.length) {
      throw new BadRequestError('At least one product item is required');
    }

    return this.dbProvider.withTenant(organizationId, async (tx) => {
      const whRows = await tx
        .select({ id: warehouses.id })
        .from(warehouses)
        .innerJoin(
          businessInventories,
          and(
            eq(businessInventories.inventoryId, warehouses.id),
            eq(businessInventories.businessId, organizationId),
          ),
        )
        .where(
          and(
            eq(warehouses.isActive, true),
            inArray(warehouses.id, [input.fromWarehouseId, input.toWarehouseId]),
          ),
        );
      if (whRows.length < 2) {
        throw new BadRequestError('Both source and destination warehouses must be active and linked to this business');
      }

      // Refused here, and not only when the goods stand at the door.
      for (const id of [input.fromWarehouseId, input.toWarehouseId]) {
        await this.inventoryService.assertWarehouseAccess(tx, organizationId, id, 'write');
      }

      const productIds = [...new Set(input.items.map((i) => i.productId))];
      const prodRows = await tx
        .select()
        .from(products)
        .where(
          and(
            inArray(products.id, productIds),
            accessibleProductFilter(organizationId),
            isNull(products.deletedAt),
          ),
        );
      await assertProductsAccessible(tx, organizationId, input.items);
      await assertProductQuantities(tx, organizationId, input.items, { pieces: true });
      const prodMap = new Map(prodRows.map((p) => [p.id, p]));
      for (const item of input.items) {
        if (!prodMap.has(item.productId)) {
          throw new BadRequestError('One of the products is archived. Take it off the transfer');
        }
        if (prodMap.get(item.productId)!.isService) {
          throw new BadRequestError(
            `${prodMap.get(item.productId)!.name} is a service, so there is nothing to move`,
          );
        }
      }

      const transferDate = input.transferDate || todayIsoDate();
      const transferNumber = await nextSequentialNumber(tx, {
        organizationId,
        sequenceType: 'transfer',
        financialYear: getFinancialYear(transferDate),
        prefix: 'TRF',
      });

      const [transfer] = await tx
        .insert(stockTransfers)
        .values({
          organizationId,
          transferNumber,
          sourceWarehouseId: input.fromWarehouseId,
          destinationWarehouseId: input.toWarehouseId,
          status: 'draft',
          notes: input.notes || null,
          createdBy: userId,
        })
        .returning();

      await tx.insert(stockTransferItems).values(
        input.items.map((item) => ({
          organizationId,
          transferId: transfer.id,
          productId: item.productId,
          variantId: item.variantId ?? null,
          quantity: roundStock(item.quantity),
          receivedQuantity: '0',
        })),
      );

      await writeAuditLog(tx, {
        organizationId,
        userId,
        action: 'transfer.created',
        entityType: 'stock_transfer',
        entityId: transfer.id,
        metadata: { transferNumber },
      });

      if (input.dispatchImmediately) {
        return this.dispatchTransferInTx(tx, organizationId, userId, transfer.id);
      }

      return transfer;
    });
  }

  private async dispatchTransferInTx(
    tx: AppDb,
    organizationId: string,
    userId: string,
    transferId: string,
  ) {
    const [transfer] = await tx
      .select()
      .from(stockTransfers)
      .where(
        and(eq(stockTransfers.id, transferId), eq(stockTransfers.organizationId, organizationId)),
      )
      .limit(1)
      .for('update');

    if (!transfer) throw new NotFoundError('Stock transfer not found');
    if (transfer.status !== 'draft' && transfer.status !== 'pending') {
      throw new ConflictError(`Cannot dispatch transfer in "${transfer.status}" status`);
    }

    const items = await tx
      .select()
      .from(stockTransferItems)
      .where(and(eq(stockTransferItems.organizationId, organizationId), eq(stockTransferItems.transferId, transferId)));

    for (const item of items) {
      await this.inventoryService.recordMovementInTx(tx, {
        organizationId,
        productId: item.productId,
        variantId: item.variantId,
        warehouseId: transfer.sourceWarehouseId,
        movementType: 'transfer_out',
        quantityDelta: dec(item.quantity).negated(),
        referenceType: 'stock_transfer',
        referenceId: transfer.id,
        referenceNumber: transfer.transferNumber,
        remarks: `Dispatched transfer ${transfer.transferNumber}`,
        userId,
      });

      await this.adjustInTransit(tx, {
        organizationId,
        warehouseId: transfer.destinationWarehouseId,
        productId: item.productId,
        variantId: item.variantId,
        delta: item.quantity,
      });
    }

    const [updated] = await tx
      .update(stockTransfers)
      .set({
        status: 'in_transit',
        dispatchedAt: new Date(),
        dispatchedBy: userId,
        updatedAt: new Date(),
      })
      .where(and(eq(stockTransfers.organizationId, organizationId), eq(stockTransfers.id, transferId)))
      .returning();

    await writeAuditLog(tx, {
      organizationId,
      userId,
      action: 'transfer.dispatched',
      entityType: 'stock_transfer',
      entityId: transfer.id,
      metadata: { transferNumber: transfer.transferNumber },
    });

    return updated;
  }

  async dispatchTransfer(organizationId: string, userId: string, transferId: string) {
    return this.dbProvider.withTenant(organizationId, (tx) =>
      this.dispatchTransferInTx(tx, organizationId, userId, transferId),
    );
  }

  async receiveTransfer(
    organizationId: string,
    userId: string,
    transferId: string,
    /** What really arrived. Left out, everything that was sent did. */
    arrived: Array<{ itemId: string; receivedQuantity: number }> = [],
  ) {
    return this.dbProvider.withTenant(organizationId, async (tx) => {
      const [transfer] = await tx
        .select()
        .from(stockTransfers)
        .where(
          and(eq(stockTransfers.id, transferId), eq(stockTransfers.organizationId, organizationId)),
        )
        .limit(1)
        .for('update');

      if (!transfer) throw new NotFoundError('Stock transfer not found');
      if (transfer.status !== 'in_transit' && transfer.status !== 'dispatched') {
        throw new ConflictError(`Transfer cannot be received in "${transfer.status}" status`);
      }

      const items = await this.goodsOf(tx, organizationId, transferId);
      const sent = await tx
        .select()
        .from(stockTransferItems)
        .where(
          and(
            eq(stockTransferItems.organizationId, organizationId),
            eq(stockTransferItems.transferId, transferId),
          ),
        );
      const lines = sent.map((line) => {
        const typed = arrived.find((a) => a.itemId === line.id);
        return { ...line, arrived: typed ? dec(roundStock(typed.receivedQuantity)) : dec(line.quantity) };
      });
      if (lines.some((l) => l.arrived.gt(dec(l.quantity)))) {
        throw new BadRequestError('More cannot arrive than was sent');
      }
      await assertProductQuantities(
        tx,
        organizationId,
        lines.map((l) => ({ productId: l.productId, quantity: l.arrived })),
        { allowZero: true, pieces: true },
      );

      for (const item of items) {
        const from = await this.inventoryService.takenOutBy(
          tx,
          organizationId,
          'transfer_out',
          transfer.id,
          item,
        );
        const missing = lines
          .filter((l) => l.productId === item.productId && l.variantId === item.variantId)
          .reduce((sum, l) => sum.plus(dec(l.quantity)).minus(l.arrived), dec(0));

        await this.adjustInTransit(tx, {
          organizationId,
          warehouseId: transfer.destinationWarehouseId,
          productId: item.productId,
          variantId: item.variantId,
          delta: item.quantity.negated(),
        });

        const booked = await this.inventoryService.putBackInTx(tx, {
          organizationId,
          productId: item.productId,
          variantId: item.variantId,
          warehouseId: transfer.destinationWarehouseId,
          movementType: 'transfer_in',
          quantity: item.quantity,
          from,
          unitCost: from[0]?.unitCost,
          referenceType: 'stock_transfer',
          referenceId: transfer.id,
          referenceNumber: transfer.transferNumber,
          remarks: `Received transfer ${transfer.transferNumber}`,
          userId,
        });

        // What broke or got lost on the way is written off, so both places stay right.
        let left = missing;
        for (const part of booked.reverse()) {
          const lost = Decimal.min(part.quantity, left);
          if (lost.lte(0)) continue;
          left = left.minus(lost);
          await this.inventoryService.recordMovementInTx(tx, {
            organizationId,
            productId: item.productId,
            variantId: item.variantId,
            warehouseId: transfer.destinationWarehouseId,
            movementType: 'negative_adjustment',
            batchId: part.batchId,
            batchSettled: true,
            quantityDelta: lost.negated(),
            referenceType: 'stock_transfer',
            referenceId: transfer.id,
            referenceNumber: transfer.transferNumber,
            remarks: `Did not arrive with transfer ${transfer.transferNumber}`,
            userId,
          });
        }
      }
      for (const line of lines) {
        await tx
          .update(stockTransferItems)
          .set({ receivedQuantity: roundStock(line.arrived) })
          .where(eq(stockTransferItems.id, line.id));
      }

      const [updated] = await tx
        .update(stockTransfers)
        .set({
          status: 'received',
          receivedAt: new Date(),
          receivedBy: userId,
          updatedAt: new Date(),
        })
        .where(and(eq(stockTransfers.organizationId, organizationId), eq(stockTransfers.id, transferId)))
        .returning();

      await writeAuditLog(tx, {
        organizationId,
        userId,
        action: 'transfer.received',
        entityType: 'stock_transfer',
        entityId: transfer.id,
        metadata: { transferNumber: transfer.transferNumber },
      });

      return updated;
    });
  }

  async cancelTransfer(organizationId: string, userId: string, transferId: string) {
    return this.dbProvider.withTenant(organizationId, async (tx) => {
      const [transfer] = await tx
        .select()
        .from(stockTransfers)
        .where(
          and(eq(stockTransfers.id, transferId), eq(stockTransfers.organizationId, organizationId)),
        )
        .limit(1)
        .for('update');

      if (!transfer) throw new NotFoundError('Stock transfer not found');
      if (transfer.status === 'received' || transfer.status === 'cancelled') {
        throw new ConflictError(`Transfer in "${transfer.status}" status cannot be cancelled`);
      }

      if (transfer.status === 'in_transit' || transfer.status === 'dispatched') {
        const items = await this.goodsOf(tx, organizationId, transferId);

        for (const item of items) {
          await this.adjustInTransit(tx, {
            organizationId,
            warehouseId: transfer.destinationWarehouseId,
            productId: item.productId,
            variantId: item.variantId,
            delta: item.quantity.negated(),
          });

          await this.inventoryService.putBackInTx(tx, {
            organizationId,
            productId: item.productId,
            variantId: item.variantId,
            warehouseId: transfer.sourceWarehouseId,
            movementType: 'transfer_in',
            quantity: item.quantity,
            from: await this.inventoryService.takenOutBy(
              tx,
              organizationId,
              'transfer_out',
              transfer.id,
              item,
            ),
            referenceType: 'stock_transfer_cancel',
            referenceId: transfer.id,
            referenceNumber: transfer.transferNumber,
            remarks: `Cancelled in-transit transfer ${transfer.transferNumber}`,
            userId,
          });
        }
      }

      const [updated] = await tx
        .update(stockTransfers)
        .set({ status: 'cancelled', updatedAt: new Date() })
        .where(and(eq(stockTransfers.organizationId, organizationId), eq(stockTransfers.id, transferId)))
        .returning();

      await writeAuditLog(tx, {
        organizationId,
        userId,
        action: 'transfer.cancelled',
        entityType: 'stock_transfer',
        entityId: transfer.id,
      });

      return updated;
    });
  }
}
