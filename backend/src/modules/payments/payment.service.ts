import { and, desc, eq, ilike, inArray, isNull, or, sql, type SQL } from 'drizzle-orm';
import { Decimal } from 'decimal.js';
import {
  bankReconciliations,
  customers,
  organizations,
  payments,
  suppliers,
  tdsEntries,
} from '../../database/schema.js';
import type { AppDb, DatabaseProvider } from '../../providers/interfaces.js';
import { writeAuditLog } from '../../utils/audit.js';
import { assertNotFuture } from '../../utils/dateRules.js';
import { BadRequestError, ConflictError, NotFoundError } from '../../utils/errors.js';
import { findIdempotentResponse, saveIdempotentResponse } from '../../utils/idempotency.js';
import { dec, getFinancialYear, round2, todayIsoDate } from '../../utils/money.js';
import { buildPaginatedResult } from '../../utils/pagination.js';
import { assertNotPeriodLocked } from '../../utils/periodLock.js';
import { nextSequentialNumber } from '../../utils/sequences.js';
import {
  advanceOf,
  allocatePayment,
  changePaid,
  lockBill,
  paymentAccount,
  releasePayment,
  settleOldest,
  spendNote,
  useAdvance,
  type Bill,
  type Side,
} from './settlement.js';

export type PaymentMethod = 'cash' | 'upi' | 'card' | 'bank_transfer' | 'cheque' | 'other';

export interface RecordPaymentInput {
  partyType: 'customer' | 'supplier';
  isRefund?: boolean;
  customerId?: string;
  supplierId?: string;
  salesInvoiceId?: string;
  purchaseId?: string;
  /** The note of the return the money is given back for. */
  creditNoteId?: string;
  debitNoteId?: string;
  bankAccountId?: string | null;
  paymentDate?: string;
  /** In the currency of the bill when it is for one bill, otherwise in rupees. */
  amount: number;
  paymentMethod: PaymentMethod;
  referenceNumber?: string;
  notes?: string;
  idempotencyKey?: string;
}

/** What can be put right on a saved payment. Who paid, and the number of the receipt, stay. */
export type PaymentCorrection = Required<Pick<RecordPaymentInput, 'amount' | 'paymentDate' | 'paymentMethod'>> &
  Pick<RecordPaymentInput, 'bankAccountId' | 'referenceNumber' | 'notes'>;

/**
 * Money from customers and to suppliers. Saving, correcting and undoing a payment all keep the bills and the books
 * in step.
 */
export class PaymentService {
  constructor(private readonly dbProvider: DatabaseProvider) {}

  async listPayments(
    organizationId: string,
    query: {
      page: number;
      limit: number;
      search?: string;
      partyTypes: ReadonlyArray<'customer' | 'supplier'>;
      partyId?: string;
      direction?: 'incoming' | 'outgoing';
      paymentMethod?: string;
      fromDate?: string;
      toDate?: string;
    },
  ) {
    return this.dbProvider.withTenant(organizationId, async (tx) => {
      const conditions = [
        eq(payments.organizationId, organizationId),
        isNull(payments.deletedAt),
        inArray(payments.partyType, [...query.partyTypes]),
      ];
      if (query.partyId) {
        conditions.push(
          or(eq(payments.customerId, query.partyId), eq(payments.supplierId, query.partyId))!,
        );
      }
      if (query.direction) conditions.push(eq(payments.direction, query.direction));
      if (query.paymentMethod) conditions.push(eq(payments.paymentMethod, query.paymentMethod));
      if (query.fromDate) conditions.push(sql`${payments.paymentDate} >= ${query.fromDate}`);
      if (query.toDate) conditions.push(sql`${payments.paymentDate} <= ${query.toDate}`);
      if (query.search) {
        const pattern = `%${query.search}%`;
        conditions.push(
          or(
            ilike(payments.paymentNumber, pattern),
            ilike(payments.referenceNumber, pattern),
            ilike(customers.name, pattern),
            ilike(suppliers.name, pattern),
          )!,
        );
      }

      const whereClause = and(...conditions);

      const [{ count }] = await tx
        .select({ count: sql<number>`count(*)::int` })
        .from(payments)
        .leftJoin(customers, eq(customers.id, payments.customerId))
        .leftJoin(suppliers, eq(suppliers.id, payments.supplierId))
        .where(whereClause);

      const rows = await this.selectPayments(tx, whereClause)
        .orderBy(desc(payments.paymentDate), desc(payments.createdAt))
        .limit(query.limit)
        .offset((query.page - 1) * query.limit);

      return buildPaginatedResult(rows, count, query.page, query.limit);
    });
  }

  /** One payment with everything the form to correct it starts from. */
  async getPayment(organizationId: string, paymentId: string) {
    return this.dbProvider.withTenant(organizationId, async (tx) => {
      const [payment] = await this.selectPayments(
        tx,
        and(
          eq(payments.id, paymentId),
          eq(payments.organizationId, organizationId),
          isNull(payments.deletedAt),
        ),
      );
      if (!payment) throw new NotFoundError('This payment was not found or is already removed');
      return payment;
    });
  }

  /** Payments with the names and numbers people know them by. */
  private selectPayments(tx: AppDb, where: SQL | undefined) {
    return tx
      .select({
        id: payments.id,
        paymentNumber: payments.paymentNumber,
        direction: payments.direction,
        partyType: payments.partyType,
        customerId: payments.customerId,
        customerName: customers.name,
        customerPhone: customers.phone,
        supplierId: payments.supplierId,
        supplierName: suppliers.name,
        paymentDate: payments.paymentDate,
        amount: payments.amount,
        paymentMethod: payments.paymentMethod,
        referenceNumber: payments.referenceNumber,
        notes: payments.notes,
        createdAt: payments.createdAt,
        bankAccountId: payments.bankAccountId,
        accountName: sql<string | null>`(SELECT ba.account_name FROM bank_accounts ba WHERE ba.id = payments.bank_account_id)`,
        // What the money was for: bills, or the note of a return.
        billNumbers: sql<string | null>`(
          SELECT string_agg(COALESCE(si.invoice_number, pu.purchase_number), ', ' ORDER BY a.created_at)
          FROM payment_allocations a
          LEFT JOIN sales_invoices si ON si.id = a.sales_invoice_id
          LEFT JOIN purchases pu ON pu.id = a.purchase_id
          WHERE a.payment_id = payments.id
        )`,
        billPartyName: sql<string | null>`(
          SELECT MAX(COALESCE(si.customer_name_snapshot, pu.supplier_name_snapshot))
          FROM payment_allocations a
          LEFT JOIN sales_invoices si ON si.id = a.sales_invoice_id
          LEFT JOIN purchases pu ON pu.id = a.purchase_id
          WHERE a.payment_id = payments.id
        )`,
        noteNumber: sql<string | null>`COALESCE(
          (SELECT cn.credit_note_number FROM credit_notes cn WHERE cn.id = payments.credit_note_id),
          (SELECT dn.debit_note_number FROM debit_notes dn WHERE dn.id = payments.debit_note_id)
        )`,
      })
      .from(payments)
      .leftJoin(customers, eq(customers.id, payments.customerId))
      .leftJoin(suppliers, eq(suppliers.id, payments.supplierId))
      .where(where);
  }

  /**
   * Saves money that came in or went out. With a bill it pays that bill. Without one it settles
   * the oldest debt first, and what is left stays as money paid ahead. A refund uses up the note
   * of the return, or money that was paid ahead.
   */
  async recordPaymentInTx(
    tx: AppDb,
    organizationId: string,
    userId: string,
    input: RecordPaymentInput,
  ) {
    const side = input.partyType;
    const isRefund = Boolean(input.isRefund);
    const amount = dec(round2(input.amount));
    if (amount.lte(0)) {
      throw new BadRequestError('Payment amount must be greater than zero');
    }
    const billId = side === 'customer' ? input.salesInvoiceId : input.purchaseId;
    const noteId = side === 'customer' ? input.creditNoteId : input.debitNoteId;
    let partyId = (side === 'customer' ? input.customerId : input.supplierId) ?? null;

    let bill: Bill | null = null;
    if (billId && !isRefund) {
      bill = await lockBill(tx, organizationId, side, billId);
      if (['draft', 'cancelled', 'converted'].includes(bill.status)) {
        throw new ConflictError(
          `Cannot record payment against a ${bill.status} ${side === 'customer' ? 'invoice' : 'purchase'}`,
        );
      }
      if (partyId && partyId !== bill.party_id) {
        throw new BadRequestError(`${bill.number} belongs to somebody else. Choose the bill again`);
      }
      partyId = bill.party_id;
      if (amount.gt(dec(bill.balance_due))) {
        throw new BadRequestError(
          `Payment amount (${round2(amount)}) exceeds ${side === 'customer' ? 'invoice' : 'purchase'} balance due (${round2(dec(bill.balance_due))})`,
        );
      }
    }

    if (isRefund && noteId) {
      partyId = await this.spendNoteOnRefund(tx, organizationId, side, noteId, amount);
    } else if (!bill) {
      if (!partyId) {
        throw new BadRequestError(
          side === 'customer'
            ? 'Customer or sales invoice is required'
            : 'Supplier or purchase is required',
        );
      }
      await this.assertParty(tx, organizationId, side, partyId);
      if (isRefund) await this.assertPaidAhead(tx, organizationId, side, partyId, amount);
    }

    const payment = await this.insertPayment(tx, organizationId, userId, {
      side,
      isRefund,
      partyId,
      amount: round2(amount.mul(dec(bill?.rate ?? 1))),
      paymentDate: input.paymentDate || todayIsoDate(),
      paymentMethod: input.paymentMethod,
      bankAccountId: input.bankAccountId,
      referenceNumber: input.referenceNumber,
      noteId: isRefund ? noteId : undefined,
      notes:
        input.notes ||
        (bill && !dec(bill.rate).eq(1)
          ? `${bill.currency} ${round2(amount)} at ${Number(bill.rate)}`
          : isRefund
            ? side === 'customer'
              ? 'Customer refund issued'
              : 'Supplier refund received'
            : undefined),
    });

    let settled: Array<{ number: string; amount: string }> = [];
    if (bill) {
      await allocatePayment(tx, organizationId, side, payment.id, bill.id, amount);
      settled = [{ number: bill.number, amount: round2(amount) }];
    } else if (!isRefund && partyId) {
      settled = await settleOldest(tx, organizationId, side, partyId, payment.id);
    }
    return { ...payment, settled };
  }

  private async assertParty(tx: AppDb, organizationId: string, side: Side, partyId: string) {
    const table = side === 'customer' ? customers : suppliers;
    const [found] = await tx
      .select({ id: table.id })
      .from(table)
      .where(and(eq(table.id, partyId), eq(table.organizationId, organizationId)))
      .limit(1);
    if (!found) throw new NotFoundError(side === 'customer' ? 'Customer not found' : 'Supplier not found');
  }

  /** Without a return, only money that was paid ahead can be given back. */
  private async assertPaidAhead(
    tx: AppDb,
    organizationId: string,
    side: Side,
    partyId: string,
    amount: Decimal,
  ) {
    const advance = await advanceOf(tx, organizationId, side, partyId);
    if (amount.gt(advance)) {
      throw new BadRequestError(
        advance.gt(0)
          ? `Only ${round2(advance)} was paid ahead and can be given back`
          : 'No money was paid ahead. For returned goods choose the note of the return',
      );
    }
  }

  /** Returns whose note it is. A walk-in buyer's note has nobody on it. */
  private async spendNoteOnRefund(
    tx: AppDb,
    organizationId: string,
    side: Side,
    noteId: string,
    amount: Decimal,
  ): Promise<string | null> {
    const res = await tx.execute(
      side === 'customer'
        ? sql`SELECT customer_id AS party_id, remaining_amount FROM credit_notes
              WHERE id = ${noteId} AND organization_id = ${organizationId} FOR UPDATE`
        : sql`SELECT supplier_id AS party_id, remaining_amount FROM debit_notes
              WHERE id = ${noteId} AND organization_id = ${organizationId} FOR UPDATE`,
    );
    const note = res.rows[0] as { party_id: string | null; remaining_amount: string } | undefined;
    if (!note) throw new NotFoundError('The note of this return was not found');
    if (amount.gt(dec(note.remaining_amount))) {
      throw new BadRequestError(`Only ${round2(dec(note.remaining_amount))} is left on this note`);
    }
    await spendNote(tx, organizationId, side, noteId, amount);
    return note.party_id;
  }

  /** Writes the payment itself. The callers have checked that it may be made. */
  async insertPayment(
    tx: AppDb,
    organizationId: string,
    userId: string,
    input: {
      side: Side;
      isRefund: boolean;
      partyId: string | null;
      amount: string;
      paymentDate: string;
      paymentMethod: PaymentMethod;
      bankAccountId?: string | null;
      referenceNumber?: string;
      noteId?: string;
      notes?: string;
    },
  ) {
    assertNotFuture('paymentDate', 'The payment date', input.paymentDate);
    await assertNotPeriodLocked(tx, organizationId, input.paymentDate);
    const [org] = await tx
      .select({ fyStart: organizations.financialYearStartMonth })
      .from(organizations)
      .where(eq(organizations.id, organizationId))
      .limit(1);
    const paymentNumber = await nextSequentialNumber(tx, {
      organizationId,
      sequenceType: 'payment',
      financialYear: getFinancialYear(input.paymentDate, org?.fyStart ?? 4),
      prefix: input.isRefund ? 'REF' : 'PAY',
    });
    const incoming = (input.side === 'customer') !== input.isRefund;

    const [payment] = await tx
      .insert(payments)
      .values({
        organizationId,
        paymentNumber,
        direction: incoming ? 'incoming' : 'outgoing',
        partyType: input.side,
        customerId: input.side === 'customer' ? input.partyId : null,
        supplierId: input.side === 'supplier' ? input.partyId : null,
        creditNoteId: input.side === 'customer' ? (input.noteId ?? null) : null,
        debitNoteId: input.side === 'supplier' ? (input.noteId ?? null) : null,
        bankAccountId: await paymentAccount(
          tx,
          organizationId,
          input.paymentMethod,
          input.bankAccountId,
        ),
        paymentDate: input.paymentDate,
        amount: input.amount,
        paymentMethod: input.paymentMethod,
        referenceNumber: input.referenceNumber || null,
        notes: input.notes || null,
        createdBy: userId,
      })
      .returning();

    await writeAuditLog(tx, {
      organizationId,
      userId,
      action: input.isRefund ? `payment.${input.side}_refund` : 'payment.recorded',
      entityType: 'payment',
      entityId: payment.id,
      metadata: { paymentNumber, amount: input.amount },
    });
    return payment;
  }

  /** Whose money this is, used to pick the permission that guards it. */
  async getSide(organizationId: string, table: 'payments' | 'tds_entries', id: string): Promise<Side> {
    return this.dbProvider.withTenant(organizationId, async (tx) => {
      const res = await tx.execute(
        table === 'payments'
          ? sql`SELECT party_type AS side FROM payments
                WHERE id = ${id} AND organization_id = ${organizationId} AND deleted_at IS NULL`
          : sql`SELECT CASE direction WHEN 'receivable' THEN 'customer' ELSE 'supplier' END AS side
                FROM tds_entries WHERE id = ${id} AND organization_id = ${organizationId} AND deleted_at IS NULL`,
      );
      const row = res.rows[0] as { side: Side } | undefined;
      if (!row) throw new NotFoundError('This entry was not found or is already removed');
      return row.side;
    });
  }

  /** A saved payment, held until this change is done. Nothing in a locked month can be touched. */
  private async lockPayment(tx: AppDb, organizationId: string, paymentId: string) {
    const [payment] = await tx
      .select()
      .from(payments)
      .where(
        and(
          eq(payments.id, paymentId),
          eq(payments.organizationId, organizationId),
          isNull(payments.deletedAt),
        ),
      )
      .limit(1)
      .for('update');
    if (!payment) throw new NotFoundError('This payment was not found or is already removed');
    await assertNotPeriodLocked(tx, organizationId, payment.paymentDate);
    return payment;
  }

  /** Takes a payment out of the books: its bills are open again and its note can be used again. */
  private async takeOut(tx: AppDb, organizationId: string, payment: typeof payments.$inferSelect) {
    const side = payment.partyType as Side;
    const billIds = await releasePayment(tx, organizationId, side, payment.id);
    const noteId = payment.creditNoteId ?? payment.debitNoteId;
    if (noteId) await spendNote(tx, organizationId, side, noteId, dec(payment.amount).negated());
    await tx
      .update(payments)
      .set({ deletedAt: new Date() })
      .where(and(eq(payments.id, payment.id), eq(payments.organizationId, organizationId)));
    return { billIds, noteId };
  }

  /**
   * Puts right a payment that was typed in wrong. It keeps its number. With a new amount the payment is
   * taken out and put back: first on the bills it paid before, then on the oldest debt, and what is left
   * stays as money paid ahead.
   */
  async correctPayment(
    organizationId: string,
    userId: string,
    paymentId: string,
    input: PaymentCorrection,
  ) {
    return this.dbProvider.withTenant(organizationId, async (tx) => {
      const payment = await this.lockPayment(tx, organizationId, paymentId);
      assertNotFuture('paymentDate', 'The payment date', input.paymentDate);
      await assertNotPeriodLocked(tx, organizationId, input.paymentDate);

      const side = payment.partyType as Side;
      const partyId = side === 'customer' ? payment.customerId : payment.supplierId;
      const isRefund = (side === 'customer') !== (payment.direction === 'incoming');
      const amount = dec(round2(input.amount));
      const amountChanged = !amount.eq(dec(payment.amount));
      const bankAccountId = await paymentAccount(
        tx,
        organizationId,
        input.paymentMethod,
        input.bankAccountId,
      );

      const before = amountChanged ? await this.takeOut(tx, organizationId, payment) : null;
      if (before && isRefund) {
        if (before.noteId) await this.spendNoteOnRefund(tx, organizationId, side, before.noteId, amount);
        else await this.assertPaidAhead(tx, organizationId, side, partyId!, amount);
      }
      await tx
        .update(payments)
        .set({
          amount: round2(amount),
          paymentDate: input.paymentDate,
          paymentMethod: input.paymentMethod,
          bankAccountId,
          referenceNumber: input.referenceNumber || null,
          notes: input.notes || null,
          deletedAt: null,
        })
        .where(and(eq(payments.id, payment.id), eq(payments.organizationId, organizationId)));
      if (before && !isRefund) {
        await this.settleAgain(tx, organizationId, side, payment.id, partyId, before.billIds, amount);
      }

      // The tick on the bank statement was for the old entry.
      if (amountChanged || bankAccountId !== payment.bankAccountId) {
        await tx
          .delete(bankReconciliations)
          .where(
            and(
              eq(bankReconciliations.organizationId, organizationId),
              eq(bankReconciliations.transactionType, 'payment'),
              eq(bankReconciliations.transactionId, payment.id),
            ),
          );
      }
      await writeAuditLog(tx, {
        organizationId,
        userId,
        action: 'payment.corrected',
        entityType: 'payment',
        entityId: payment.id,
        metadata: {
          paymentNumber: payment.paymentNumber,
          from: { amount: payment.amount, date: payment.paymentDate, method: payment.paymentMethod },
          to: { amount: round2(amount), date: input.paymentDate, method: input.paymentMethod },
        },
      });
      return { id: payment.id, paymentNumber: payment.paymentNumber };
    });
  }

  private async settleAgain(
    tx: AppDb,
    organizationId: string,
    side: Side,
    paymentId: string,
    partyId: string | null,
    billIds: string[],
    amount: Decimal,
  ) {
    const bills: Bill[] = [];
    for (const id of billIds) bills.push(await lockBill(tx, organizationId, side, id));
    bills.sort((a, b) => a.bill_date.localeCompare(b.bill_date) || a.number.localeCompare(b.number));

    let left = amount;
    for (const bill of bills) {
      if (!dec(bill.rate).eq(1)) {
        throw new BadRequestError(
          `${bill.number} is in ${bill.currency}. To change the amount, undo this payment and enter it again`,
        );
      }
      const part = Decimal.min(left, dec(bill.balance_due));
      if (part.lte(0)) continue;
      await allocatePayment(tx, organizationId, side, paymentId, bill.id, part);
      left = left.minus(part);
    }
    if (left.lte(0)) return;
    // A walk-in buyer has no account, so nothing can be kept for them.
    if (!partyId) {
      throw new BadRequestError(`Only ${round2(amount.minus(left))} is to be paid on ${bills[0]?.number ?? 'this bill'}`);
    }
    await settleOldest(tx, organizationId, side, partyId, paymentId);
  }

  /** For a payment that was entered by mistake: the bills it paid are open again. */
  async undoPayment(organizationId: string, userId: string, paymentId: string) {
    return this.dbProvider.withTenant(organizationId, async (tx) => {
      const payment = await this.lockPayment(tx, organizationId, paymentId);
      await this.takeOut(tx, organizationId, payment);
      await writeAuditLog(tx, {
        organizationId,
        userId,
        action: 'payment.undone',
        entityType: 'payment',
        entityId: payment.id,
        metadata: { paymentNumber: payment.paymentNumber, amount: payment.amount },
      });
      return { id: payment.id, paymentNumber: payment.paymentNumber };
    });
  }

  /** Money a customer paid ahead, or we paid a supplier ahead, used on one of their bills. */
  async useAdvanceOnBill(organizationId: string, userId: string, side: Side, billId: string) {
    return this.dbProvider.withTenant(organizationId, async (tx) => {
      const used = await useAdvance(tx, organizationId, side, billId);
      await writeAuditLog(tx, {
        organizationId,
        userId,
        action: 'payment.advance_used',
        entityType: side === 'customer' ? 'sales_invoice' : 'purchase',
        entityId: billId,
        metadata: { amount: used },
      });
      return { used };
    });
  }

  /** The accounts to choose from in a payment form: only their names, no numbers or balances. */
  async listAccountNames(organizationId: string) {
    return this.dbProvider.withTenant(organizationId, async (tx) => {
      const res = await tx.execute(sql`
        SELECT id, account_name AS "accountName", account_type AS "accountType", is_default AS "isDefault"
        FROM bank_accounts
        WHERE organization_id = ${organizationId} AND deleted_at IS NULL AND is_active
        ORDER BY is_default DESC, created_at, id
      `);
      return { items: res.rows };
    });
  }

  async listTdsEntries(organizationId: string, direction?: 'receivable' | 'payable') {
    return this.dbProvider.withTenant(organizationId, async (tx) => {
      const cond = [eq(tdsEntries.organizationId, organizationId), isNull(tdsEntries.deletedAt)];
      if (direction) cond.push(eq(tdsEntries.direction, direction));
      return tx
        .select({
          entry: tdsEntries,
          customerName: customers.name,
          supplierName: suppliers.name,
          billNumber: sql<string | null>`COALESCE(
            (SELECT si.invoice_number FROM sales_invoices si WHERE si.id = tds_entries.sales_invoice_id),
            (SELECT pu.purchase_number FROM purchases pu WHERE pu.id = tds_entries.purchase_id)
          )`,
        })
        .from(tdsEntries)
        .leftJoin(customers, eq(customers.id, tdsEntries.customerId))
        .leftJoin(suppliers, eq(suppliers.id, tdsEntries.supplierId))
        .where(and(eq(tdsEntries.organizationId, organizationId), ...cond))
        .orderBy(desc(tdsEntries.entryDate), desc(tdsEntries.createdAt));
    });
  }

  async createTdsEntry(
    organizationId: string,
    userId: string,
    input: {
      direction: 'receivable' | 'payable';
      customerId?: string;
      supplierId?: string;
      salesInvoiceId?: string;
      purchaseId?: string;
      entryDate?: string;
      sectionCode: string;
      ratePercent: number;
      baseAmount: number;
      tdsAmount?: number;
      certificateNumber?: string;
      notes?: string;
    },
  ) {
    return this.dbProvider.withTenant(organizationId, async (tx) => {
      const entryDate = input.entryDate || todayIsoDate();
      assertNotFuture('entryDate', 'The date', entryDate);
      await assertNotPeriodLocked(tx, organizationId, entryDate);

      // The tax that was cut settles that part of the bill, just like money would.
      const side: Side = input.direction === 'receivable' ? 'customer' : 'supplier';
      const billId = side === 'customer' ? input.salesInvoiceId : input.purchaseId;
      let partyId = (side === 'customer' ? input.customerId : input.supplierId) ?? null;
      if (!billId && side === 'customer') {
        throw new BadRequestError('Choose the bill the customer cut the TDS from');
      }
      if (!billId && !partyId) throw new BadRequestError('Choose the supplier');

      const [org] = await tx
        .select({ fyStart: organizations.financialYearStartMonth })
        .from(organizations)
        .where(eq(organizations.id, organizationId))
        .limit(1);

      const fy = getFinancialYear(entryDate, org?.fyStart ?? 4);
      const entryNumber = await nextSequentialNumber(tx, {
        organizationId,
        sequenceType: 'tds',
        financialYear: fy,
        prefix: 'TDS',
      });

      const computedTds =
        input.tdsAmount !== undefined
          ? round2(input.tdsAmount)
          : round2(dec(input.baseAmount).mul(dec(input.ratePercent)).div(100));
      if (dec(computedTds).lte(0)) throw new BadRequestError('Enter a TDS amount above 0');
      if (dec(computedTds).gt(dec(input.baseAmount))) {
        throw new BadRequestError('The TDS cannot be more than the amount it is cut from');
      }

      if (billId) {
        const bill = await lockBill(tx, organizationId, side, billId);
        if (partyId && partyId !== bill.party_id) {
          throw new BadRequestError(`${bill.number} belongs to somebody else. Choose the bill again`);
        }
        partyId = bill.party_id;
        if (dec(computedTds).gt(dec(bill.balance_due))) {
          throw new BadRequestError(
            `Only ${round2(dec(bill.balance_due))} is left to pay on ${bill.number}`,
          );
        }
        await changePaid(tx, organizationId, side, billId, computedTds);
      } else if (partyId) {
        await this.assertParty(tx, organizationId, side, partyId);
      }

      const [created] = await tx
        .insert(tdsEntries)
        .values({
          organizationId,
          entryNumber,
          direction: input.direction,
          customerId: side === 'customer' ? partyId : null,
          supplierId: side === 'supplier' ? partyId : null,
          salesInvoiceId: side === 'customer' ? (billId ?? null) : null,
          purchaseId: side === 'supplier' ? (billId ?? null) : null,
          entryDate,
          sectionCode: input.sectionCode,
          ratePercent: String(input.ratePercent),
          baseAmount: round2(input.baseAmount),
          tdsAmount: computedTds,
          certificateNumber: input.certificateNumber || null,
          notes: input.notes || null,
          createdBy: userId,
        })
        .returning();

      return created;
    });
  }

  async removeTdsEntry(organizationId: string, userId: string, entryId: string) {
    return this.dbProvider.withTenant(organizationId, async (tx) => {
      const [entry] = await tx
        .select()
        .from(tdsEntries)
        .where(
          and(
            eq(tdsEntries.id, entryId),
            eq(tdsEntries.organizationId, organizationId),
            isNull(tdsEntries.deletedAt),
          ),
        )
        .limit(1)
        .for('update');
      if (!entry) throw new NotFoundError('This entry was not found or is already removed');
      await assertNotPeriodLocked(tx, organizationId, entry.entryDate);
      const billId = entry.salesInvoiceId ?? entry.purchaseId;
      if (billId) {
        await changePaid(
          tx,
          organizationId,
          entry.salesInvoiceId ? 'customer' : 'supplier',
          billId,
          dec(entry.tdsAmount).negated(),
        );
      }
      await tx
        .update(tdsEntries)
        .set({ deletedAt: new Date() })
        .where(and(eq(tdsEntries.id, entry.id), eq(tdsEntries.organizationId, organizationId)));
      await writeAuditLog(tx, {
        organizationId,
        userId,
        action: 'tds.removed',
        entityType: 'tds_entry',
        entityId: entry.id,
        metadata: { entryNumber: entry.entryNumber, amount: entry.tdsAmount },
      });
      return { id: entry.id };
    });
  }

  async createPayment(organizationId: string, userId: string, input: RecordPaymentInput) {
    return this.dbProvider.withTenant(organizationId, async (tx) => {
      if (input.idempotencyKey) {
        const cached = await findIdempotentResponse(
          tx,
          organizationId,
          'payments:create',
          input.idempotencyKey,
        );
        if (cached) {
          return { payment: cached.body, deduplicated: true };
        }
      }

      const payment = await this.recordPaymentInTx(tx, organizationId, userId, input);

      if (input.idempotencyKey) {
        await saveIdempotentResponse(
          tx,
          organizationId,
          'payments:create',
          input.idempotencyKey,
          201,
          payment,
        );
      }

      return { payment, deduplicated: false };
    });
  }
}
