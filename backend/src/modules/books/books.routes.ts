import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import { requirePermission } from '../../middleware/requirePermission.js';
import { PICKER_PERMISSIONS } from '../organizations/constants.js';
import { validateBody } from '../../middleware/validate.js';
import type { DatabaseProvider } from '../../providers/interfaces.js';
import { isoDate } from '../../utils/inputs.js';
import { paginationQuerySchema } from '../../utils/pagination.js';
import { toCsv } from '../reports/reports.service.js';
import { PaymentService } from '../payments/payment.service.js';
import { BooksService } from './books.service.js';

/** Plus or minus, and never more than the column can hold. */
const money = z.coerce.number().min(-999_999_999).max(999_999_999);

const createAccountSchema = z.object({
  code: z.string().trim().min(2).max(40),
  name: z.string().trim().min(2).max(160),
  accountGroup: z.enum(['assets', 'liabilities', 'income', 'expenses', 'equity']),
  subGroup: z.string().trim().max(80).optional(),
  normalBalance: z.enum(['debit', 'credit']).optional(),
  openingBalance: money.optional().default(0),
  description: z.string().trim().max(500).optional(),
});

const createBankSchema = z.object({
  accountName: z.string().trim().min(2).max(150),
  accountType: z.enum(['bank', 'cash', 'upi']).default('bank'),
  bankName: z.string().trim().max(150).optional(),
  accountNumber: z.string().trim().max(80).optional(),
  ifscCode: z.string().trim().max(30).optional(),
  branch: z.string().trim().max(120).optional(),
  upiId: z.string().trim().max(120).optional(),
  openingBalance: money.optional(),
  isDefault: z.boolean().optional().default(false),
});

const reconcileSchema = z.object({
  bankAccountId: z.string().uuid(),
  transactionType: z.enum(['payment', 'expense', 'journal']),
  transactionId: z.string().uuid(),
  statementDate: isoDate.optional(),
  reconciled: z.boolean(),
});

const createJournalSchema = z.object({
  voucherDate: isoDate.optional(),
  narration: z.string().trim().min(2).max(1000),
  lines: z
    .array(
      z.object({
        accountId: z.string().uuid(),
        customerId: z.string().uuid().nullable().optional(),
        supplierId: z.string().uuid().nullable().optional(),
        bankAccountId: z.string().uuid().nullable().optional(),
        debitAmount: money.min(0),
        creditAmount: money.min(0),
        description: z.string().trim().max(300).optional(),
      }),
    )
    .min(2),
});

const renameAccountSchema = z.object({ name: z.string().trim().min(2).max(160) });

const moveMoneySchema = z.object({
  kind: z.enum(['transfer', 'owner_in', 'owner_out', 'loan_in', 'loan_out', 'gst_paid']),
  accountId: z.string().uuid(),
  toAccountId: z.string().uuid().optional(),
  amount: money.positive(),
  date: isoDate.optional(),
  note: z.string().trim().max(300).optional(),
});

/** Routes of the books: accounts, bank accounts, moving money, journals and statements. */
export function createBooksRouter(dbProvider: DatabaseProvider): Router {
  const router = Router();
  const service = new BooksService(dbProvider);
  const payments = new PaymentService(dbProvider);

  // Account Directory
  router.get('/accounts', requirePermission('books:view'), async (req: Request, res: Response, next) => {
    try {
      const data = await service.listAccounts(req.tenant!.organizationId);
      res.json({ success: true, data });
    } catch (err) {
      next(err);
    }
  });

  router.post(
    '/accounts',
    requirePermission('books:create'),
    validateBody(createAccountSchema),
    async (req: Request, res: Response, next) => {
      try {
        const data = await service.createAccount(
          req.tenant!.organizationId,
          req.auth!.userId,
          req.body,
        );
        res.status(201).json({ success: true, data });
      } catch (err) {
        next(err);
      }
    },
  );

  router.put(
    '/accounts/:id',
    requirePermission('books:create'),
    validateBody(renameAccountSchema),
    async (req: Request, res: Response, next) => {
      try {
        const data = await service.renameAccount(req.tenant!.organizationId, req.auth!.userId, String(req.params.id), req.body.name);
        res.json({ success: true, data });
      } catch (err) {
        next(err);
      }
    },
  );

  router.delete(
    '/accounts/:id',
    requirePermission('books:create'),
    async (req: Request, res: Response, next) => {
      try {
        const data = await service.deleteAccount(req.tenant!.organizationId, req.auth!.userId, String(req.params.id));
        res.json({ success: true, data });
      } catch (err) {
        next(err);
      }
    },
  );

  // Bank Accounts & Reconciliations
  router.get('/bank-accounts', requirePermission(...PICKER_PERMISSIONS.bankAccounts), async (req: Request, res: Response, next) => {
    try {
      // Forms need the names. Numbers and balances are for people who may open Bank accounts.
      const { isOwner, permissions } = req.tenant!;
      const data =
        isOwner || permissions.has('bank_accounts:view')
          ? await service.listBankAccounts(req.tenant!.organizationId)
          : await payments.listAccountNames(req.tenant!.organizationId);
      res.json({ success: true, data });
    } catch (err) {
      next(err);
    }
  });

  router.post(
    '/bank-accounts',
    requirePermission('bank_accounts:create'),
    validateBody(createBankSchema),
    async (req: Request, res: Response, next) => {
      try {
        const data = await service.createBankAccount(
          req.tenant!.organizationId,
          req.auth!.userId,
          req.body,
        );
        res.status(201).json({ success: true, data });
      } catch (err) {
        next(err);
      }
    },
  );

  router.put(
    '/bank-accounts/:id',
    requirePermission('bank_accounts:edit'),
    validateBody(createBankSchema),
    async (req: Request, res: Response, next) => {
      try {
        const data = await service.updateBankAccount(req.tenant!.organizationId, req.auth!.userId, String(req.params.id), req.body);
        res.json({ success: true, data });
      } catch (err) {
        next(err);
      }
    },
  );

  router.delete(
    '/bank-accounts/:id',
    requirePermission('bank_accounts:edit'),
    async (req: Request, res: Response, next) => {
      try {
        const data = await service.closeBankAccount(req.tenant!.organizationId, req.auth!.userId, String(req.params.id));
        res.json({ success: true, data });
      } catch (err) {
        next(err);
      }
    },
  );

  router.post(
    '/move-money',
    requirePermission('bank_accounts:edit'),
    validateBody(moveMoneySchema),
    async (req: Request, res: Response, next) => {
      try {
        const data = await service.moveMoney(req.tenant!.organizationId, req.auth!.userId, req.body);
        res.status(201).json({ success: true, data });
      } catch (err) {
        next(err);
      }
    },
  );

  router.get('/bank-accounts/:id/transactions', requirePermission('bank_accounts:view'), async (req: Request, res: Response, next) => {
    try {
      const data = await service.getBankTransactions(
        req.tenant!.organizationId,
        String(req.params.id),
        paginationQuerySchema
          .extend({
            fromDate: isoDate.optional(),
            toDate: isoDate.optional(),
            onlyOpen: z.enum(['true', 'false']).optional().transform((v) => v === 'true'),
          })
          .parse(req.query),
      );
      res.json({ success: true, data });
    } catch (err) {
      next(err);
    }
  });

  router.post(
    '/bank-reconciliations',
    requirePermission('bank_accounts:edit'),
    validateBody(reconcileSchema),
    async (req: Request, res: Response, next) => {
      try {
        const data = await service.reconcileTransaction(
          req.tenant!.organizationId,
          req.auth!.userId,
          req.body,
        );
        res.json({ success: true, data });
      } catch (err) {
        next(err);
      }
    },
  );

  // Journal Vouchers
  router.get('/journals', requirePermission('books:view'), async (req: Request, res: Response, next) => {
    try {
      const data = await service.listJournals(
        req.tenant!.organizationId,
        paginationQuerySchema
          .extend({ fromDate: isoDate.optional(), toDate: isoDate.optional() })
          .parse(req.query),
      );
      res.json({ success: true, data });
    } catch (err) {
      next(err);
    }
  });

  router.post(
    '/journals',
    requirePermission('books:create'),
    validateBody(createJournalSchema),
    async (req: Request, res: Response, next) => {
      try {
        const data = await service.createJournal(
          req.tenant!.organizationId,
          req.auth!.userId,
          req.body,
        );
        res.status(201).json({ success: true, data });
      } catch (err) {
        next(err);
      }
    },
  );

  // Party & Cash Ledgers
  router.get('/ledger', requirePermission('books:view'), async (req: Request, res: Response, next) => {
    try {
      const q = z
        .object({
          partyType: z.enum(['customer', 'supplier', 'cash', 'bank']),
          partyId: z.string().uuid().optional(),
          fromDate: isoDate.optional(),
          toDate: isoDate.optional(),
          format: z.enum(['json', 'csv']).optional().default('json'),
        })
        .parse(req.query);
      const data = await service.getPartyLedger(req.tenant!.organizationId, q);
      if (q.format === 'csv') {
        const csv = toCsv(
          ['Date', 'Voucher', 'Type', 'Particulars', 'Debit', 'Credit', 'Balance', 'Dr/Cr'],
          [
            [data.fromDate, '', '', 'At the start', '', '', data.openingBalance, data.openingType],
            ...data.rows.map((r) => [
              r.date,
              r.voucherNumber,
              r.type,
              r.particulars,
              r.debit,
              r.credit,
              r.balance,
              r.balanceType,
            ]),
            [data.toDate, '', '', 'At the end', '', '', data.closingBalance, data.closingType],
          ],
        );
        res.setHeader('Content-Type', 'text/csv');
        res.setHeader('Content-Disposition', `attachment; filename="ledger-${data.partyType}.csv"`);
        res.send(csv);
        return;
      }
      res.json({ success: true, data });
    } catch (err) {
      next(err);
    }
  });

  // Live Financial Statements
  router.get('/financial-statements', requirePermission('reports:view'), async (req: Request, res: Response, next) => {
    try {
      const q = z
        .object({
          fromDate: isoDate.optional(),
          toDate: isoDate.optional(),
        })
        .parse(req.query);
      const data = await service.getFinancialStatements(req.tenant!.organizationId, q);
      res.json({ success: true, data });
    } catch (err) {
      next(err);
    }
  });

  return router;
}
