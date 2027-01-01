import { and, asc, desc, eq, ilike, isNull, ne, or, sql } from 'drizzle-orm';
import {
  approvalRequests,
  bankAccounts,
  expenseCategories,
  expenses,
  organizations,
  users,
} from '../../database/schema.js';
import type { AppDb, DatabaseProvider } from '../../providers/interfaces.js';
import { writeAuditLog } from '../../utils/audit.js';
import { assertNotFuture } from '../../utils/dateRules.js';
import { BadRequestError, ConflictError, NotFoundError } from '../../utils/errors.js';
import { getFinancialYear, round2, todayIsoDate } from '../../utils/money.js';
import { buildPaginatedResult } from '../../utils/pagination.js';
import { assertNotPeriodLocked } from '../../utils/periodLock.js';
import { nextSequentialNumber } from '../../utils/sequences.js';
import { assertMayApprove, closeRequests } from '../approvals/mayApprove.js';
import { DEFAULT_EXPENSE_CATEGORIES } from '../organizations/constants.js';
import { userHasPermission } from '../organizations/effectivePermissions.js';
import { paymentAccount } from '../payments/settlement.js';
import { canChargeGst } from '../../utils/gst.js';

type Method = 'cash' | 'upi' | 'card' | 'bank_transfer' | 'cheque';

export interface ExpenseInput {
  categoryId: string;
  expenseDate?: string;
  vendorName?: string;
  vendorGstin?: string;
  title: string;
  amount: number;
  /** The part of the amount that is GST and is claimed back. */
  gstAmount?: number;
  paymentMethod?: Method;
  bankAccountId?: string | null;
  referenceNumber?: string;
}

export interface CreateExpenseInput extends ExpenseInput {
  status?: 'draft' | 'approved' | 'paid';
  submitForApproval?: boolean;
}

interface ExpenseFilter {
  search?: string;
  status?: string;
  categoryId?: string;
  fromDate?: string;
  toDate?: string;
}

const STATUS_WORDS: Record<string, string> = {
  draft: 'a draft',
  pending_approval: 'waiting for approval',
  approved: 'approved',
  paid: 'paid',
  cancelled: 'cancelled',
};

/** Expenses and their categories: add, change, approve, pay and cancel. */
export class ExpenseService {
  constructor(private readonly dbProvider: DatabaseProvider) {}

  async listCategories(organizationId: string) {
    return this.dbProvider.withTenant(organizationId, async (tx) => {
      const existing = await tx
        .select()
        .from(expenseCategories)
        .where(
          and(
            eq(expenseCategories.organizationId, organizationId),
            eq(expenseCategories.isActive, true),
          ),
        )
        .orderBy(asc(expenseCategories.name));

      if (existing.length > 0) return existing;

      await tx
        .insert(expenseCategories)
        .values(
          DEFAULT_EXPENSE_CATEGORIES.map((name) => ({
            organizationId,
            name,
            isSystem: true,
          })),
        )
        .onConflictDoNothing();

      return tx
        .select()
        .from(expenseCategories)
        .where(
          and(
            eq(expenseCategories.organizationId, organizationId),
            eq(expenseCategories.isActive, true),
          ),
        )
        .orderBy(asc(expenseCategories.name));
    });
  }

  async createCategory(organizationId: string, userId: string, input: { name: string }) {
    return this.dbProvider.withTenant(organizationId, async (tx) => {
      const dup = await tx
        .select({ id: expenseCategories.id })
        .from(expenseCategories)
        .where(
          and(
            eq(expenseCategories.organizationId, organizationId),
            sql`LOWER(${expenseCategories.name}) = LOWER(${input.name})`,
          ),
        )
        .limit(1);
      if (dup.length > 0) {
        throw new ConflictError(`Expense category "${input.name}" already exists`);
      }

      const [created] = await tx
        .insert(expenseCategories)
        .values({
          organizationId,
          name: input.name,
          isSystem: false,
        })
        .returning();

      await writeAuditLog(tx, {
        organizationId,
        userId,
        action: 'expense_category.created',
        entityType: 'expense_category',
        entityId: created.id,
      });

      return created;
    });
  }

  async updateCategory(
    organizationId: string,
    userId: string,
    categoryId: string,
    input: { name?: string; isActive?: boolean },
  ) {
    return this.dbProvider.withTenant(organizationId, async (tx) => {
      if (input.name) {
        const [same] = await tx
          .select({ id: expenseCategories.id })
          .from(expenseCategories)
          .where(
            and(
              eq(expenseCategories.organizationId, organizationId),
              ne(expenseCategories.id, categoryId),
              sql`LOWER(${expenseCategories.name}) = LOWER(${input.name})`,
            ),
          )
          .limit(1);
        if (same) throw new ConflictError(`Expense category "${input.name}" already exists`);
      }
      const [updated] = await tx
        .update(expenseCategories)
        .set(input)
        .where(
          and(
            eq(expenseCategories.id, categoryId),
            eq(expenseCategories.organizationId, organizationId),
          ),
        )
        .returning();
      if (!updated) throw new NotFoundError('Expense category not found');
      await writeAuditLog(tx, {
        organizationId,
        userId,
        action: 'expense_category.updated',
        entityType: 'expense_category',
        entityId: categoryId,
        metadata: input,
      });
      return updated;
    });
  }

  private filter(organizationId: string, query: ExpenseFilter) {
    const conditions = [eq(expenses.organizationId, organizationId), isNull(expenses.deletedAt)];
    if (query.status && query.status !== 'all') {
      conditions.push(eq(expenses.status, query.status));
    }
    if (query.categoryId) conditions.push(eq(expenses.categoryId, query.categoryId));
    if (query.fromDate) conditions.push(sql`${expenses.expenseDate} >= ${query.fromDate}`);
    if (query.toDate) conditions.push(sql`${expenses.expenseDate} <= ${query.toDate}`);
    if (query.search) {
      const p = `%${query.search}%`;
      conditions.push(
        or(
          ilike(expenses.expenseNumber, p),
          ilike(expenses.description, p),
          ilike(expenses.vendorPayee, p),
          ilike(expenses.referenceNumber, p),
        )!,
      );
    }
    return and(...conditions);
  }

  async listExpenses(
    organizationId: string,
    query: ExpenseFilter & { page: number; limit: number },
  ) {
    return this.dbProvider.withTenant(organizationId, async (tx) => {
      const whereClause = this.filter(organizationId, query);
      const [{ count }] = await tx
        .select({ count: sql<number>`count(*)::int` })
        .from(expenses)
        .where(whereClause);

      const rows = await tx
        .select({
          id: expenses.id,
          expenseNumber: expenses.expenseNumber,
          expenseDate: expenses.expenseDate,
          categoryId: expenses.categoryId,
          categoryName: expenseCategories.name,
          vendorName: expenses.vendorPayee,
          title: expenses.description,
          amount: expenses.amount,
          totalAmount: expenses.amount,
          paymentMethod: expenses.paymentMethod,
          referenceNumber: expenses.referenceNumber,
          bankAccountId: expenses.bankAccountId,
          accountName: bankAccounts.accountName,
          paidDate: expenses.paidDate,
          gstAmount: expenses.gstAmount,
          vendorGstin: expenses.vendorGstin,
          status: expenses.status,
          createdBy: expenses.createdBy,
          approvedAt: expenses.approvedAt,
          createdByName: users.fullName,
          createdAt: expenses.createdAt,
        })
        .from(expenses)
        .innerJoin(expenseCategories, eq(expenseCategories.id, expenses.categoryId))
        .innerJoin(users, eq(users.id, expenses.createdBy))
        .leftJoin(bankAccounts, eq(bankAccounts.id, expenses.bankAccountId))
        .where(whereClause)
        .orderBy(desc(expenses.expenseDate), desc(expenses.createdAt))
        .limit(query.limit)
        .offset((query.page - 1) * query.limit);

      return buildPaginatedResult(rows, count, query.page, query.limit);
    });
  }

  /** Totals of the same rows as the list. Drafts and waiting ones are not costs yet. */
  async getExpenseSummary(organizationId: string, query: ExpenseFilter) {
    return this.dbProvider.withTenant(organizationId, async (tx) => {
      const counted = sql`${expenses.status} IN ('approved', 'paid')`;
      const byCategory = await tx
        .select({
          categoryId: expenseCategories.id,
          categoryName: expenseCategories.name,
          totalAmount: sql<string>`COALESCE(SUM(${expenses.amount}) FILTER (WHERE ${counted}), 0)`,
          paidAmount: sql<string>`COALESCE(SUM(${expenses.amount}) FILTER (WHERE ${expenses.status} = 'paid'), 0)`,
          waitingAmount: sql<string>`COALESCE(SUM(${expenses.amount}) FILTER (WHERE ${expenses.status} IN ('draft', 'pending_approval')), 0)`,
          count: sql<number>`(COUNT(*) FILTER (WHERE ${counted}))::int`,
        })
        .from(expenses)
        .innerJoin(expenseCategories, eq(expenseCategories.id, expenses.categoryId))
        .where(this.filter(organizationId, query))
        .groupBy(expenseCategories.id, expenseCategories.name)
        .orderBy(desc(sql`COALESCE(SUM(${expenses.amount}) FILTER (WHERE ${counted}), 0)`));

      const sum = (key: 'totalAmount' | 'paidAmount' | 'waitingAmount') =>
        round2(byCategory.reduce((acc, c) => acc + Number(c[key]), 0));
      return {
        totalAmount: sum('totalAmount'),
        totalPaid: sum('paidAmount'),
        totalWaiting: sum('waitingAmount'),
        byCategory: byCategory.filter((c) => c.count > 0),
      };
    });
  }

  /** What every expense has to satisfy, new or edited. */
  private async checked(
    tx: AppDb,
    organizationId: string,
    input: ExpenseInput,
    ownId?: string,
  ) {
    const [cat] = await tx
      .select()
      .from(expenseCategories)
      .where(
        and(
          eq(expenseCategories.id, input.categoryId),
          eq(expenseCategories.organizationId, organizationId),
        ),
      )
      .limit(1);
    if (!cat) throw new BadRequestError('Choose an expense category');

    const [org] = await tx
      .select({
        fyStart: organizations.financialYearStartMonth,
        gstRegistered: organizations.gstRegistered,
        gstin: organizations.gstin,
      })
      .from(organizations)
      .where(eq(organizations.id, organizationId))
      .limit(1);

    const expenseDate = input.expenseDate || todayIsoDate();
    assertNotFuture('expenseDate', 'The expense date', expenseDate);
    await assertNotPeriodLocked(tx, organizationId, expenseDate);

    const gst = Number(input.gstAmount ?? 0);
    if (gst > 0) {
      if (!canChargeGst(org)) throw new BadRequestError('Add your GSTIN before you claim GST back');
      if (gst >= Number(input.amount)) {
        throw new BadRequestError('The GST has to be less than the whole amount');
      }
      if (!input.vendorGstin) throw new BadRequestError('Enter the GSTIN of who you paid to claim the GST');
    }

    if (input.referenceNumber) {
      const [same] = await tx
        .select({ number: expenses.expenseNumber })
        .from(expenses)
        .where(
          and(
            eq(expenses.organizationId, organizationId),
            isNull(expenses.deletedAt),
            ne(expenses.status, 'cancelled'),
            sql`LOWER(${expenses.referenceNumber}) = LOWER(${input.referenceNumber})`,
            sql`LOWER(COALESCE(${expenses.vendorPayee}, '')) = LOWER(${input.vendorName ?? ''})`,
            eq(expenses.amount, round2(input.amount)),
            ownId ? ne(expenses.id, ownId) : undefined,
          ),
        )
        .limit(1);
      if (same) {
        throw new ConflictError(
          `${same.number} already has this reference, payee and amount, so it looks like the same expense`,
        );
      }
    }

    return {
      fyStart: org?.fyStart ?? 4,
      values: {
        categoryId: cat.id,
        expenseDate,
        vendorPayee: input.vendorName || null,
        vendorGstin: input.vendorGstin?.toUpperCase() || null,
        description: input.title,
        amount: round2(input.amount),
        gstAmount: round2(gst),
        paymentMethod: input.paymentMethod || 'bank_transfer',
        referenceNumber: input.referenceNumber || null,
      },
    };
  }

  async createExpense(organizationId: string, userId: string, input: CreateExpenseInput) {
    return this.dbProvider.withTenant(organizationId, async (tx) => {
      const { fyStart, values } = await this.checked(tx, organizationId, input);
      const expenseNumber = await nextSequentialNumber(tx, {
        organizationId,
        sequenceType: 'expense',
        financialYear: getFinancialYear(values.expenseDate, fyStart),
        prefix: 'EXP',
      });
      const status = input.submitForApproval ? 'pending_approval' : (input.status ?? 'paid');
      const agreed = status === 'approved' || status === 'paid';

      const [created] = await tx
        .insert(expenses)
        .values({
          organizationId,
          expenseNumber,
          ...values,
          bankAccountId:
            status === 'paid'
              ? await paymentAccount(tx, organizationId, values.paymentMethod, input.bankAccountId)
              : null,
          paidDate: status === 'paid' ? values.expenseDate : null,
          status,
          approvedBy: agreed ? userId : null,
          approvedAt: agreed ? new Date() : null,
          createdBy: userId,
        })
        .returning();

      if (input.submitForApproval) {
        await tx.insert(approvalRequests).values({
          organizationId,
          entityType: 'expense',
          entityId: created.id,
          referenceNumber: created.expenseNumber,
          requestedAction: 'approve_expense',
          requestedBy: userId,
          status: 'pending',
          reason: `${input.title} (${values.amount})`,
          metadata: { expenseId: created.id, expenseNumber, amount: values.amount },
        });
      }

      await writeAuditLog(tx, {
        organizationId,
        userId,
        action: 'expense.created',
        entityType: 'expense',
        entityId: created.id,
        metadata: { expenseNumber, amount: values.amount, status },
      });

      return created;
    });
  }

  /** The expense, locked until the change is saved. */
  private async lockExpense(tx: AppDb, organizationId: string, expenseId: string) {
    const [exp] = await tx
      .select()
      .from(expenses)
      .where(
        and(
          eq(expenses.id, expenseId),
          eq(expenses.organizationId, organizationId),
          isNull(expenses.deletedAt),
        ),
      )
      .limit(1)
      .for('update');
    if (!exp) throw new NotFoundError('Expense not found');
    return exp;
  }

  async updateExpense(
    organizationId: string,
    userId: string,
    expenseId: string,
    input: ExpenseInput,
  ) {
    return this.dbProvider.withTenant(organizationId, async (tx) => {
      const exp = await this.lockExpense(tx, organizationId, expenseId);
      if (exp.status === 'cancelled') throw new ConflictError('A cancelled expense stays as it is');
      await assertNotPeriodLocked(tx, organizationId, exp.expenseDate);
      if (exp.paidDate) await assertNotPeriodLocked(tx, organizationId, exp.paidDate);
      const { values } = await this.checked(tx, organizationId, input, expenseId);
      if (
        exp.status === 'approved' &&
        values.amount !== exp.amount &&
        !(await userHasPermission(tx, organizationId, userId, 'approvals:edit'))
      ) {
        throw new ConflictError('The amount was approved. Cancel the expense and enter it again');
      }

      const [updated] = await tx
        .update(expenses)
        .set({
          ...values,
          ...(exp.status === 'paid'
            ? {
                bankAccountId: await paymentAccount(
                  tx,
                  organizationId,
                  values.paymentMethod,
                  input.bankAccountId,
                ),
                // Paid on the day of the expense, unless it was paid later.
                paidDate:
                  !exp.paidDate ||
                  exp.paidDate === exp.expenseDate ||
                  exp.paidDate < values.expenseDate
                    ? values.expenseDate
                    : exp.paidDate,
              }
            : {}),
          updatedAt: new Date(),
        })
        .where(eq(expenses.id, expenseId))
        .returning();
      if (exp.status === 'pending_approval') {
        await tx
          .update(approvalRequests)
          .set({
            reason: `${values.description} (${values.amount})`,
            metadata: { expenseId, expenseNumber: exp.expenseNumber, amount: values.amount },
          })
          .where(
            and(
              eq(approvalRequests.organizationId, organizationId),
              eq(approvalRequests.entityId, expenseId),
              eq(approvalRequests.status, 'pending'),
            ),
          );
      }
      await writeAuditLog(tx, {
        organizationId,
        userId,
        action: 'expense.updated',
        entityType: 'expense',
        entityId: expenseId,
        metadata: { from: exp.amount, to: values.amount },
      });
      return updated;
    });
  }

  async approveExpense(organizationId: string, userId: string, expenseId: string) {
    return this.dbProvider.withTenant(organizationId, async (tx) => {
      const exp = await this.lockExpense(tx, organizationId, expenseId);
      if (exp.status !== 'draft' && exp.status !== 'pending_approval') {
        throw new ConflictError(`The expense is already ${STATUS_WORDS[exp.status] ?? exp.status}`);
      }
      await assertNotPeriodLocked(tx, organizationId, exp.expenseDate);
      await assertMayApprove(
        tx,
        organizationId,
        userId,
        exp.status === 'pending_approval' ? exp.createdBy : null,
      );

      const [updated] = await tx
        .update(expenses)
        .set({ status: 'approved', approvedBy: userId, approvedAt: new Date(), updatedAt: new Date() })
        .where(eq(expenses.id, expenseId))
        .returning();
      await closeRequests(tx, organizationId, expenseId, userId, 'approved');
      await writeAuditLog(tx, {
        organizationId,
        userId,
        action: 'expense.approved',
        entityType: 'expense',
        entityId: expenseId,
      });
      return updated;
    });
  }

  async payExpense(
    organizationId: string,
    userId: string,
    expenseId: string,
    input: {
      paymentDate?: string;
      paymentMethod?: Method;
      bankAccountId?: string | null;
      referenceNumber?: string;
    } = {},
  ) {
    return this.dbProvider.withTenant(organizationId, async (tx) => {
      const exp = await this.lockExpense(tx, organizationId, expenseId);
      if (exp.status === 'cancelled' || exp.status === 'paid') {
        throw new ConflictError(`The expense is already ${STATUS_WORDS[exp.status]}`);
      }
      if (exp.status === 'pending_approval') {
        await assertMayApprove(tx, organizationId, userId, exp.createdBy);
      }
      const paidDate = input.paymentDate || todayIsoDate();
      assertNotFuture('paymentDate', 'The payment date', paidDate);
      await assertNotPeriodLocked(tx, organizationId, paidDate);
      const paymentMethod = input.paymentMethod ?? exp.paymentMethod;

      const [updated] = await tx
        .update(expenses)
        .set({
          status: 'paid',
          paidDate,
          paymentMethod,
          bankAccountId: await paymentAccount(tx, organizationId, paymentMethod, input.bankAccountId),
          referenceNumber: input.referenceNumber || exp.referenceNumber,
          approvedBy: exp.approvedBy ?? userId,
          approvedAt: exp.approvedAt ?? new Date(),
          updatedAt: new Date(),
        })
        .where(eq(expenses.id, expenseId))
        .returning();
      await closeRequests(tx, organizationId, expenseId, userId, 'approved');

      await writeAuditLog(tx, {
        organizationId,
        userId,
        action: 'expense.paid',
        entityType: 'expense',
        entityId: expenseId,
      });

      return updated;
    });
  }

  /** A cancelled expense stays in the list; the money is back in the account it was paid from. */
  async cancelExpense(organizationId: string, userId: string, expenseId: string) {
    return this.dbProvider.withTenant(organizationId, async (tx) => {
      const exp = await this.lockExpense(tx, organizationId, expenseId);
      if (exp.status === 'cancelled') throw new ConflictError('The expense is already cancelled');
      await assertNotPeriodLocked(tx, organizationId, exp.expenseDate);
      if (exp.paidDate) await assertNotPeriodLocked(tx, organizationId, exp.paidDate);

      const [updated] = await tx
        .update(expenses)
        .set({ status: 'cancelled', updatedAt: new Date() })
        .where(eq(expenses.id, expenseId))
        .returning();
      await closeRequests(tx, organizationId, expenseId, userId, 'cancelled', 'The expense was cancelled');

      await writeAuditLog(tx, {
        organizationId,
        userId,
        action: 'expense.cancelled',
        entityType: 'expense',
        entityId: expenseId,
        metadata: { status: exp.status, amount: exp.amount },
      });

      return updated;
    });
  }
}
