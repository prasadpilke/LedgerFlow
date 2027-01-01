import { and, desc, eq, ilike, or, sql } from 'drizzle-orm';
import {
  debitNotes,
  organizations,
  purchaseItems,
  purchaseReturnItems,
  purchaseReturns,
  purchases,
  suppliers,
} from '../../database/schema.js';
import type { DatabaseProvider } from '../../providers/interfaces.js';
import { writeAuditLog } from '../../utils/audit.js';
import { assertNotBefore, assertNotFuture } from '../../utils/dateRules.js';
import { BadRequestError, ConflictError, NotFoundError } from '../../utils/errors.js';
import { dec, getFinancialYear, headerDiscountShare, round2, round4, todayIsoDate } from '../../utils/money.js';
import { buildPaginatedResult } from '../../utils/pagination.js';
import { assertNotPeriodLocked } from '../../utils/periodLock.js';
import { nextSequentialNumber } from '../../utils/sequences.js';
import { assertQuantity } from '../../utils/unitPrecision.js';
import { InventoryService } from '../inventory/inventory.service.js';
import { applyNote, lockBill } from '../payments/settlement.js';
import { landedCosts } from '../purchases/landedCosts.js';

export interface CreatePurchaseReturnInput {
  purchaseId: string;
  warehouseId?: string;
  returnDate?: string;
  reason: string;
  items: Array<{
    purchaseItemId: string;
    quantity: number;
  }>;
}

/** Goods sent back: takes them out of stock and makes the debit note, which can pay another bill. */
export class PurchaseReturnService {
  private readonly inventoryService: InventoryService;

  constructor(private readonly dbProvider: DatabaseProvider) {
    this.inventoryService = new InventoryService(dbProvider);
  }

  async listPurchaseReturns(
    organizationId: string,
    query: { page: number; limit: number; search?: string; supplierId?: string },
  ) {
    return this.dbProvider.withTenant(organizationId, async (tx) => {
      const conditions = [eq(purchaseReturns.organizationId, organizationId)];
      if (query.supplierId) conditions.push(eq(purchaseReturns.supplierId, query.supplierId));
      if (query.search) {
        const p = `%${query.search}%`;
        conditions.push(
          or(
            ilike(purchaseReturns.returnNumber, p),
            ilike(purchases.purchaseNumber, p),
            ilike(suppliers.name, p),
          )!,
        );
      }

      const whereClause = and(...conditions);
      const [{ count }] = await tx
        .select({ count: sql<number>`count(*)::int` })
        .from(purchaseReturns)
        .innerJoin(purchases, eq(purchases.id, purchaseReturns.purchaseId))
        .innerJoin(suppliers, eq(suppliers.id, purchaseReturns.supplierId))
        .where(whereClause);

      const rows = await tx
        .select({
          id: purchaseReturns.id,
          returnNumber: purchaseReturns.returnNumber,
          returnDate: purchaseReturns.returnDate,
          purchaseId: purchaseReturns.purchaseId,
          purchaseNumber: purchases.purchaseNumber,
          supplierId: purchaseReturns.supplierId,
          supplierName: suppliers.name,
          reason: purchaseReturns.reason,
          subtotal: purchaseReturns.subtotal,
          taxAmount: purchaseReturns.taxAmount,
          totalAmount: purchaseReturns.totalAmount,
          status: purchaseReturns.status,
          createdAt: purchaseReturns.createdAt,
        })
        .from(purchaseReturns)
        .innerJoin(purchases, eq(purchases.id, purchaseReturns.purchaseId))
        .innerJoin(suppliers, eq(suppliers.id, purchaseReturns.supplierId))
        .where(whereClause)
        .orderBy(desc(purchaseReturns.returnDate), desc(purchaseReturns.createdAt))
        .limit(query.limit)
        .offset((query.page - 1) * query.limit);

      return buildPaginatedResult(rows, count, query.page, query.limit);
    });
  }

  async getPurchaseReturnById(organizationId: string, returnId: string) {
    return this.dbProvider.withTenant(organizationId, async (tx) => {
      const [ret] = await tx
        .select({
          id: purchaseReturns.id,
          returnNumber: purchaseReturns.returnNumber,
          returnDate: purchaseReturns.returnDate,
          purchaseId: purchaseReturns.purchaseId,
          purchaseNumber: purchases.purchaseNumber,
          supplierId: purchaseReturns.supplierId,
          supplierName: suppliers.name,
          warehouseId: purchaseReturns.warehouseId,
          reason: purchaseReturns.reason,
          subtotal: purchaseReturns.subtotal,
          taxAmount: purchaseReturns.taxAmount,
          totalAmount: purchaseReturns.totalAmount,
          status: purchaseReturns.status,
          createdAt: purchaseReturns.createdAt,
        })
        .from(purchaseReturns)
        .innerJoin(purchases, eq(purchases.id, purchaseReturns.purchaseId))
        .innerJoin(suppliers, eq(suppliers.id, purchaseReturns.supplierId))
        .where(and(eq(purchaseReturns.id, returnId), eq(purchaseReturns.organizationId, organizationId)))
        .limit(1);

      if (!ret) throw new NotFoundError('Purchase return not found');

      const items = await tx
        .select({
          id: purchaseReturnItems.id,
          purchaseItemId: purchaseReturnItems.purchaseItemId,
          productId: purchaseReturnItems.productId,
          variantId: purchaseReturnItems.variantId,
          productName: purchaseItems.productNameSnapshot,
          sku: purchaseItems.skuSnapshot,
          unitName: purchaseItems.unitNameSnapshot,
          quantity: purchaseReturnItems.quantity,
          unitCost: purchaseReturnItems.unitCost,
          taxAmount: purchaseReturnItems.taxAmount,
          lineTotal: purchaseReturnItems.lineTotal,
        })
        .from(purchaseReturnItems)
        .innerJoin(purchaseItems, eq(purchaseItems.id, purchaseReturnItems.purchaseItemId))
        .where(and(eq(purchaseReturnItems.organizationId, organizationId), eq(purchaseReturnItems.purchaseReturnId, returnId)));

      const [debitNote] = await tx
        .select()
        .from(debitNotes)
        .where(and(eq(debitNotes.organizationId, organizationId), eq(debitNotes.purchaseReturnId, returnId)))
        .limit(1);

      return { purchaseReturn: ret, items, debitNote: debitNote ?? null };
    });
  }

  async createPurchaseReturn(
    organizationId: string,
    userId: string,
    input: CreatePurchaseReturnInput,
  ) {
    if (!input.items.length) {
      throw new BadRequestError('At least one return item is required');
    }

    return this.dbProvider.withTenant(organizationId, async (tx) => {
      const [org] = await tx
        .select({ fyStart: organizations.financialYearStartMonth })
        .from(organizations)
        .where(eq(organizations.id, organizationId))
        .limit(1);

      const [pur] = await tx
        .select()
        .from(purchases)
        .where(and(eq(purchases.id, input.purchaseId), eq(purchases.organizationId, organizationId)))
        .limit(1)
        .for('update');
      if (!pur) throw new NotFoundError('Purchase record not found');
      if (pur.status === 'draft' || pur.status === 'cancelled') {
        throw new ConflictError(`Cannot return items on a "${pur.status}" purchase`);
      }

      const purItems = await tx
        .select()
        .from(purchaseItems)
        .where(and(eq(purchaseItems.organizationId, organizationId), eq(purchaseItems.purchaseId, pur.id)));
      const purItemMap = new Map(purItems.map((i) => [i.id, i]));

      const prevReturned = await tx
        .select({
          purchaseItemId: purchaseReturnItems.purchaseItemId,
          returnedQty: sql<string>`COALESCE(SUM(${purchaseReturnItems.quantity}), 0)`,
        })
        .from(purchaseReturnItems)
        .innerJoin(purchaseReturns, eq(purchaseReturns.id, purchaseReturnItems.purchaseReturnId))
        .where(and(eq(purchaseReturnItems.organizationId, organizationId), eq(purchaseReturns.purchaseId, pur.id),
            eq(purchaseReturns.status, 'completed'),
          ))
        .groupBy(purchaseReturnItems.purchaseItemId);
      const returnedMap = new Map(prevReturned.map((r) => [r.purchaseItemId, dec(r.returnedQty)]));

      const warehouseId = input.warehouseId || pur.warehouseId;
      const returnDate = input.returnDate || todayIsoDate();
      assertNotFuture('returnDate', 'The return date', returnDate);
      assertNotBefore('returnDate', 'The return date', returnDate, pur.purchaseDate, 'bill date');
      await this.inventoryService.assertWarehouseAccess(tx, organizationId, warehouseId, 'write');
      const landed = landedCosts(pur, purItems);
      await assertNotPeriodLocked(tx, organizationId, returnDate);
      const fy = getFinancialYear(returnDate, org?.fyStart ?? 4);
      // A discount on the whole bill was given on these goods too, so it is not claimed back.
      const billShare = headerDiscountShare(pur.discountAmount, purItems);

      let subtotal = dec(0);
      let taxTotal = dec(0);
      let grandTotal = dec(0);

      const resolved = [];
      for (const reqLine of input.items) {
        const purItem = purItemMap.get(reqLine.purchaseItemId);
        if (!purItem) {
          throw new BadRequestError(`Purchase item not found: ${reqLine.purchaseItemId}`);
        }
        const already = returnedMap.get(purItem.id) ?? dec(0);
        const eligible = dec(purItem.quantity).minus(already);
        const qty = dec(reqLine.quantity);

        if (qty.lte(0) || qty.gt(eligible)) {
          throw new BadRequestError(
            `Return quantity (${qty.toFixed(2)}) exceeds eligible returnable quantity (${eligible.toFixed(2)}) for ${purItem.productNameSnapshot}`,
          );
        }

        // Returning everything that is left is always allowed, also for older fractional bills.
        if (!qty.eq(eligible)) {
          assertQuantity(
            qty,
            purItem.unitNameSnapshot,
            `Return quantity for ${purItem.productNameSnapshot}`,
          );
        }

        const ratio = qty.div(dec(purItem.quantity));
        const billDiscount = dec(purItem.lineTotal).mul(billShare).mul(ratio);
        const lineSubtotal = dec(purItem.lineTotal)
          .minus(dec(purItem.taxAmount))
          .mul(ratio)
          .minus(billDiscount);
        const lineTax = dec(purItem.taxAmount).mul(ratio);
        const lineTotal = dec(purItem.lineTotal).mul(ratio).minus(billDiscount);

        subtotal = subtotal.plus(lineSubtotal);
        taxTotal = taxTotal.plus(lineTax);
        grandTotal = grandTotal.plus(lineTotal);

        resolved.push({
          purItem,
          qty,
          unitCostEffective: lineSubtotal.div(qty),
          lineTax,
          lineTotal,
        });
      }

      const returnNumber = await nextSequentialNumber(tx, {
        organizationId,
        sequenceType: 'purchase_return',
        financialYear: fy,
        prefix: 'PRN',
      });

      const [ret] = await tx
        .insert(purchaseReturns)
        .values({
          organizationId,
          purchaseId: pur.id,
          supplierId: pur.supplierId,
          warehouseId,
          returnNumber,
          returnDate,
          reason: input.reason,
          subtotal: round2(subtotal),
          taxAmount: round2(taxTotal),
          totalAmount: round2(grandTotal),
          status: 'completed',
          createdBy: userId,
        })
        .returning();

      for (const line of resolved) {
        await tx.insert(purchaseReturnItems).values({
          organizationId,
          purchaseReturnId: ret.id,
          purchaseItemId: line.purItem.id,
          productId: line.purItem.productId,
          variantId: line.purItem.variantId,
          quantity: round4(line.qty),
          unitCost: round4(line.unitCostEffective),
          taxAmount: round2(line.lineTax),
          lineTotal: round2(line.lineTotal),
        });

        await this.inventoryService.recordMovementInTx(tx, {
          organizationId,
          productId: line.purItem.productId,
          variantId: line.purItem.variantId,
          // Sent back out of the batch it came in with, when that lies in this warehouse.
          batchId: warehouseId === pur.warehouseId ? line.purItem.batchId : null,
          warehouseId,
          movementType: 'purchase_return',
          quantityDelta: line.qty.div(line.purItem.piecesPerUnit).negated(),
          unitCost: landed[purItems.indexOf(line.purItem)],
          referenceType: 'purchase_return',
          referenceId: ret.id,
          referenceNumber: ret.returnNumber,
          remarks: `Returned to supplier against ${pur.purchaseNumber}: ${input.reason}`,
          userId,
        });
      }

      const debitNoteNumber = await nextSequentialNumber(tx, {
        organizationId,
        sequenceType: 'debit_note',
        financialYear: fy,
        prefix: 'DN',
      });

      const [dn] = await tx
        .insert(debitNotes)
        .values({
          organizationId,
          purchaseReturnId: ret.id,
          purchaseId: pur.id,
          supplierId: pur.supplierId,
          debitNoteNumber,
          issueDate: returnDate,
          totalAmount: round2(grandTotal),
          appliedAmount: '0.00',
          remainingAmount: round2(grandTotal),
          status: 'issued',
          createdBy: userId,
        })
        .returning();

      await writeAuditLog(tx, {
        organizationId,
        userId,
        action: 'purchase_return.created',
        entityType: 'purchase_return',
        entityId: ret.id,
        metadata: { returnNumber, debitNoteNumber, totalAmount: round2(grandTotal) },
      });

      // What we still have to pay for the returned goods goes off the bill at once. Only what was
      // paid already stays open on the note.
      const bill = await lockBill(tx, organizationId, 'supplier', pur.id);
      const due = dec(bill.balance_due);
      const off = due.lt(dec(dn.totalAmount)) ? due : dec(dn.totalAmount);
      if (off.gt(0)) {
        await applyNote(tx, organizationId, userId, 'supplier', dn.id, pur.id, off);
      }
      const [debitNote] = await tx.select().from(debitNotes).where(eq(debitNotes.id, dn.id));
      return { purchaseReturn: ret, debitNote, takenOffBill: round2(off) };
    });
  }

  async listDebitNotes(
    organizationId: string,
    query: { page: number; limit: number; search?: string; status?: string; supplierId?: string },
  ) {
    return this.dbProvider.withTenant(organizationId, async (tx) => {
      const conditions = [eq(debitNotes.organizationId, organizationId)];
      if (query.search) {
        const p = `%${query.search}%`;
        conditions.push(
          or(
            ilike(debitNotes.debitNoteNumber, p),
            ilike(purchases.purchaseNumber, p),
            ilike(purchases.supplierInvoiceNumber, p),
            ilike(suppliers.name, p),
          )!,
        );
      }
      if (query.status === 'open') {
        conditions.push(sql`${debitNotes.remainingAmount} > 0 AND ${debitNotes.status} <> 'void'`);
      } else if (query.status && query.status !== 'all') {
        conditions.push(eq(debitNotes.status, query.status));
      }
      if (query.supplierId) {
        conditions.push(eq(debitNotes.supplierId, query.supplierId));
      }

      const whereClause = and(...conditions);
      const [{ count }] = await tx
        .select({ count: sql<number>`count(*)::int` })
        .from(debitNotes)
        .innerJoin(suppliers, eq(suppliers.id, debitNotes.supplierId))
        .leftJoin(purchases, eq(purchases.id, debitNotes.purchaseId))
        .where(whereClause);

      const rows = await tx
        .select({
          id: debitNotes.id,
          debitNoteNumber: debitNotes.debitNoteNumber,
          issueDate: debitNotes.issueDate,
          totalAmount: debitNotes.totalAmount,
          appliedAmount: debitNotes.appliedAmount,
          remainingAmount: debitNotes.remainingAmount,
          status: debitNotes.status,
          purchaseId: debitNotes.purchaseId,
          purchaseNumber: purchases.purchaseNumber,
          supplierId: debitNotes.supplierId,
          supplierName: suppliers.name,
          purchaseReturnId: debitNotes.purchaseReturnId,
          returnNumber: purchaseReturns.returnNumber,
          createdAt: debitNotes.createdAt,
        })
        .from(debitNotes)
        .innerJoin(suppliers, eq(suppliers.id, debitNotes.supplierId))
        .leftJoin(purchases, eq(purchases.id, debitNotes.purchaseId))
        .leftJoin(purchaseReturns, eq(purchaseReturns.id, debitNotes.purchaseReturnId))
        .where(whereClause)
        .orderBy(desc(debitNotes.issueDate), desc(debitNotes.createdAt))
        .limit(query.limit)
        .offset((query.page - 1) * query.limit);

      return buildPaginatedResult(rows, count, query.page, query.limit);
    });
  }

  async applyDebitNote(
    organizationId: string,
    userId: string,
    debitNoteId: string,
    input: { purchaseId: string; amount: number },
  ) {
    return this.dbProvider.withTenant(organizationId, async (tx) => {
      await applyNote(
        tx,
        organizationId,
        userId,
        'supplier',
        debitNoteId,
        input.purchaseId,
        round2(input.amount),
      );
      const [debitNote] = await tx.select().from(debitNotes).where(eq(debitNotes.id, debitNoteId));
      const [purchase] = await tx
        .select()
        .from(purchases)
        .where(eq(purchases.id, input.purchaseId));

      await writeAuditLog(tx, {
        organizationId,
        userId,
        action: 'debit_note.applied',
        entityType: 'debit_note',
        entityId: debitNote.id,
        metadata: {
          debitNoteNumber: debitNote.debitNoteNumber,
          purchaseId: purchase.id,
          purchaseNumber: purchase.purchaseNumber,
          amount: round2(input.amount),
        },
      });

      return { debitNote, purchase };
    });
  }
}
