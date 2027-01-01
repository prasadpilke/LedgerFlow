import { and, asc, desc, eq, ilike, isNull, or, sql } from 'drizzle-orm';
import {
  debitNotes,
  payments,
  purchaseReturns,
  purchases,
  suppliers,
} from '../../database/schema.js';
import type { DatabaseProvider } from '../../providers/interfaces.js';
import { writeAuditLog } from '../../utils/audit.js';
import { BadRequestError, ConflictError, NotFoundError } from '../../utils/errors.js';
import { taxPlaceProblem, taxState } from '../../utils/gst.js';
import { supplierBalance, supplierEntries, duesTotals, openPurchase } from '../../utils/ledger.js';
import { dec, round2, todayIsoDate } from '../../utils/money.js';
import { assertOpeningMayChange } from '../../utils/periodLock.js';
import { buildPaginatedResult } from '../../utils/pagination.js';

export interface SupplierInput {
  name: string;
  contactPerson?: string | null;
  phone?: string | null;
  email?: string | null;
  address?: string | null;
  gstin?: string | null;
  state?: string | null;
  pinCode?: string | null;
  openingBalance?: number;
  creditLimit?: number;
  paymentTerms?: string | null;
  notes?: string | null;
}

/** Suppliers: their details, ledger, dues by age, and archiving. */
export class SupplierService {
  constructor(private readonly dbProvider: DatabaseProvider) {}

  async listSuppliers(
    organizationId: string,
    query: {
      page: number;
      limit: number;
      search?: string;
      status?: string;
      sortBy?: string;
      sortOrder?: 'asc' | 'desc';
    },
  ) {
    return this.dbProvider.withTenant(organizationId, async (tx) => {
      const conditions = [eq(suppliers.organizationId, organizationId)];

      if (query.status === 'archived') {
        conditions.push(eq(suppliers.status, 'archived'));
      } else if (query.status !== 'all') {
        conditions.push(eq(suppliers.status, 'active'));
        conditions.push(isNull(suppliers.deletedAt));
      }

      if (query.search) {
        const pattern = `%${query.search}%`;
        conditions.push(
          or(
            ilike(suppliers.name, pattern),
            ilike(suppliers.contactPerson, pattern),
            ilike(suppliers.phone, pattern),
            ilike(suppliers.gstin, pattern),
          )!,
        );
      }

      const whereClause = and(...conditions);

      const [{ count }] = await tx
        .select({ count: sql<number>`count(*)::int` })
        .from(suppliers)
        .where(whereClause);

      const orderDir = query.sortOrder === 'asc' ? asc : desc;
      const orderColumn =
        query.sortBy === 'name' ? orderDir(suppliers.name) : orderDir(suppliers.createdAt);

      const rows = await tx
        .select({
          id: suppliers.id,
          name: suppliers.name,
          contactPerson: suppliers.contactPerson,
          phone: suppliers.phone,
          email: suppliers.email,
          address: suppliers.address,
          gstin: suppliers.gstin,
          state: suppliers.state,
          pinCode: suppliers.pinCode,
          openingBalance: suppliers.openingBalance,
          creditLimit: suppliers.creditLimit,
          paymentTerms: suppliers.paymentTerms,
          notes: suppliers.notes,
          status: suppliers.status,
          createdAt: suppliers.createdAt,
          outstandingAmount: supplierBalance(organizationId),
        })
        .from(suppliers)
        .where(whereClause)
        .orderBy(orderColumn)
        .limit(query.limit)
        .offset((query.page - 1) * query.limit);

      return buildPaginatedResult(rows, count, query.page, query.limit);
    });
  }

  /** `seesPayments`: staff without that right get the amount that is due, but not every payment. */
  async getSupplierDetails(organizationId: string, supplierId: string, seesPayments = true) {
    return this.dbProvider.withTenant(organizationId, async (tx) => {
      const [found] = await tx
        .select({ supplier: suppliers, balance: supplierBalance(organizationId) })
        .from(suppliers)
        .where(and(eq(suppliers.id, supplierId), eq(suppliers.organizationId, organizationId)))
        .limit(1);
      if (!found) throw new NotFoundError('Supplier not found');

      const bills = await tx
        .select()
        .from(purchases)
        .where(
          and(
            eq(purchases.organizationId, organizationId),
            eq(purchases.supplierId, supplierId),
            isNull(purchases.deletedAt),
          ),
        )
        .orderBy(desc(purchases.purchaseDate), desc(purchases.createdAt));

      const supplierPayments = seesPayments
        ? await tx
            .select()
            .from(payments)
            .where(
              and(
                eq(payments.organizationId, organizationId),
                eq(payments.supplierId, supplierId),
                isNull(payments.deletedAt),
              ),
            )
            .orderBy(desc(payments.paymentDate), desc(payments.createdAt))
        : [];

      const returns = await tx
        .select()
        .from(purchaseReturns)
        .where(
          and(
            eq(purchaseReturns.organizationId, organizationId),
            eq(purchaseReturns.supplierId, supplierId),
          ),
        )
        .orderBy(desc(purchaseReturns.returnDate), desc(purchaseReturns.createdAt));

      const notes = await tx
        .select()
        .from(debitNotes)
        .where(
          and(
            eq(debitNotes.organizationId, organizationId),
            eq(debitNotes.supplierId, supplierId),
            isNull(debitNotes.deletedAt),
          ),
        )
        .orderBy(desc(debitNotes.issueDate));
      const openNotes = notes
        .filter((n) => ['issued', 'partially_applied'].includes(n.status))
        .reduce((acc, n) => acc.plus(dec(n.remainingAmount)), dec(0));

      const opening = dec(found.supplier.openingBalance);
      const entries = seesPayments
        ? (
            await tx.execute(sql`
              SELECT e.day::text AS date, e.kind AS type, e.document_id AS "documentId", e.number AS reference,
                     e.note AS notes, e.debit::numeric(14,2)::text AS debit, e.credit::numeric(14,2)::text AS credit,
                     (${opening.toFixed(2)}::numeric + SUM(e.credit - e.debit) OVER (
                       ORDER BY e.day, e.created_at, e.number ROWS UNBOUNDED PRECEDING
                     ))::numeric(14,2)::text AS balance
              FROM ${supplierEntries(organizationId)} e
              WHERE e.party_id = ${supplierId}
              ORDER BY e.day, e.created_at, e.number
            `)
          ).rows
        : [];
      const ledger =
        seesPayments && !opening.isZero()
          ? [
              {
                date: null,
                type: 'opening',
                documentId: null,
                reference: '',
                notes: '',
                debit: '0.00',
                credit: round2(opening),
                balance: round2(opening),
              },
              ...entries,
            ]
          : entries;

      return {
        supplier: found.supplier,
        purchases: bills,
        payments: supplierPayments,
        returns,
        debitNotes: notes,
        openDebitBalance: round2(openNotes),
        outstandingAmount: found.balance,
        ledger,
      };
    });
  }

  async getPayablesAgeing(organizationId: string) {
    return this.dbProvider.withTenant(organizationId, async (tx) => {
      const today = todayIsoDate();
      const rows = await tx
        .select({
          purchaseId: purchases.id,
          purchaseNumber: purchases.purchaseNumber,
          purchaseDate: purchases.purchaseDate,
          dueDate: purchases.dueDate,
          supplierId: purchases.supplierId,
          supplierName: purchases.supplierNameSnapshot,
          grandTotal: purchases.grandTotal,
          balanceDue: purchases.balanceDue,
          daysOverdue: sql<number>`CASE WHEN ${purchases.dueDate} IS NOT NULL THEN GREATEST((${today}::date - ${purchases.dueDate}::date), 0) ELSE GREATEST((${today}::date - ${purchases.purchaseDate}::date), 0) END::int`,
          isPastDue: sql<boolean>`${purchases.dueDate} IS NOT NULL AND ${purchases.dueDate} < ${today}`,
        })
        .from(purchases)
        .where(
          and(
            eq(purchases.organizationId, organizationId),
            openPurchase('purchases'),
          ),
        )
        // The longest waiting first.
        .orderBy(sql`COALESCE(${purchases.dueDate}, ${purchases.purchaseDate})`);

      const buckets = {
        current: dec(0),
        days1To30: dec(0),
        days31To60: dec(0),
        days61To90: dec(0),
        days90Plus: dec(0),
        total: dec(0),
      };

      for (const r of rows) {
        const amt = dec(r.balanceDue);
        buckets.total = buckets.total.plus(amt);
        if (!r.isPastDue || r.daysOverdue <= 0) {
          buckets.current = buckets.current.plus(amt);
        } else if (r.daysOverdue <= 30) {
          buckets.days1To30 = buckets.days1To30.plus(amt);
        } else if (r.daysOverdue <= 60) {
          buckets.days31To60 = buckets.days31To60.plus(amt);
        } else if (r.daysOverdue <= 90) {
          buckets.days61To90 = buckets.days61To90.plus(amt);
        } else {
          buckets.days90Plus = buckets.days90Plus.plus(amt);
        }
      }

      const net = await tx.execute(sql`
        SELECT (d.owed - d.ahead)::text AS net FROM ${duesTotals(organizationId, 'suppliers')} d`);
      const due = dec((net.rows[0] as { net: string }).net);

      return {
        summary: {
          // Opening balances and vouchers, less the money paid ahead and credit that is still open.
          notOnBills: round2(due.minus(buckets.total)),
          due: round2(due),
          current: round2(buckets.current),
          days1To30: round2(buckets.days1To30),
          days31To60: round2(buckets.days31To60),
          days61To90: round2(buckets.days61To90),
          days90Plus: round2(buckets.days90Plus),
          total: round2(buckets.total),
          overdueCount: rows.filter((r) => r.isPastDue).length,
        },
        purchases: rows,
      };
    });
  }

  async createSupplier(organizationId: string, userId: string, input: SupplierInput) {
    const problem = taxPlaceProblem(input);
    if (problem) throw new BadRequestError(problem);
    return this.dbProvider.withTenant(organizationId, async (tx) => {
      const [created] = await tx
        .insert(suppliers)
        .values({
          organizationId,
          name: input.name,
          contactPerson: input.contactPerson || null,
          phone: input.phone || null,
          email: input.email || null,
          address: input.address || null,
          gstin: input.gstin ? input.gstin.toUpperCase() : null,
          state: taxState(input),
          pinCode: input.pinCode || null,
          openingBalance: round2(input.openingBalance ?? 0),
          creditLimit: round2(input.creditLimit ?? 0),
          paymentTerms: input.paymentTerms || 'Due on Receipt',
          notes: input.notes || null,
        })
        .returning();

      await writeAuditLog(tx, {
        organizationId,
        userId,
        action: 'supplier.created',
        entityType: 'supplier',
        entityId: created.id,
      });

      return created;
    });
  }

  async updateSupplier(
    organizationId: string,
    userId: string,
    supplierId: string,
    input: Partial<SupplierInput>,
  ) {
    return this.dbProvider.withTenant(organizationId, async (tx) => {
      const patch: Record<string, unknown> = { updatedAt: new Date() };
      const [before] = await tx
        .select({ opening: suppliers.openingBalance, gstin: suppliers.gstin, state: suppliers.state })
        .from(suppliers)
        .where(and(eq(suppliers.id, supplierId), eq(suppliers.organizationId, organizationId)));
      if (!before) throw new NotFoundError('Supplier not found');
      if (
        input.openingBalance !== undefined &&
        dec(before.opening).toFixed(2) !== round2(input.openingBalance)
      ) {
        await assertOpeningMayChange(tx, organizationId);
      }
      const place = {
        gstin: input.gstin === undefined ? before.gstin : input.gstin || null,
        state: input.state === undefined ? before.state : input.state || null,
      };
      // Older records may hold a state typed by hand. It is asked for again when it is changed.
      if (place.gstin !== before.gstin || place.state !== before.state) {
        const problem = taxPlaceProblem(place);
        if (problem) throw new BadRequestError(problem);
        patch.gstin = place.gstin;
        patch.state = taxState(place);
      }
      if (input.name !== undefined) patch.name = input.name;
      if (input.contactPerson !== undefined) patch.contactPerson = input.contactPerson || null;
      if (input.phone !== undefined) patch.phone = input.phone || null;
      if (input.email !== undefined) patch.email = input.email || null;
      if (input.address !== undefined) patch.address = input.address || null;
      if (input.pinCode !== undefined) patch.pinCode = input.pinCode || null;
      if (input.openingBalance !== undefined) patch.openingBalance = round2(input.openingBalance);
      if (input.creditLimit !== undefined) patch.creditLimit = round2(input.creditLimit);
      if (input.paymentTerms !== undefined) patch.paymentTerms = input.paymentTerms || 'Due on Receipt';
      if (input.notes !== undefined) patch.notes = input.notes || null;

      const [updated] = await tx
        .update(suppliers)
        .set(patch)
        .where(and(eq(suppliers.id, supplierId), eq(suppliers.organizationId, organizationId)))
        .returning();

      if (!updated) throw new NotFoundError('Supplier not found');

      await writeAuditLog(tx, {
        organizationId,
        userId,
        action: 'supplier.updated',
        entityType: 'supplier',
        entityId: supplierId,
      });

      return updated;
    });
  }

  async archiveSupplier(organizationId: string, userId: string, supplierId: string) {
    return this.dbProvider.withTenant(organizationId, async (tx) => {
      const [found] = await tx
        .select({ name: suppliers.name, balance: supplierBalance(organizationId) })
        .from(suppliers)
        .where(and(eq(suppliers.id, supplierId), eq(suppliers.organizationId, organizationId)))
        .limit(1);
      if (found && Number(found.balance) !== 0) {
        throw new ConflictError(
          Number(found.balance) > 0
            ? `You still owe ${found.name} ${found.balance}. Settle it first`
            : `${found.name} still has ${dec(found.balance).abs().toFixed(2)} of yours. Use it or get it back first`,
        );
      }
      const [updated] = await tx
        .update(suppliers)
        .set({ status: 'archived', deletedAt: new Date(), updatedAt: new Date() })
        .where(
          and(
            eq(suppliers.id, supplierId),
            eq(suppliers.organizationId, organizationId),
            isNull(suppliers.deletedAt),
          ),
        )
        .returning();

      if (!updated) throw new NotFoundError('Supplier not found');

      await writeAuditLog(tx, {
        organizationId,
        userId,
        action: 'supplier.archived',
        entityType: 'supplier',
        entityId: supplierId,
      });

      return updated;
    });
  }

  async restoreSupplier(organizationId: string, userId: string, supplierId: string) {
    return this.dbProvider.withTenant(organizationId, async (tx) => {
      const [updated] = await tx
        .update(suppliers)
        .set({ status: 'active', deletedAt: null, updatedAt: new Date() })
        .where(
          and(
            eq(suppliers.id, supplierId),
            eq(suppliers.organizationId, organizationId),
            eq(suppliers.status, 'archived'),
          ),
        )
        .returning();
      if (!updated) throw new NotFoundError('Supplier not found');
      await writeAuditLog(tx, {
        organizationId,
        userId,
        action: 'supplier.restored',
        entityType: 'supplier',
        entityId: supplierId,
      });
      return updated;
    });
  }
}
