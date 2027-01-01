import { and, asc, desc, eq, ilike, inArray, isNull, ne, or, sql } from 'drizzle-orm';
import {
  accounts,
  bankAccounts,
  bankReconciliations,
  customers,
  journalVoucherLines,
  journalVouchers,
  organizations,
  suppliers,
} from '../../database/schema.js';
import type { AppDb, DatabaseProvider } from '../../providers/interfaces.js';
import { writeAuditLog } from '../../utils/audit.js';
import { assertNotFuture } from '../../utils/dateRules.js';
import { BadRequestError, ConflictError, NotFoundError } from '../../utils/errors.js';
import {
  accountEntries,
  customerEntries,
  duesTotals,
  expenseFlow,
  indianDay,
  purchaseFlow,
  salesFlow,
  stockWorth,
  supplierEntries,
} from '../../utils/ledger.js';
import { dec, financialYearStart, getFinancialYear, round2, todayIsoDate } from '../../utils/money.js';
import { buildPaginatedResult } from '../../utils/pagination.js';
import { assertNotPeriodLocked, assertOpeningMayChange } from '../../utils/periodLock.js';
import { nextSequentialNumber } from '../../utils/sequences.js';

const DEFAULT_COA = [
  { code: '1001', name: 'Cash in Hand', accountGroup: 'assets', subGroup: 'Cash & Equivalents', normalBalance: 'debit' },
  { code: '1010', name: 'Bank Accounts', accountGroup: 'assets', subGroup: 'Bank', normalBalance: 'debit' },
  { code: '1100', name: 'Accounts Receivable (Sundry Debtors)', accountGroup: 'assets', subGroup: 'Receivables', normalBalance: 'debit' },
  { code: '1200', name: 'Inventory Stock Asset', accountGroup: 'assets', subGroup: 'Current Assets', normalBalance: 'debit' },
  { code: '1300', name: 'Input GST Credit', accountGroup: 'assets', subGroup: 'Taxes Recoverable', normalBalance: 'debit' },
  { code: '1310', name: 'TDS Receivable', accountGroup: 'assets', subGroup: 'Taxes Recoverable', normalBalance: 'debit' },
  { code: '2000', name: 'Accounts Payable (Sundry Creditors)', accountGroup: 'liabilities', subGroup: 'Payables', normalBalance: 'credit' },
  { code: '2100', name: 'Output GST Payable', accountGroup: 'liabilities', subGroup: 'Tax Liabilities', normalBalance: 'credit' },
  { code: '2110', name: 'TDS Payable', accountGroup: 'liabilities', subGroup: 'Tax Liabilities', normalBalance: 'credit' },
  { code: '2200', name: 'Loans', accountGroup: 'liabilities', subGroup: 'Loans', normalBalance: 'credit' },
  { code: '3000', name: 'Owner Capital', accountGroup: 'equity', subGroup: 'Capital Account', normalBalance: 'credit' },
  { code: '3100', name: 'Opening & Retained Earnings', accountGroup: 'equity', subGroup: 'Reserves', normalBalance: 'credit' },
  { code: '4000', name: 'Sales Revenue', accountGroup: 'income', subGroup: 'Direct Income', normalBalance: 'credit' },
  { code: '4100', name: 'Other Income & Adjustments', accountGroup: 'income', subGroup: 'Indirect Income', normalBalance: 'credit' },
  { code: '5000', name: 'Cost of Goods Sold (COGS)', accountGroup: 'expenses', subGroup: 'Direct Expenses', normalBalance: 'debit' },
  { code: '5100', name: 'Operating & Admin Expenses', accountGroup: 'expenses', subGroup: 'Indirect Expenses', normalBalance: 'debit' },
] as const;

export interface BankAccountInput {
  accountName: string;
  accountType: 'bank' | 'cash' | 'upi';
  bankName?: string;
  accountNumber?: string;
  ifscCode?: string;
  branch?: string;
  upiId?: string;
  /** What is in the account today. What came in and went out until now is taken off it. */
  openingBalance?: number;
  isDefault?: boolean;
}

export interface JournalInput {
  voucherDate?: string;
  narration: string;
  lines: Array<{
    accountId: string;
    customerId?: string | null;
    supplierId?: string | null;
    bankAccountId?: string | null;
    debitAmount: number;
    creditAmount: number;
    description?: string;
  }>;
}

export type MoneyMove = 'transfer' | 'owner_in' | 'owner_out' | 'loan_in' | 'loan_out' | 'gst_paid';

/** The head on the other side of the cash or bank account, and what the voucher is called. */
const MONEY_MOVES: Record<Exclude<MoneyMove, 'transfer'>, { head: string; comesIn: boolean; text: string }> = {
  owner_in: { head: '3000', comesIn: true, text: 'Owner put money in' },
  owner_out: { head: '3000', comesIn: false, text: 'Owner took money out' },
  loan_in: { head: '2200', comesIn: true, text: 'Loan received' },
  loan_out: { head: '2200', comesIn: false, text: 'Loan paid back' },
  gst_paid: { head: '2100', comesIn: false, text: 'GST paid to the government' },
};

const CASH_HEADS = ['1001', '1010'];

/**
 * The books: chart of accounts, bank and cash, journals, matching with the bank, and the statements made from
 * them.
 */
export class BooksService {
  constructor(private readonly dbProvider: DatabaseProvider) {}

  private async ensureDefaultAccounts(tx: AppDb, organizationId: string) {
    const existing = await tx
      .select({ code: accounts.code })
      .from(accounts)
      .where(eq(accounts.organizationId, organizationId));
    const known = new Set(existing.map((a) => a.code));
    const missing = DEFAULT_COA.filter((a) => !known.has(a.code));
    if (missing.length > 0) {
      await tx
        .insert(accounts)
        .values(missing.map((a) => ({ organizationId, ...a, isSystem: true })))
        .onConflictDoNothing();
    }
  }

  private async ensureDefaultCashBank(tx: AppDb, organizationId: string) {
    const existing = await tx
      .select({ id: bankAccounts.id })
      .from(bankAccounts)
      .where(and(eq(bankAccounts.organizationId, organizationId), isNull(bankAccounts.deletedAt)))
      .limit(1);
    if (existing.length === 0) {
      await tx.insert(bankAccounts).values({
        organizationId,
        accountName: 'Main Cash Register',
        accountType: 'cash',
        openingBalance: '0.00',
        isDefault: true,
      });
    }
  }

  // ---------- ACCOUNT DIRECTORY ----------

  async listAccounts(organizationId: string) {
    return this.dbProvider.withTenant(organizationId, async (tx) => {
      await this.ensureDefaultAccounts(tx, organizationId);
      const items = await tx
        .select()
        .from(accounts)
        .where(and(eq(accounts.organizationId, organizationId), isNull(accounts.deletedAt)))
        .orderBy(asc(accounts.code));
      return { items };
    });
  }

  async createAccount(
    organizationId: string,
    userId: string,
    input: {
      code: string;
      name: string;
      accountGroup: 'assets' | 'liabilities' | 'income' | 'expenses' | 'equity';
      subGroup?: string;
      normalBalance?: 'debit' | 'credit';
      openingBalance?: number;
      description?: string;
    },
  ) {
    return this.dbProvider.withTenant(organizationId, async (tx) => {
      const normal =
        input.normalBalance ||
        (input.accountGroup === 'assets' || input.accountGroup === 'expenses' ? 'debit' : 'credit');
      await this.ensureDefaultAccounts(tx, organizationId);
      await this.assertHeadFree(tx, organizationId, input);
      if (input.openingBalance) await assertOpeningMayChange(tx, organizationId);
      const [created] = await tx
        .insert(accounts)
        .values({
          organizationId,
          code: input.code.trim().toUpperCase(),
          name: input.name.trim(),
          accountGroup: input.accountGroup,
          subGroup: input.subGroup?.trim() || null,
          normalBalance: normal,
          openingBalance: round2(input.openingBalance ?? 0),
          description: input.description || null,
          isSystem: false,
        })
        .returning();

      await writeAuditLog(tx, {
        organizationId,
        userId,
        action: 'account.created',
        entityType: 'account',
        entityId: created.id,
        metadata: { code: created.code, name: created.name },
      });

      return created;
    });
  }

  private async assertHeadFree(
    tx: AppDb,
    organizationId: string,
    input: { code?: string; name: string },
    ownId?: string,
  ) {
    const heads = await tx
      .select({ id: accounts.id, code: accounts.code, name: accounts.name })
      .from(accounts)
      .where(eq(accounts.organizationId, organizationId));
    for (const head of heads) {
      if (head.id === ownId) continue;
      if (input.code && head.code === input.code.trim().toUpperCase()) {
        throw new ConflictError(`Code ${head.code} is already used by ${head.name}`);
      }
      if (head.name.toLowerCase() === input.name.trim().toLowerCase()) {
        throw new ConflictError(`You already have an account head called ${head.name}`);
      }
    }
  }

  private async ownHead(tx: AppDb, organizationId: string, accountId: string) {
    const [head] = await tx
      .select()
      .from(accounts)
      .where(
        and(
          eq(accounts.id, accountId),
          eq(accounts.organizationId, organizationId),
          isNull(accounts.deletedAt),
        ),
      )
      .limit(1);
    if (!head) throw new NotFoundError('This account head was not found');
    if (head.isSystem) {
      throw new ConflictError(`${head.name} is filled by LedgerFlow itself and cannot be changed`);
    }
    return head;
  }

  async renameAccount(organizationId: string, userId: string, accountId: string, name: string) {
    return this.dbProvider.withTenant(organizationId, async (tx) => {
      const head = await this.ownHead(tx, organizationId, accountId);
      await this.assertHeadFree(tx, organizationId, { name }, accountId);
      const [updated] = await tx
        .update(accounts)
        .set({ name: name.trim(), updatedAt: new Date() })
        .where(eq(accounts.id, accountId))
        .returning();
      await writeAuditLog(tx, {
        organizationId,
        userId,
        action: 'account.renamed',
        entityType: 'account',
        entityId: accountId,
        metadata: { from: head.name, to: updated.name },
      });
      return updated;
    });
  }

  async deleteAccount(organizationId: string, userId: string, accountId: string) {
    return this.dbProvider.withTenant(organizationId, async (tx) => {
      const head = await this.ownHead(tx, organizationId, accountId);
      const [used] = await tx
        .select({ id: journalVoucherLines.id })
        .from(journalVoucherLines)
        .where(
          and(
            eq(journalVoucherLines.accountId, accountId),
            eq(journalVoucherLines.organizationId, organizationId),
          ),
        )
        .limit(1);
      if (used || Number(head.openingBalance) !== 0) {
        throw new ConflictError(`${head.name} has entries, so it cannot be deleted`);
      }
      await tx.delete(accounts).where(eq(accounts.id, accountId));
      await writeAuditLog(tx, {
        organizationId,
        userId,
        action: 'account.deleted',
        entityType: 'account',
        entityId: accountId,
        metadata: { code: head.code, name: head.name },
      });
      return { id: accountId };
    });
  }

  // ---------- BANK ACCOUNTS & RECONCILIATION ----------

  /** What came in less what went out, for every account, and the same for the ticked entries. */
  private async accountMovement(tx: AppDb, organizationId: string) {
    const res = await tx.execute(sql`
      SELECT e.account_id, SUM(e.money_in - e.money_out)::text AS net,
             COALESCE(SUM(e.money_in - e.money_out) FILTER (WHERE br.id IS NOT NULL), 0)::text AS ticked
      FROM ${accountEntries(organizationId)} e
      LEFT JOIN bank_reconciliations br
        ON br.organization_id = ${organizationId} AND br.bank_account_id = e.account_id
       AND br.transaction_type = e.kind AND br.transaction_id = e.document_id
      GROUP BY e.account_id
    `);
    return new Map(
      (res.rows as Array<{ account_id: string; net: string; ticked: string }>).map((r) => [
        r.account_id,
        { net: dec(r.net), ticked: dec(r.ticked) },
      ]),
    );
  }

  async listBankAccounts(organizationId: string) {
    return this.dbProvider.withTenant(organizationId, async (tx) => {
      await this.ensureDefaultCashBank(tx, organizationId);
      const rows = await tx
        .select()
        .from(bankAccounts)
        .where(and(eq(bankAccounts.organizationId, organizationId), isNull(bankAccounts.deletedAt)))
        .orderBy(desc(bankAccounts.isDefault), asc(bankAccounts.accountName));
      const movement = await this.accountMovement(tx, organizationId);
      return {
        items: rows.map((b) => {
          const moved = movement.get(b.id);
          return {
            ...b,
            currentBalance: round2(dec(b.openingBalance).plus(moved?.net ?? 0)),
            tickedBalance: round2(dec(b.openingBalance).plus(moved?.ticked ?? 0)),
          };
        }),
      };
    });
  }

  private async assertAccountNameFree(
    tx: AppDb,
    organizationId: string,
    name: string,
    ownId?: string,
  ) {
    const [same] = await tx
      .select({ name: bankAccounts.accountName })
      .from(bankAccounts)
      .where(
        and(
          eq(bankAccounts.organizationId, organizationId),
          isNull(bankAccounts.deletedAt),
          sql`lower(${bankAccounts.accountName}) = ${name.trim().toLowerCase()}`,
          ownId ? ne(bankAccounts.id, ownId) : undefined,
        ),
      )
      .limit(1);
    if (same) throw new ConflictError(`You already have an account called ${same.name}`);
  }

  async createBankAccount(organizationId: string, userId: string, input: BankAccountInput) {
    return this.dbProvider.withTenant(organizationId, async (tx) => {
      await this.assertAccountNameFree(tx, organizationId, input.accountName);
      const [any] = await tx
        .select({ id: bankAccounts.id })
        .from(bankAccounts)
        .where(and(eq(bankAccounts.organizationId, organizationId), isNull(bankAccounts.deletedAt)))
        .limit(1);
      if (input.isDefault) await this.clearDefault(tx, organizationId);
      const [created] = await tx
        .insert(bankAccounts)
        .values({
          organizationId,
          accountName: input.accountName.trim(),
          accountType: input.accountType,
          bankName: input.bankName || null,
          accountNumber: input.accountNumber || null,
          ifscCode: input.ifscCode?.toUpperCase() || null,
          branch: input.branch || null,
          upiId: input.upiId || null,
          isDefault: Boolean(input.isDefault) || !any,
        })
        .returning();
      await writeAuditLog(tx, {
        organizationId,
        userId,
        action: 'bank_account.created',
        entityType: 'bank_account',
        entityId: created.id,
        metadata: { name: created.accountName },
      });
      return input.openingBalance
        ? this.setBalanceToday(tx, organizationId, created, input.openingBalance)
        : created;
    });
  }

  private async clearDefault(tx: AppDb, organizationId: string) {
    await tx
      .update(bankAccounts)
      .set({ isDefault: false })
      .where(eq(bankAccounts.organizationId, organizationId));
  }

  private async setBalanceToday(
    tx: AppDb,
    organizationId: string,
    account: typeof bankAccounts.$inferSelect,
    balance: number,
  ) {
    const net = (await this.accountMovement(tx, organizationId)).get(account.id)?.net ?? dec(0);
    const openingBalance = round2(dec(balance).minus(net));
    if (openingBalance === round2(dec(account.openingBalance))) return account;
    await assertOpeningMayChange(tx, organizationId);
    const [updated] = await tx
      .update(bankAccounts)
      .set({ openingBalance, updatedAt: new Date() })
      .where(eq(bankAccounts.id, account.id))
      .returning();
    return updated;
  }

  private async ownAccount(tx: AppDb, organizationId: string, accountId: string) {
    const [account] = await tx
      .select()
      .from(bankAccounts)
      .where(
        and(
          eq(bankAccounts.id, accountId),
          eq(bankAccounts.organizationId, organizationId),
          isNull(bankAccounts.deletedAt),
        ),
      )
      .limit(1);
    if (!account) throw new NotFoundError('Bank/cash account not found');
    return account;
  }

  async updateBankAccount(
    organizationId: string,
    userId: string,
    accountId: string,
    input: BankAccountInput,
  ) {
    return this.dbProvider.withTenant(organizationId, async (tx) => {
      const before = await this.ownAccount(tx, organizationId, accountId);
      await this.assertAccountNameFree(tx, organizationId, input.accountName, accountId);
      if (input.isDefault && !before.isDefault) await this.clearDefault(tx, organizationId);
      const [updated] = await tx
        .update(bankAccounts)
        .set({
          accountName: input.accountName.trim(),
          accountType: input.accountType,
          bankName: input.bankName || null,
          accountNumber: input.accountNumber || null,
          ifscCode: input.ifscCode?.toUpperCase() || null,
          branch: input.branch || null,
          upiId: input.upiId || null,
          isDefault: before.isDefault || Boolean(input.isDefault),
          updatedAt: new Date(),
        })
        .where(eq(bankAccounts.id, accountId))
        .returning();
      const saved =
        input.openingBalance === undefined
          ? updated
          : await this.setBalanceToday(tx, organizationId, updated, input.openingBalance);
      await writeAuditLog(tx, {
        organizationId,
        userId,
        action: 'bank_account.updated',
        entityType: 'bank_account',
        entityId: accountId,
        metadata: { name: saved.accountName, from: before.openingBalance, to: saved.openingBalance },
      });
      return saved;
    });
  }

  async closeBankAccount(organizationId: string, userId: string, accountId: string) {
    return this.dbProvider.withTenant(organizationId, async (tx) => {
      const account = await this.ownAccount(tx, organizationId, accountId);
      const net = (await this.accountMovement(tx, organizationId)).get(accountId)?.net ?? dec(0);
      const balance = round2(dec(account.openingBalance).plus(net));
      if (Number(balance) !== 0) {
        throw new ConflictError(
          `${account.accountName} still has a balance of ${balance}. Move the money to another account first`,
        );
      }
      const [next] = await tx
        .select({ id: bankAccounts.id })
        .from(bankAccounts)
        .where(
          and(
            eq(bankAccounts.organizationId, organizationId),
            isNull(bankAccounts.deletedAt),
            ne(bankAccounts.id, accountId),
          ),
        )
        .orderBy(asc(bankAccounts.createdAt))
        .limit(1);
      if (!next) throw new ConflictError('Keep at least one account. Edit this one instead');

      // Older entries without an account follow the main account of their kind. Pin them here first.
      for (const table of ['payments', 'expenses'] as const) {
        await tx.execute(sql`
          UPDATE ${sql.raw(table)} t SET bank_account_id = ${accountId}
          WHERE t.organization_id = ${organizationId} AND t.bank_account_id IS NULL AND t.id IN (
            SELECT e.document_id FROM ${accountEntries(organizationId)} e
            WHERE e.account_id = ${accountId} AND e.kind = ${table === 'payments' ? 'payment' : 'expense'}
          )
        `);
      }
      await tx
        .update(bankAccounts)
        .set({ deletedAt: new Date(), isDefault: false })
        .where(eq(bankAccounts.id, accountId));
      if (account.isDefault) {
        await tx.update(bankAccounts).set({ isDefault: true }).where(eq(bankAccounts.id, next.id));
      }
      await writeAuditLog(tx, {
        organizationId,
        userId,
        action: 'bank_account.closed',
        entityType: 'bank_account',
        entityId: accountId,
        metadata: { name: account.accountName },
      });
      return { id: accountId };
    });
  }

  async getBankTransactions(
    organizationId: string,
    bankAccountId: string,
    query: {
      page: number;
      limit: number;
      search?: string;
      fromDate?: string;
      toDate?: string;
      onlyOpen?: boolean;
    },
  ) {
    return this.dbProvider.withTenant(organizationId, async (tx) => {
      const account = await this.ownAccount(tx, organizationId, bankAccountId);
      const pattern = `%${query.search ?? ''}%`;
      const source = sql`
        FROM ${accountEntries(organizationId)} e
        LEFT JOIN bank_reconciliations br
          ON br.organization_id = ${organizationId} AND br.bank_account_id = ${bankAccountId}
         AND br.transaction_type = e.kind AND br.transaction_id = e.document_id
        WHERE e.account_id = ${bankAccountId}
          ${query.fromDate ? sql`AND e.day >= ${query.fromDate}` : sql``}
          ${query.toDate ? sql`AND e.day <= ${query.toDate}` : sql``}
          ${query.onlyOpen ? sql`AND br.id IS NULL` : sql``}
          ${query.search ? sql`AND (e.number ILIKE ${pattern} OR e.note ILIKE ${pattern})` : sql``}`;
      const [{ count }] = (await tx.execute(sql`SELECT COUNT(*)::int AS count ${source}`))
        .rows as Array<{ count: number }>;
      const rows = await tx.execute(sql`
        SELECT e.kind AS transaction_type, e.document_id AS transaction_id, e.number AS reference_number,
               e.day::text AS tx_date, e.money_in::numeric(14,2)::text AS debit_in,
               e.money_out::numeric(14,2)::text AS credit_out, e.method AS mode, e.note AS description,
               br.statement_date::text AS reconciled_statement_date, br.reconciled_at::text AS reconciled_at
        ${source}
        ORDER BY e.day DESC, e.created_at DESC
        LIMIT ${query.limit} OFFSET ${(query.page - 1) * query.limit}
      `);
      const moved = (await this.accountMovement(tx, organizationId)).get(bankAccountId);
      const page = buildPaginatedResult(rows.rows, count, query.page, query.limit);
      return {
        account: {
          ...account,
          currentBalance: round2(dec(account.openingBalance).plus(moved?.net ?? 0)),
          tickedBalance: round2(dec(account.openingBalance).plus(moved?.ticked ?? 0)),
        },
        transactions: page.items,
        pagination: page.pagination,
      };
    });
  }

  async reconcileTransaction(
    organizationId: string,
    userId: string,
    input: {
      bankAccountId: string;
      transactionType: 'payment' | 'expense' | 'journal';
      transactionId: string;
      statementDate?: string;
      reconciled: boolean;
    },
  ) {
    return this.dbProvider.withTenant(organizationId, async (tx) => {
      if (!input.reconciled) {
        await tx
          .delete(bankReconciliations)
          .where(
            and(
              eq(bankReconciliations.organizationId, organizationId),
              eq(bankReconciliations.bankAccountId, input.bankAccountId),
              eq(bankReconciliations.transactionType, input.transactionType),
              eq(bankReconciliations.transactionId, input.transactionId),
            ),
          );
        return { reconciled: false };
      }

      const entry = await tx.execute(sql`
        SELECT 1 FROM ${accountEntries(organizationId)} e
        WHERE e.account_id = ${input.bankAccountId} AND e.kind = ${input.transactionType}
          AND e.document_id = ${input.transactionId}
        LIMIT 1
      `);
      if (entry.rows.length === 0) throw new NotFoundError('This entry does not belong to the account');

      await tx
        .insert(bankReconciliations)
        .values({
          organizationId,
          bankAccountId: input.bankAccountId,
          transactionType: input.transactionType,
          transactionId: input.transactionId,
          statementDate: input.statementDate || todayIsoDate(),
          reconciledBy: userId,
        })
        .onConflictDoNothing();

      return { reconciled: true };
    });
  }

  // ---------- JOURNAL VOUCHERS ----------

  async listJournals(
    organizationId: string,
    query: { page: number; limit: number; search?: string; fromDate?: string; toDate?: string },
  ) {
    return this.dbProvider.withTenant(organizationId, async (tx) => {
      const where = and(
        eq(journalVouchers.organizationId, organizationId),
        isNull(journalVouchers.deletedAt),
        query.fromDate ? sql`${journalVouchers.voucherDate} >= ${query.fromDate}` : undefined,
        query.toDate ? sql`${journalVouchers.voucherDate} <= ${query.toDate}` : undefined,
        query.search
          ? or(
              ilike(journalVouchers.voucherNumber, `%${query.search}%`),
              ilike(journalVouchers.narration, `%${query.search}%`),
            )
          : undefined,
      );
      const [{ count }] = await tx
        .select({ count: sql<number>`count(*)::int` })
        .from(journalVouchers)
        .where(where);
      const headers = await tx
        .select()
        .from(journalVouchers)
        .where(where)
        .orderBy(desc(journalVouchers.voucherDate), desc(journalVouchers.createdAt))
        .limit(query.limit)
        .offset((query.page - 1) * query.limit);

      const items = await Promise.all(
        headers.map(async (v) => {
          const lines = await tx
            .select({
              id: journalVoucherLines.id,
              accountId: journalVoucherLines.accountId,
              accountName: accounts.name,
              accountCode: accounts.code,
              customerId: journalVoucherLines.customerId,
              supplierId: journalVoucherLines.supplierId,
              partyName: sql<string | null>`COALESCE(${customers.name}, ${suppliers.name}, ${bankAccounts.accountName})`,
              debitAmount: journalVoucherLines.debitAmount,
              creditAmount: journalVoucherLines.creditAmount,
              description: journalVoucherLines.description,
            })
            .from(journalVoucherLines)
            .innerJoin(accounts, eq(accounts.id, journalVoucherLines.accountId))
            .leftJoin(customers, eq(customers.id, journalVoucherLines.customerId))
            .leftJoin(suppliers, eq(suppliers.id, journalVoucherLines.supplierId))
            .leftJoin(bankAccounts, eq(bankAccounts.id, journalVoucherLines.bankAccountId))
            .where(and(eq(journalVoucherLines.organizationId, organizationId), eq(journalVoucherLines.voucherId, v.id)));
          return { ...v, lines };
        }),
      );

      return buildPaginatedResult(items, count, query.page, query.limit);
    });
  }

  async createJournal(organizationId: string, userId: string, input: JournalInput) {
    return this.dbProvider.withTenant(organizationId, (tx) =>
      this.createJournalInTx(tx, organizationId, userId, input),
    );
  }

  /** Money between own accounts, the owner's money, a loan, or GST that was paid to the government. */
  async moveMoney(
    organizationId: string,
    userId: string,
    input: {
      kind: MoneyMove;
      accountId: string;
      toAccountId?: string;
      amount: number;
      date?: string;
      note?: string;
    },
  ) {
    return this.dbProvider.withTenant(organizationId, async (tx) => {
      await this.ensureDefaultAccounts(tx, organizationId);
      const heads = await tx
        .select({ id: accounts.id, code: accounts.code })
        .from(accounts)
        .where(eq(accounts.organizationId, organizationId));
      const head = (code: string) => heads.find((h) => h.code === code)!.id;
      const side = async (accountId: string, comesIn: boolean) => {
        const account = await this.ownAccount(tx, organizationId, accountId);
        return {
          name: account.accountName,
          line: {
            accountId: head(account.accountType === 'cash' ? '1001' : '1010'),
            bankAccountId: accountId,
            debitAmount: comesIn ? input.amount : 0,
            creditAmount: comesIn ? 0 : input.amount,
          },
        };
      };

      let lines: JournalInput['lines'];
      let text: string;
      if (input.kind === 'transfer') {
        if (!input.toAccountId || input.toAccountId === input.accountId) {
          throw new BadRequestError('Choose two different accounts');
        }
        const from = await side(input.accountId, false);
        const to = await side(input.toAccountId, true);
        lines = [to.line, from.line];
        text = `Moved from ${from.name} to ${to.name}`;
      } else {
        const move = MONEY_MOVES[input.kind];
        const own = await side(input.accountId, move.comesIn);
        lines = [
          own.line,
          {
            accountId: head(move.head),
            debitAmount: move.comesIn ? 0 : input.amount,
            creditAmount: move.comesIn ? input.amount : 0,
          },
        ];
        text = move.text;
      }
      return this.createJournalInTx(tx, organizationId, userId, {
        voucherDate: input.date,
        narration: input.note ? `${text}: ${input.note}` : text,
        lines,
      });
    });
  }

  private async createJournalInTx(
    tx: AppDb,
    organizationId: string,
    userId: string,
    input: JournalInput,
  ) {
      if (!input.lines || input.lines.length < 2) {
        throw new BadRequestError('Journal voucher requires at least two double-entry lines');
      }

      const voucherDate = input.voucherDate || todayIsoDate();
      assertNotFuture('voucherDate', 'The voucher date', voucherDate);
      await assertNotPeriodLocked(tx, organizationId, voucherDate);
      await this.checkJournalLines(tx, organizationId, input.lines);

      let totalDebit = dec(0);
      let totalCredit = dec(0);
      for (const l of input.lines) {
        if (l.debitAmount > 0 && l.creditAmount > 0) {
          throw new BadRequestError('A line cannot have both Debit and Credit amounts');
        }
        if (l.debitAmount === 0 && l.creditAmount === 0) {
          throw new BadRequestError('Each journal line must have either Debit or Credit > 0');
        }
        totalDebit = totalDebit.plus(dec(l.debitAmount));
        totalCredit = totalCredit.plus(dec(l.creditAmount));
      }

      if (!totalDebit.gt(0) || round2(totalDebit) !== round2(totalCredit)) {
        throw new BadRequestError(
          `Double-entry mismatch: Total Debit (${round2(totalDebit)}) must equal Total Credit (${round2(totalCredit)})`,
        );
      }

      const [org] = await tx
        .select({ fyStart: organizations.financialYearStartMonth })
        .from(organizations)
        .where(eq(organizations.id, organizationId))
        .limit(1);

      const fy = getFinancialYear(voucherDate, org?.fyStart ?? 4);
      const voucherNumber = await nextSequentialNumber(tx, {
        organizationId,
        sequenceType: 'journal',
        financialYear: fy,
        prefix: 'JV',
      });

      const [created] = await tx
        .insert(journalVouchers)
        .values({
          organizationId,
          voucherNumber,
          voucherDate,
          narration: input.narration.trim(),
          totalDebit: round2(totalDebit),
          totalCredit: round2(totalCredit),
          status: 'posted',
          createdBy: userId,
        })
        .returning();

      const insertedLines = await tx
        .insert(journalVoucherLines)
        .values(
          input.lines.map((l) => ({
            organizationId,
            voucherId: created.id,
            accountId: l.accountId,
            customerId: l.customerId ?? null,
            supplierId: l.supplierId ?? null,
            bankAccountId: l.bankAccountId ?? null,
            debitAmount: round2(l.debitAmount),
            creditAmount: round2(l.creditAmount),
            description: l.description || null,
          })),
        )
        .returning();

      await writeAuditLog(tx, {
        organizationId,
        userId,
        action: 'journal.created',
        entityType: 'journal_voucher',
        entityId: created.id,
        metadata: { voucherNumber, totalDebit: round2(totalDebit) },
      });

      return { ...created, lines: insertedLines };
  }

  /** Dues need a name and cash or bank needs an account, or the voucher would change no ledger. */
  private async checkJournalLines(
    tx: AppDb,
    organizationId: string,
    lines: JournalInput['lines'],
  ) {
    const heads = new Map(
      (
        await tx
          .select()
          .from(accounts)
          .where(
            and(
              eq(accounts.organizationId, organizationId),
              isNull(accounts.deletedAt),
              inArray(
                accounts.id,
                lines.map((l) => l.accountId),
              ),
            ),
          )
      ).map((a) => [a.id, a]),
    );
    const sides = new Map<string, 'debit' | 'credit'>();
    for (const line of lines) {
      const head = heads.get(line.accountId);
      if (!head) throw new BadRequestError('One of the account heads was not found');
      if (head.code === '1100') {
        if (!line.customerId) throw new BadRequestError(`Choose the customer for ${head.name}`);
        await this.assertOwn(tx, organizationId, 'customers', line.customerId);
      } else if (line.customerId) {
        throw new BadRequestError('A customer only goes with the money customers owe');
      }
      if (head.code === '2000') {
        if (!line.supplierId) throw new BadRequestError(`Choose the supplier for ${head.name}`);
        await this.assertOwn(tx, organizationId, 'suppliers', line.supplierId);
      } else if (line.supplierId) {
        throw new BadRequestError('A supplier only goes with the money you owe');
      }
      if (line.bankAccountId) {
        if (!CASH_HEADS.includes(head.code)) {
          throw new BadRequestError('A cash or bank account only goes with the cash or bank head');
        }
        await this.ownAccount(tx, organizationId, line.bankAccountId);
      }
      const key = [line.accountId, line.customerId, line.supplierId, line.bankAccountId].join(':');
      const side = line.debitAmount > 0 ? 'debit' : 'credit';
      if (sides.has(key) && sides.get(key) !== side) {
        throw new BadRequestError(`${head.name} stands on both sides, so nothing would change`);
      }
      sides.set(key, side);
    }
  }

  private async assertOwn(
    tx: AppDb,
    organizationId: string,
    table: 'customers' | 'suppliers',
    id: string,
  ) {
    const res = await tx.execute(
      sql`SELECT 1 FROM ${sql.raw(table)} WHERE id = ${id} AND organization_id = ${organizationId}`,
    );
    if (res.rows.length === 0) throw new BadRequestError('That customer or supplier was not found');
  }

  // ---------- PARTY & CASH LEDGER STATEMENT ----------

  async getPartyLedger(
    organizationId: string,
    query: {
      partyType: 'customer' | 'supplier' | 'cash' | 'bank';
      partyId?: string;
      fromDate?: string;
      toDate?: string;
    },
  ) {
    return this.dbProvider.withTenant(organizationId, async (tx) => {
      const fromDate = query.fromDate || '2000-01-01';
      const toDate = query.toDate || todayIsoDate();

      let partyName: string;
      let openingBalance: ReturnType<typeof dec>;
      let source: ReturnType<typeof sql>;
      if (query.partyType === 'customer' || query.partyType === 'supplier') {
        const isCustomer = query.partyType === 'customer';
        if (!query.partyId) {
          throw new BadRequestError(isCustomer ? 'Customer ID required' : 'Supplier ID required');
        }
        const table = isCustomer ? customers : suppliers;
        const [party] = await tx
          .select({ name: table.name, openingBalance: table.openingBalance })
          .from(table)
          .where(and(eq(table.id, query.partyId), eq(table.organizationId, organizationId)))
          .limit(1);
        if (!party) throw new NotFoundError(isCustomer ? 'Customer not found' : 'Supplier not found');
        partyName = party.name;
        openingBalance = isCustomer
          ? dec(party.openingBalance)
          : dec(party.openingBalance).negated();
        const entriesOf = isCustomer ? customerEntries : supplierEntries;
        source = sql`
          SELECT e.day::text AS day, e.created_at, e.kind, e.number, e.note, e.debit, e.credit
          FROM ${entriesOf(organizationId)} e WHERE e.party_id = ${query.partyId}`;
      } else {
        await this.ensureDefaultCashBank(tx, organizationId);
        let account: typeof bankAccounts.$inferSelect | undefined;
        if (query.partyId) {
          account = await this.ownAccount(tx, organizationId, query.partyId);
        } else {
          [account] = await tx
            .select()
            .from(bankAccounts)
            .where(
              and(
                eq(bankAccounts.organizationId, organizationId),
                isNull(bankAccounts.deletedAt),
                eq(bankAccounts.accountType, query.partyType),
              ),
            )
            .orderBy(desc(bankAccounts.isDefault), asc(bankAccounts.createdAt))
            .limit(1);
        }
        partyName = account?.accountName ?? (query.partyType === 'cash' ? 'Cash Book' : 'Bank Book');
        openingBalance = dec(account?.openingBalance ?? 0);
        source = sql`
          SELECT e.day::text AS day, e.created_at, e.kind, e.number, e.note,
                 e.money_in AS debit, e.money_out AS credit
          FROM ${accountEntries(organizationId)} e WHERE e.account_id = ${account?.id ?? null}`;
      }
      const found = await tx.execute(sql`
        SELECT x.day, x.kind, x.number, x.note, x.debit::text AS debit, x.credit::text AS credit
        FROM (${source}) x ORDER BY x.day, x.created_at, x.number
      `);
      const entries = (
        found.rows as Array<{
          day: string;
          kind: string;
          number: string;
          note: string;
          debit: string;
          credit: string;
        }>
      ).map((r) => ({
        date: r.day,
        voucherNumber: r.number,
        type: r.kind,
        particulars: r.note,
        debit: dec(r.debit),
        credit: dec(r.credit),
      }));

      // Roll prior entries into openingBalance for requested fromDate window
      let running = openingBalance;
      const inRangeRows: Array<{
        date: string;
        voucherNumber: string;
        type: string;
        particulars: string;
        debit: string;
        credit: string;
        balance: string;
        balanceType: 'Dr' | 'Cr';
      }> = [];

      let periodOpening = running;
      let passedStart = false;
      for (const e of entries) {
        if (e.date < fromDate) {
          running = running.plus(e.debit).minus(e.credit);
          periodOpening = running;
          continue;
        }
        if (e.date > toDate) continue;
        if (!passedStart) {
          periodOpening = running;
          passedStart = true;
        }
        running = running.plus(e.debit).minus(e.credit);
        inRangeRows.push({
          date: e.date,
          voucherNumber: e.voucherNumber,
          type: e.type,
          particulars: e.particulars,
          debit: round2(e.debit),
          credit: round2(e.credit),
          balance: round2(running.abs()),
          balanceType: running.gte(0) ? 'Dr' : 'Cr',
        });
      }

      return {
        partyType: query.partyType,
        partyName,
        fromDate,
        toDate,
        openingBalance: round2(periodOpening.abs()),
        openingType: periodOpening.gte(0) ? ('Dr' as const) : ('Cr' as const),
        closingBalance: round2(running.abs()),
        closingType: running.gte(0) ? ('Dr' as const) : ('Cr' as const),
        rows: inRangeRows,
      };
    });
  }

  // ---------- LIVE FINANCIAL STATEMENTS ----------

  async getFinancialStatements(
    organizationId: string,
    query: { fromDate?: string; toDate?: string },
  ) {
    return this.dbProvider.withTenant(organizationId, async (tx) => {
      await this.ensureDefaultAccounts(tx, organizationId);
      await this.ensureDefaultCashBank(tx, organizationId);
      const today = todayIsoDate();
      const [org] = await tx
        .select({ fyStart: organizations.financialYearStartMonth })
        .from(organizations)
        .where(eq(organizations.id, organizationId))
        .limit(1);
      const toDate = query.toDate || today;
      const fromDate = query.fromDate || financialYearStart(toDate, org?.fyStart ?? 4);
      if (fromDate > toDate) throw new BadRequestError('The first day is after the last day');

      const one = async (query_: ReturnType<typeof sql>) =>
        (await tx.execute(query_)).rows[0] as Record<string, string>;
      const upTo = { to: toDate };
      const period = { from: fromDate, to: toDate };

      const dues = (side: 'customers' | 'suppliers') =>
        one(sql`SELECT d.owed::text AS owed, d.ahead::text AS ahead FROM ${duesTotals(organizationId, side, toDate)} d`);
      const receivable = await dues('customers');
      const payable = await dues('suppliers');

      const sales = await one(sql`
        SELECT COALESCE(SUM(f.net), 0)::text AS net, COALESCE(SUM(f.cost), 0)::text AS cost
        FROM ${salesFlow(organizationId, period)} f`);
      const gst = await one(sql`
        SELECT (SELECT COALESCE(SUM(f.tax), 0) FROM ${salesFlow(organizationId, upTo)} f)::text AS output,
               ((SELECT COALESCE(SUM(f.claimable), 0) FROM ${purchaseFlow(organizationId, upTo)} f)
                + (SELECT COALESCE(SUM(f.claimable), 0) FROM ${expenseFlow(organizationId, upTo)} f))::text AS input`);
      const costs = await one(sql`
        SELECT (SELECT COALESCE(SUM(f.net), 0) FROM ${expenseFlow(organizationId, period)} f)::text AS period,
               (SELECT COALESCE(SUM(f.gross), 0) FROM ${expenseFlow(organizationId, upTo)} f
                WHERE f.paid_on IS NULL OR f.paid_on > ${toDate})::text AS unpaid`);
      const money = await one(sql`
        SELECT (COALESCE((SELECT SUM(opening_balance) FROM bank_accounts WHERE organization_id = ${organizationId}), 0)
          + COALESCE((SELECT SUM(e.money_in - e.money_out) FROM ${accountEntries(organizationId)} e
                      WHERE e.day <= ${toDate}), 0))::text AS total`);
      const tds = await one(sql`
        SELECT COALESCE(SUM(tds_amount) FILTER (WHERE direction = 'receivable'), 0)::text AS receivable,
               COALESCE(SUM(tds_amount) FILTER (WHERE direction = 'payable'), 0)::text AS payable
        FROM tds_entries
        WHERE organization_id = ${organizationId} AND deleted_at IS NULL AND entry_date <= ${toDate}`);
      // The stock of that day is today's stock without what came and went after it. Moving goods
      // from one warehouse to another changes nothing.
      const stock = await one(sql`
        SELECT (COALESCE((
          SELECT SUM(${stockWorth('sb', 'p')})
          FROM stock_balances sb INNER JOIN products p ON p.id = sb.product_id
          WHERE sb.organization_id = ${organizationId}
        ), 0) - COALESCE((
          SELECT SUM(m.quantity_change * COALESCE(m.unit_cost_snapshot, 0))
          FROM stock_movements m
          WHERE m.organization_id = ${organizationId} AND ${indianDay('m.created_at')} > ${toDate}
            AND m.movement_type NOT LIKE 'transfer%'
        ), 0))::text AS value`);

      // Journal vouchers and opening balances by head, debit as plus. Lines on cash, bank and the
      // dues of a customer or supplier are in the sums above already.
      const heads = (
        await tx.execute(sql`
          SELECT a.code, a.name, a.account_group, j.up_to::text AS up_to, j.period::text AS period,
                 (CASE WHEN a.normal_balance = 'debit' THEN a.opening_balance ELSE -a.opening_balance END)::text AS opening
          FROM accounts a
          CROSS JOIN LATERAL (
            SELECT COALESCE(SUM(l.debit_amount - l.credit_amount), 0) AS up_to,
                   COALESCE(SUM(l.debit_amount - l.credit_amount) FILTER (WHERE v.voucher_date >= ${fromDate}), 0) AS period
            FROM journal_voucher_lines l
            INNER JOIN journal_vouchers v ON v.id = l.voucher_id
            WHERE l.account_id = a.id AND v.deleted_at IS NULL AND v.status = 'posted'
              AND v.voucher_date <= ${toDate} AND l.customer_id IS NULL AND l.supplier_id IS NULL
          ) j
          WHERE a.organization_id = ${organizationId} AND a.code NOT IN ('1001', '1010')
          ORDER BY a.code
        `)
      ).rows as Array<{
        code: string;
        name: string;
        account_group: string;
        up_to: string;
        period: string;
        opening: string;
      }>;
      const isResult = (group: string) => group === 'income' || group === 'expenses';
      const voucher = (code: string) => {
        const head = heads.find((h) => h.code === code);
        if (!head) return dec(0);
        return isResult(head.account_group) ? dec(head.period) : dec(head.up_to).plus(dec(head.opening));
      };

      const KNOWN = ['1100', '1200', '1300', '1310', '2000', '2100', '2110', '4000', '5000', '5100'];
      const own = heads.filter((h) => !KNOWN.includes(h.code));
      const ownRows = (group: string) =>
        own
          .filter((h) => h.account_group === group)
          .map((h) => ({ code: h.code, label: h.name, net: voucher(h.code) }))
          .filter((h) => !h.net.isZero());

      // Every amount as debit plus, credit minus.
      const assetRows = [
        { code: '1001', label: 'Cash and bank', net: dec(money.total) },
        { code: '1100', label: 'Customers owe you', net: dec(receivable.owed).plus(voucher('1100')) },
        { code: '1150', label: 'Paid ahead to suppliers', net: dec(payable.ahead) },
        { code: '1200', label: 'Stock', net: dec(stock.value).plus(voucher('1200')) },
        { code: '1300', label: 'GST you can claim', net: dec(gst.input).plus(voucher('1300')) },
        { code: '1310', label: 'TDS cut by customers', net: dec(tds.receivable).plus(voucher('1310')) },
        ...ownRows('assets'),
      ];
      const liabilityRows = [
        { code: '2000', label: 'You owe suppliers', net: dec(payable.owed).negated().plus(voucher('2000')) },
        { code: '2050', label: 'Paid ahead by customers', net: dec(receivable.ahead).negated() },
        { code: '2100', label: 'GST on sales', net: dec(gst.output).negated().plus(voucher('2100')) },
        { code: '2110', label: 'TDS to pay', net: dec(tds.payable).negated().plus(voucher('2110')) },
        { code: '2300', label: 'Expenses still to pay', net: dec(costs.unpaid).negated() },
        ...ownRows('liabilities'),
      ];
      const equityRows = ownRows('equity');

      const revenue = dec(sales.net).minus(voucher('4000'));
      const cogs = dec(sales.cost).plus(voucher('5000'));
      const operatingExpenses = dec(costs.period).plus(voucher('5100'));
      const otherIncome = ownRows('income');
      const otherExpenses = ownRows('expenses');
      const sum = (rows: Array<{ net: ReturnType<typeof dec> }>) =>
        rows.reduce((total, r) => total.plus(r.net), dec(0));
      const grossProfit = revenue.minus(cogs);
      const netProfit = grossProfit
        .minus(operatingExpenses)
        .minus(sum(otherIncome))
        .minus(sum(otherExpenses));

      const totalAssets = sum(assetRows);
      const totalLiabilities = sum(liabilityRows).negated();
      const totalEquity = totalAssets.minus(totalLiabilities);
      // What the owner had in the business before this period.
      const before = totalEquity.minus(netProfit).plus(sum(equityRows));

      const row = (code: string, name: string, group: string, net: ReturnType<typeof dec>) => ({
        code,
        name,
        group,
        debit: net.gt(0) ? round2(net) : '0.00',
        credit: net.lt(0) ? round2(net.abs()) : '0.00',
      });
      const rows = [
        ...assetRows.map((r) => row(r.code, r.label, 'assets', r.net)),
        ...liabilityRows.map((r) => row(r.code, r.label, 'liabilities', r.net)),
        ...equityRows.map((r) => row(r.code, r.label, 'equity', r.net)),
        row('3900', 'Capital and profit from before', 'equity', before.negated()),
        row('4000', 'Sales before GST', 'income', revenue.negated()),
        ...otherIncome.map((r) => row(r.code, r.label, 'income', r.net)),
        row('5000', 'Cost of the goods sold', 'expenses', cogs),
        row('5100', 'Expenses', 'expenses', operatingExpenses),
        ...otherExpenses.map((r) => row(r.code, r.label, 'expenses', r.net)),
      ].filter((r) => r.debit !== r.credit);
      const total = (side: 'debit' | 'credit') =>
        round2(rows.reduce((t, r) => t.plus(dec(r[side])), dec(0)));
      const lines = (list: typeof assetRows, flip: boolean) =>
        list
          .map((r) => ({ label: r.label, amount: round2(flip ? r.net.negated() : r.net) }))
          .filter((r) => Number(r.amount) !== 0);

      return {
        dateRange: { fromDate, toDate },
        trialBalance: { rows, totalDebit: total('debit'), totalCredit: total('credit') },
        profitAndLoss: {
          revenue: round2(revenue),
          cogs: round2(cogs),
          grossProfit: round2(grossProfit),
          operatingExpenses: round2(operatingExpenses),
          otherIncome: lines(otherIncome, true),
          otherExpenses: lines(otherExpenses, false),
          netProfit: round2(netProfit),
        },
        balanceSheet: {
          assets: lines(assetRows, false),
          totalAssets: round2(totalAssets),
          liabilities: lines(liabilityRows, true),
          totalLiabilities: round2(totalLiabilities),
          equity: [
            ...lines(equityRows, true),
            { label: 'Capital and profit from before', amount: round2(before) },
            { label: 'Profit of this period', amount: round2(netProfit) },
          ],
          totalEquity: round2(totalEquity),
          totalLiabilitiesAndEquity: round2(totalLiabilities.plus(totalEquity)),
        },
      };
    });
  }
}
