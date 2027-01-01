import { and, asc, desc, eq, ilike, inArray, isNull, ne, or, sql } from 'drizzle-orm';
import {
  creditNotes,
  customers,
  payments,
  salesInvoices,
  salesReturns,
} from '../../database/schema.js';
import type { DatabaseProvider } from '../../providers/interfaces.js';
import { writeAuditLog } from '../../utils/audit.js';
import { BadRequestError, ConflictError, NotFoundError } from '../../utils/errors.js';
import { taxPlaceProblem, taxState } from '../../utils/gst.js';
import { customerBalance, customerEntries, duesTotals, openSale } from '../../utils/ledger.js';
import { dec, round2, todayIsoDate } from '../../utils/money.js';
import { assertOpeningMayChange } from '../../utils/periodLock.js';
import { buildPaginatedResult } from '../../utils/pagination.js';
import { assertOwnImage } from '../businessImages/businessImage.service.js';

export interface CustomerInput {
  name: string;
  customerType?: string;
  phone?: string | null;
  email?: string | null;
  billingAddress?: string | null;
  shippingAddress?: string | null;
  gstin?: string | null;
  state?: string | null;
  pinCode?: string | null;
  openingBalance?: number;
  creditLimit?: number;
  paymentTerms?: string | null;
  logoUrl?: string | null;
  priceListId?: string | null;
  defaultDiscountPercent?: number;
  notes?: string | null;
}

/** Customers: their details, ledger, dues by age, and archiving. */
export class CustomerService {
  constructor(private readonly dbProvider: DatabaseProvider) {}

  async listCustomers(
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
      const conditions = [eq(customers.organizationId, organizationId)];

      if (query.status === 'archived') {
        conditions.push(eq(customers.status, 'archived'));
      } else if (query.status !== 'all') {
        conditions.push(eq(customers.status, 'active'));
        conditions.push(isNull(customers.deletedAt));
      }

      if (query.search) {
        const pattern = `%${query.search}%`;
        conditions.push(
          or(
            ilike(customers.name, pattern),
            ilike(customers.phone, pattern),
            ilike(customers.email, pattern),
            ilike(customers.gstin, pattern),
          )!,
        );
      }

      const whereClause = and(...conditions);

      const [{ count }] = await tx
        .select({ count: sql<number>`count(*)::int` })
        .from(customers)
        .where(whereClause);

      const orderDir = query.sortOrder === 'asc' ? asc : desc;
      const orderColumn =
        query.sortBy === 'name' ? orderDir(customers.name) : orderDir(customers.createdAt);

      const rows = await tx
        .select({
          id: customers.id,
          name: customers.name,
          customerType: customers.customerType,
          phone: customers.phone,
          email: customers.email,
          billingAddress: customers.billingAddress,
          shippingAddress: customers.shippingAddress,
          gstin: customers.gstin,
          state: customers.state,
          pinCode: customers.pinCode,
          openingBalance: customers.openingBalance,
          creditLimit: customers.creditLimit,
          paymentTerms: customers.paymentTerms,
          logoUrl: customers.logoUrl,
          notes: customers.notes,
          status: customers.status,
          createdAt: customers.createdAt,
          outstandingAmount: customerBalance(organizationId),
        })
        .from(customers)
        .where(whereClause)
        .orderBy(orderColumn)
        .limit(query.limit)
        .offset((query.page - 1) * query.limit);

      return buildPaginatedResult(rows, count, query.page, query.limit);
    });
  }

  /** `seesPayments`: staff without that right get the amount that is due, but not every payment. */
  async getCustomerDetails(organizationId: string, customerId: string, seesPayments = true) {
    return this.dbProvider.withTenant(organizationId, async (tx) => {
      const [found] = await tx
        .select({ customer: customers, balance: customerBalance(organizationId) })
        .from(customers)
        .where(and(eq(customers.id, customerId), eq(customers.organizationId, organizationId)))
        .limit(1);
      if (!found) throw new NotFoundError('Customer not found');

      const bills = await tx
        .select()
        .from(salesInvoices)
        .where(
          and(
            eq(salesInvoices.organizationId, organizationId),
            eq(salesInvoices.customerId, customerId),
            isNull(salesInvoices.deletedAt),
            inArray(salesInvoices.docType, ['tax_invoice', 'pos_bill', 'export_tax', 'sales_adjustment']),
          ),
        )
        .orderBy(desc(salesInvoices.invoiceDate), desc(salesInvoices.createdAt));

      const customerPayments = seesPayments
        ? await tx
            .select()
            .from(payments)
            .where(
              and(
                eq(payments.organizationId, organizationId),
                eq(payments.customerId, customerId),
                isNull(payments.deletedAt),
              ),
            )
            .orderBy(desc(payments.paymentDate), desc(payments.createdAt))
        : [];

      const returns = await tx
        .select()
        .from(salesReturns)
        .where(
          and(
            eq(salesReturns.organizationId, organizationId),
            eq(salesReturns.customerId, customerId),
          ),
        )
        .orderBy(desc(salesReturns.returnDate), desc(salesReturns.createdAt));

      const notes = await tx
        .select()
        .from(creditNotes)
        .where(
          and(
            eq(creditNotes.organizationId, organizationId),
            eq(creditNotes.customerId, customerId),
            isNull(creditNotes.deletedAt),
          ),
        )
        .orderBy(desc(creditNotes.issueDate));
      const openNotes = notes
        .filter((n) => ['issued', 'partially_applied'].includes(n.status))
        .reduce((acc, n) => acc.plus(dec(n.remainingAmount)), dec(0));

      const opening = dec(found.customer.openingBalance);
      const entries = seesPayments
        ? (
            await tx.execute(sql`
              SELECT e.day::text AS date, e.kind AS type, e.document_id AS "documentId", e.number AS reference,
                     e.note AS notes, e.debit::numeric(14,2)::text AS debit, e.credit::numeric(14,2)::text AS credit,
                     (${opening.toFixed(2)}::numeric + SUM(e.debit - e.credit) OVER (
                       ORDER BY e.day, e.created_at, e.number ROWS UNBOUNDED PRECEDING
                     ))::numeric(14,2)::text AS balance
              FROM ${customerEntries(organizationId)} e
              WHERE e.party_id = ${customerId}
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
                debit: round2(opening),
                credit: '0.00',
                balance: round2(opening),
              },
              ...entries,
            ]
          : entries;

      return {
        customer: found.customer,
        invoices: bills,
        payments: customerPayments,
        returns,
        creditNotes: notes,
        openCreditBalance: round2(openNotes),
        outstandingAmount: found.balance,
        ledger,
      };
    });
  }

  async getReceivablesAgeing(organizationId: string) {
    return this.dbProvider.withTenant(organizationId, async (tx) => {
      const today = todayIsoDate();
      const rows = await tx
        .select({
          invoiceId: salesInvoices.id,
          invoiceNumber: salesInvoices.invoiceNumber,
          invoiceDate: salesInvoices.invoiceDate,
          dueDate: salesInvoices.dueDate,
          customerId: salesInvoices.customerId,
          customerName: salesInvoices.customerNameSnapshot,
          // In rupees, also for bills in another currency.
          grandTotal: sql<string>`ROUND(${salesInvoices.grandTotal} * ${salesInvoices.exchangeRate}, 2)`,
          balanceDue: sql<string>`ROUND(${salesInvoices.balanceDue} * ${salesInvoices.exchangeRate}, 2)`,
          daysOverdue: sql<number>`CASE WHEN ${salesInvoices.dueDate} IS NOT NULL THEN GREATEST((${today}::date - ${salesInvoices.dueDate}::date), 0) ELSE GREATEST((${today}::date - ${salesInvoices.invoiceDate}::date), 0) END::int`,
          isPastDue: sql<boolean>`${salesInvoices.dueDate} IS NOT NULL AND ${salesInvoices.dueDate} < ${today}`,
        })
        .from(salesInvoices)
        .where(
          and(
            eq(salesInvoices.organizationId, organizationId),
            openSale('sales_invoices'),
          ),
        )
        // The longest waiting first.
        .orderBy(sql`COALESCE(${salesInvoices.dueDate}, ${salesInvoices.invoiceDate})`);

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
        SELECT (d.owed - d.ahead)::text AS net FROM ${duesTotals(organizationId, 'customers')} d`);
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
        invoices: rows,
      };
    });
  }

  async createCustomer(organizationId: string, userId: string, input: CustomerInput) {
    const problem = taxPlaceProblem(input);
    if (problem) throw new BadRequestError(problem);
    return this.dbProvider.withTenant(organizationId, async (tx) => {
      const [created] = await tx
        .insert(customers)
        .values({
          organizationId,
          name: input.name,
          customerType: input.customerType || 'retail',
          phone: input.phone || null,
          email: input.email || null,
          billingAddress: input.billingAddress || null,
          shippingAddress: input.shippingAddress || null,
          gstin: input.gstin ? input.gstin.toUpperCase() : null,
          state: taxState(input),
          pinCode: input.pinCode || null,
          openingBalance: round2(input.openingBalance ?? 0),
          creditLimit: round2(input.creditLimit ?? 0),
          paymentTerms: input.paymentTerms || 'Due on Receipt',
          logoUrl: await assertOwnImage(tx, organizationId, 'company_logo', input.logoUrl),
          notes: input.notes || null,
        })
        .returning();

      await writeAuditLog(tx, {
        organizationId,
        userId,
        action: 'customer.created',
        entityType: 'customer',
        entityId: created.id,
      });

      return created;
    });
  }

  async updateCustomer(
    organizationId: string,
    userId: string,
    customerId: string,
    input: Partial<CustomerInput>,
  ) {
    return this.dbProvider.withTenant(organizationId, async (tx) => {
      const patch: Record<string, unknown> = { updatedAt: new Date() };
      const [before] = await tx
        .select({ opening: customers.openingBalance, gstin: customers.gstin, state: customers.state })
        .from(customers)
        .where(and(eq(customers.id, customerId), eq(customers.organizationId, organizationId)));
      if (!before) throw new NotFoundError('Customer not found');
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
      if (input.customerType !== undefined) patch.customerType = input.customerType;
      if (input.phone !== undefined) patch.phone = input.phone || null;
      if (input.email !== undefined) patch.email = input.email || null;
      if (input.billingAddress !== undefined) patch.billingAddress = input.billingAddress || null;
      if (input.shippingAddress !== undefined) patch.shippingAddress = input.shippingAddress || null;
      if (input.logoUrl !== undefined) {
        patch.logoUrl = await assertOwnImage(tx, organizationId, 'company_logo', input.logoUrl);
      }
      if (input.pinCode !== undefined) patch.pinCode = input.pinCode || null;
      if (input.openingBalance !== undefined) patch.openingBalance = round2(input.openingBalance);
      if (input.creditLimit !== undefined) patch.creditLimit = round2(input.creditLimit);
      if (input.paymentTerms !== undefined) patch.paymentTerms = input.paymentTerms || 'Due on Receipt';
      if (input.notes !== undefined) patch.notes = input.notes || null;

      const [updated] = await tx
        .update(customers)
        .set(patch)
        .where(
          and(
            eq(customers.id, customerId),
            eq(customers.organizationId, organizationId),
            ne(customers.status, 'deleted'),
          ),
        )
        .returning();

      if (!updated) throw new NotFoundError('Customer not found');

      await writeAuditLog(tx, {
        organizationId,
        userId,
        action: 'customer.updated',
        entityType: 'customer',
        entityId: customerId,
      });

      return updated;
    });
  }

  async archiveCustomer(organizationId: string, userId: string, customerId: string) {
    return this.dbProvider.withTenant(organizationId, async (tx) => {
      const [found] = await tx
        .select({ name: customers.name, balance: customerBalance(organizationId) })
        .from(customers)
        .where(and(eq(customers.id, customerId), eq(customers.organizationId, organizationId)))
        .limit(1);
      if (found && Number(found.balance) !== 0) {
        throw new ConflictError(
          Number(found.balance) > 0
            ? `${found.name} still owes ${found.balance}. Settle it first`
            : `${found.name} paid ${dec(found.balance).abs().toFixed(2)} ahead. Use it or give it back first`,
        );
      }
      const [updated] = await tx
        .update(customers)
        .set({ status: 'archived', deletedAt: new Date(), updatedAt: new Date() })
        .where(
          and(
            eq(customers.id, customerId),
            eq(customers.organizationId, organizationId),
            isNull(customers.deletedAt),
          ),
        )
        .returning();

      if (!updated) throw new NotFoundError('Customer not found');

      await writeAuditLog(tx, {
        organizationId,
        userId,
        action: 'customer.archived',
        entityType: 'customer',
        entityId: customerId,
      });

      return updated;
    });
  }

  async restoreCustomer(organizationId: string, userId: string, customerId: string) {
    return this.dbProvider.withTenant(organizationId, async (tx) => {
      const [updated] = await tx
        .update(customers)
        .set({ status: 'active', deletedAt: null, updatedAt: new Date() })
        .where(
          and(
            eq(customers.id, customerId),
            eq(customers.organizationId, organizationId),
            eq(customers.status, 'archived'),
          ),
        )
        .returning();
      if (!updated) throw new NotFoundError('Customer not found');
      await writeAuditLog(tx, {
        organizationId,
        userId,
        action: 'customer.restored',
        entityType: 'customer',
        entityId: customerId,
      });
      return updated;
    });
  }
}
