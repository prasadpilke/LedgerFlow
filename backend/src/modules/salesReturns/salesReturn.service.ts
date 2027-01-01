import { and, desc, eq, ilike, or, sql } from 'drizzle-orm';
import {
  creditNotes,
  organizations,
  salesInvoiceItems,
  salesInvoices,
  salesReturnItems,
  salesReturns,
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

export interface CreateSalesReturnInput {
  salesInvoiceId: string;
  warehouseId?: string;
  returnDate?: string;
  reason: string;
  items: Array<{
    salesInvoiceItemId: string;
    quantity: number;
    condition: 'saleable' | 'damaged';
  }>;
}

/** Goods brought back: puts them in stock again and makes the credit note, which can pay another bill. */
export class SalesReturnService {
  private readonly inventoryService: InventoryService;

  constructor(private readonly dbProvider: DatabaseProvider) {
    this.inventoryService = new InventoryService(dbProvider);
  }

  async listSalesReturns(
    organizationId: string,
    query: { page: number; limit: number; search?: string; customerId?: string },
  ) {
    return this.dbProvider.withTenant(organizationId, async (tx) => {
      const conditions = [eq(salesReturns.organizationId, organizationId)];
      if (query.customerId) conditions.push(eq(salesReturns.customerId, query.customerId));
      if (query.search) {
        const p = `%${query.search}%`;
        conditions.push(
          or(
            ilike(salesReturns.returnNumber, p),
            ilike(salesInvoices.invoiceNumber, p),
            ilike(salesInvoices.customerNameSnapshot, p),
          )!,
        );
      }

      const whereClause = and(...conditions);
      const [{ count }] = await tx
        .select({ count: sql<number>`count(*)::int` })
        .from(salesReturns)
        .innerJoin(salesInvoices, eq(salesInvoices.id, salesReturns.salesInvoiceId))
        .where(whereClause);

      const rows = await tx
        .select({
          id: salesReturns.id,
          returnNumber: salesReturns.returnNumber,
          returnDate: salesReturns.returnDate,
          salesInvoiceId: salesReturns.salesInvoiceId,
          invoiceNumber: salesInvoices.invoiceNumber,
          customerId: salesReturns.customerId,
          customerName: salesInvoices.customerNameSnapshot,
          customerPhone: salesInvoices.customerPhoneSnapshot,
          reason: salesReturns.reason,
          subtotal: salesReturns.subtotal,
          taxAmount: salesReturns.taxAmount,
          totalAmount: salesReturns.totalAmount,
          status: salesReturns.status,
          createdAt: salesReturns.createdAt,
        })
        .from(salesReturns)
        .innerJoin(salesInvoices, eq(salesInvoices.id, salesReturns.salesInvoiceId))
        .where(whereClause)
        .orderBy(desc(salesReturns.returnDate), desc(salesReturns.createdAt))
        .limit(query.limit)
        .offset((query.page - 1) * query.limit);

      return buildPaginatedResult(rows, count, query.page, query.limit);
    });
  }

  async getSalesReturnById(organizationId: string, returnId: string) {
    return this.dbProvider.withTenant(organizationId, async (tx) => {
      const [ret] = await tx
        .select({
          id: salesReturns.id,
          returnNumber: salesReturns.returnNumber,
          returnDate: salesReturns.returnDate,
          salesInvoiceId: salesReturns.salesInvoiceId,
          invoiceNumber: salesInvoices.invoiceNumber,
          customerId: salesReturns.customerId,
          customerName: salesInvoices.customerNameSnapshot,
          warehouseId: salesReturns.warehouseId,
          reason: salesReturns.reason,
          subtotal: salesReturns.subtotal,
          taxAmount: salesReturns.taxAmount,
          totalAmount: salesReturns.totalAmount,
          status: salesReturns.status,
          createdAt: salesReturns.createdAt,
        })
        .from(salesReturns)
        .innerJoin(salesInvoices, eq(salesInvoices.id, salesReturns.salesInvoiceId))
        .where(and(eq(salesReturns.id, returnId), eq(salesReturns.organizationId, organizationId)))
        .limit(1);

      if (!ret) throw new NotFoundError('Sales return not found');

      const items = await tx
        .select({
          id: salesReturnItems.id,
          invoiceItemId: salesReturnItems.invoiceItemId,
          productId: salesReturnItems.productId,
          variantId: salesReturnItems.variantId,
          productName: salesInvoiceItems.productNameSnapshot,
          sku: salesInvoiceItems.skuSnapshot,
          unitName: salesInvoiceItems.unitNameSnapshot,
          quantity: salesReturnItems.quantity,
          unitPrice: salesReturnItems.unitPrice,
          taxAmount: salesReturnItems.taxAmount,
          lineTotal: salesReturnItems.lineTotal,
          condition: salesReturnItems.condition,
        })
        .from(salesReturnItems)
        .innerJoin(salesInvoiceItems, eq(salesInvoiceItems.id, salesReturnItems.invoiceItemId))
        .where(and(eq(salesReturnItems.organizationId, organizationId), eq(salesReturnItems.salesReturnId, returnId)));

      const [creditNote] = await tx
        .select()
        .from(creditNotes)
        .where(and(eq(creditNotes.organizationId, organizationId), eq(creditNotes.salesReturnId, returnId)))
        .limit(1);

      return { salesReturn: ret, items, creditNote: creditNote ?? null };
    });
  }

  async createSalesReturn(
    organizationId: string,
    userId: string,
    input: CreateSalesReturnInput,
  ) {
    if (!input.items.length) {
      throw new BadRequestError('At least one return item is required');
    }

    return this.dbProvider.withTenant(organizationId, async (tx) => {
      const [org] = await tx
        .select()
        .from(organizations)
        .where(eq(organizations.id, organizationId))
        .limit(1);

      const [inv] = await tx
        .select()
        .from(salesInvoices)
        .where(
          and(
            eq(salesInvoices.id, input.salesInvoiceId),
            eq(salesInvoices.organizationId, organizationId),
          ),
        )
        .limit(1)
        .for('update');
      if (!inv) throw new NotFoundError('Sales invoice not found');
      if (!['tax_invoice', 'pos_bill', 'export_tax'].includes(inv.docType)) {
        throw new BadRequestError('Goods can only be returned against an invoice or a counter bill');
      }
      if (inv.status === 'draft' || inv.status === 'cancelled') {
        throw new ConflictError(`Cannot create return for a "${inv.status}" invoice`);
      }

      const invItems = await tx
        .select()
        .from(salesInvoiceItems)
        .where(and(eq(salesInvoiceItems.organizationId, organizationId), eq(salesInvoiceItems.invoiceId, inv.id)));
      const invItemMap = new Map(invItems.map((i) => [i.id, i]));

      const prevReturnedRows = await tx
        .select({
          invoiceItemId: salesReturnItems.invoiceItemId,
          returnedQty: sql<string>`COALESCE(SUM(${salesReturnItems.quantity}), 0)`,
        })
        .from(salesReturnItems)
        .innerJoin(salesReturns, eq(salesReturns.id, salesReturnItems.salesReturnId))
        .where(and(eq(salesReturnItems.organizationId, organizationId), eq(salesReturns.salesInvoiceId, inv.id),
            eq(salesReturns.status, 'completed'),
          ))
        .groupBy(salesReturnItems.invoiceItemId);
      const returnedMap = new Map(prevReturnedRows.map((r) => [r.invoiceItemId, dec(r.returnedQty)]));

      const warehouseId = input.warehouseId || inv.warehouseId;
      const returnDate = input.returnDate || todayIsoDate();
      assertNotFuture('returnDate', 'The return date', returnDate);
      assertNotBefore('returnDate', 'The return date', returnDate, inv.invoiceDate, 'bill date');
      await this.inventoryService.assertWarehouseAccess(tx, organizationId, warehouseId, 'write');
      await assertNotPeriodLocked(tx, organizationId, returnDate);
      const fy = getFinancialYear(returnDate, org?.financialYearStartMonth ?? 4);
      // A discount on the whole bill was given on these goods too, so it is not paid back.
      const billShare = headerDiscountShare(inv.discountAmount, invItems);

      let subtotal = dec(0);
      let cgstTotal = dec(0);
      let sgstTotal = dec(0);
      let igstTotal = dec(0);
      let taxTotal = dec(0);
      let grandTotal = dec(0);

      const resolvedLines: Array<{
        invItem: typeof salesInvoiceItems.$inferSelect;
        qty: ReturnType<typeof dec>;
        unitPriceEffective: ReturnType<typeof dec>;
        lineTax: ReturnType<typeof dec>;
        lineTotal: ReturnType<typeof dec>;
        condition: 'saleable' | 'damaged';
      }> = [];

      for (const reqItem of input.items) {
        const invItem = invItemMap.get(reqItem.salesInvoiceItemId);
        if (!invItem) {
          throw new BadRequestError(`Invoice item not found: ${reqItem.salesInvoiceItemId}`);
        }
        const alreadyReturned = returnedMap.get(invItem.id) ?? dec(0);
        const eligible = dec(invItem.quantity).minus(alreadyReturned);
        const qty = dec(reqItem.quantity);

        if (qty.lte(0) || qty.gt(eligible)) {
          throw new BadRequestError(
            `Return quantity (${qty.toFixed(2)}) exceeds eligible returnable quantity (${eligible.toFixed(2)}) for ${invItem.productNameSnapshot}`,
          );
        }

        // Returning everything that is left is always allowed, also for older fractional sales.
        if (!qty.eq(eligible)) {
          assertQuantity(
            qty,
            invItem.unitNameSnapshot,
            `Return quantity for ${invItem.productNameSnapshot}`,
          );
        }

        const ratio = qty.div(dec(invItem.quantity));
        const billDiscount = dec(invItem.lineTotal).mul(billShare).mul(ratio);
        const lineTaxable = dec(invItem.taxableAmount).mul(ratio).minus(billDiscount);
        const lineCgst = dec(invItem.cgstAmount).mul(ratio);
        const lineSgst = dec(invItem.sgstAmount).mul(ratio);
        const lineIgst = dec(invItem.igstAmount).mul(ratio);
        const lineTax = dec(invItem.taxAmount).mul(ratio);
        const lineTotal = dec(invItem.lineTotal).mul(ratio).minus(billDiscount);

        subtotal = subtotal.plus(lineTaxable);
        cgstTotal = cgstTotal.plus(lineCgst);
        sgstTotal = sgstTotal.plus(lineSgst);
        igstTotal = igstTotal.plus(lineIgst);
        taxTotal = taxTotal.plus(lineTax);
        grandTotal = grandTotal.plus(lineTotal);

        resolvedLines.push({
          invItem,
          qty,
          unitPriceEffective: lineTaxable.div(qty),
          lineTax,
          lineTotal,
          condition: reqItem.condition,
        });
      }

      const returnNumber = await nextSequentialNumber(tx, {
        organizationId,
        sequenceType: 'sales_return',
        financialYear: fy,
        prefix: 'SRN',
      });

      const [ret] = await tx
        .insert(salesReturns)
        .values({
          organizationId,
          salesInvoiceId: inv.id,
          customerId: inv.customerId,
          warehouseId,
          returnNumber,
          returnDate,
          reason: input.reason,
          subtotal: round2(subtotal),
          cgstAmount: round2(cgstTotal),
          sgstAmount: round2(sgstTotal),
          igstAmount: round2(igstTotal),
          taxAmount: round2(taxTotal),
          totalAmount: round2(grandTotal),
          status: 'completed',
          createdBy: userId,
        })
        .returning();

      for (const line of resolvedLines) {
        await tx.insert(salesReturnItems).values({
          organizationId,
          salesReturnId: ret.id,
          invoiceItemId: line.invItem.id,
          productId: line.invItem.productId,
          variantId: line.invItem.variantId,
          quantity: round4(line.qty),
          condition: line.condition,
          unitPrice: round4(line.unitPriceEffective),
          taxAmount: round2(line.lineTax),
          lineTotal: round2(line.lineTotal),
        });

        if (line.condition === 'saleable') {
          await this.inventoryService.putBackInTx(tx, {
            organizationId,
            productId: line.invItem.productId,
            variantId: line.invItem.variantId,
            from: await this.inventoryService.notReturnedYet(tx, organizationId, inv, line.invItem),
            warehouseId,
            movementType: 'customer_return',
            quantity: line.qty.div(line.invItem.piecesPerUnit),
            unitCost: dec(line.invItem.costPriceSnapshot).mul(line.invItem.piecesPerUnit),
            referenceType: 'sales_return',
            referenceId: ret.id,
            referenceNumber: ret.returnNumber,
            remarks: `Saleable return for ${inv.invoiceNumber}: ${input.reason}`,
            userId,
          });
        }
      }

      const creditNoteNumber = await nextSequentialNumber(tx, {
        organizationId,
        sequenceType: 'credit_note',
        financialYear: fy,
        prefix: 'CN',
      });

      const [cn] = await tx
        .insert(creditNotes)
        .values({
          organizationId,
          salesReturnId: ret.id,
          salesInvoiceId: inv.id,
          customerId: inv.customerId,
          creditNoteNumber,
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
        action: 'sales_return.created',
        entityType: 'sales_return',
        entityId: ret.id,
        metadata: {
          returnNumber,
          creditNoteNumber,
          totalAmount: round2(grandTotal),
        },
      });

      // What the customer still has to pay for the returned goods goes off their bill at once. Only
      // what they paid already stays open on the note.
      const bill = await lockBill(tx, organizationId, 'customer', inv.id);
      const due = dec(bill.balance_due);
      const off = due.lt(dec(cn.totalAmount)) ? due : dec(cn.totalAmount);
      if (off.gt(0)) {
        await applyNote(tx, organizationId, userId, 'customer', cn.id, inv.id, off);
      }
      const [creditNote] = await tx.select().from(creditNotes).where(eq(creditNotes.id, cn.id));
      return { salesReturn: ret, creditNote, takenOffBill: round2(off) };
    });
  }

  async listCreditNotes(
    organizationId: string,
    query: { page: number; limit: number; search?: string; status?: string; customerId?: string },
  ) {
    return this.dbProvider.withTenant(organizationId, async (tx) => {
      const conditions = [eq(creditNotes.organizationId, organizationId)];
      if (query.search) {
        const p = `%${query.search}%`;
        conditions.push(
          or(
            ilike(creditNotes.creditNoteNumber, p),
            ilike(salesInvoices.invoiceNumber, p),
            ilike(salesInvoices.customerNameSnapshot, p),
          )!,
        );
      }
      if (query.status === 'open') {
        conditions.push(sql`${creditNotes.remainingAmount} > 0 AND ${creditNotes.status} <> 'void'`);
      } else if (query.status && query.status !== 'all') {
        conditions.push(eq(creditNotes.status, query.status));
      }
      if (query.customerId) {
        conditions.push(eq(creditNotes.customerId, query.customerId));
      }

      const whereClause = and(...conditions);
      const [{ count }] = await tx
        .select({ count: sql<number>`count(*)::int` })
        .from(creditNotes)
        .leftJoin(salesInvoices, eq(salesInvoices.id, creditNotes.salesInvoiceId))
        .where(whereClause);

      const rows = await tx
        .select({
          id: creditNotes.id,
          creditNoteNumber: creditNotes.creditNoteNumber,
          issueDate: creditNotes.issueDate,
          totalAmount: creditNotes.totalAmount,
          appliedAmount: creditNotes.appliedAmount,
          remainingAmount: creditNotes.remainingAmount,
          status: creditNotes.status,
          customerId: creditNotes.customerId,
          customerName: salesInvoices.customerNameSnapshot,
          customerPhone: salesInvoices.customerPhoneSnapshot,
          currencyCode: salesInvoices.currencyCode,
          salesInvoiceId: creditNotes.salesInvoiceId,
          invoiceNumber: salesInvoices.invoiceNumber,
          salesReturnId: creditNotes.salesReturnId,
          returnNumber: salesReturns.returnNumber,
          createdAt: creditNotes.createdAt,
        })
        .from(creditNotes)
        .leftJoin(salesReturns, eq(salesReturns.id, creditNotes.salesReturnId))
        .leftJoin(salesInvoices, eq(salesInvoices.id, creditNotes.salesInvoiceId))
        .where(whereClause)
        .orderBy(desc(creditNotes.issueDate), desc(creditNotes.createdAt))
        .limit(query.limit)
        .offset((query.page - 1) * query.limit);

      return buildPaginatedResult(rows, count, query.page, query.limit);
    });
  }

  async applyCreditNote(
    organizationId: string,
    userId: string,
    creditNoteId: string,
    input: { salesInvoiceId: string; amount: number },
  ) {
    return this.dbProvider.withTenant(organizationId, async (tx) => {
      await applyNote(
        tx,
        organizationId,
        userId,
        'customer',
        creditNoteId,
        input.salesInvoiceId,
        round2(input.amount),
      );
      const [creditNote] = await tx
        .select()
        .from(creditNotes)
        .where(eq(creditNotes.id, creditNoteId));
      const [invoice] = await tx
        .select()
        .from(salesInvoices)
        .where(eq(salesInvoices.id, input.salesInvoiceId));

      await writeAuditLog(tx, {
        organizationId,
        userId,
        action: 'credit_note.applied',
        entityType: 'credit_note',
        entityId: creditNote.id,
        metadata: {
          creditNoteNumber: creditNote.creditNoteNumber,
          invoiceId: invoice.id,
          invoiceNumber: invoice.invoiceNumber,
          amount: round2(input.amount),
        },
      });

      return { creditNote, invoice };
    });
  }
}
