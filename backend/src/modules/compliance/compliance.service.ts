import { and, desc, eq, inArray, isNull, sql } from 'drizzle-orm';
import {
  customers,
  ewayBills,
  gstPortalRecords,
  organizations,
  paymentFollowupRules,
  purchases,
  salesInvoiceItems,
  salesInvoices,
} from '../../database/schema.js';
import type { AppDb, DatabaseProvider } from '../../providers/interfaces.js';
import { writeAuditLog } from '../../utils/audit.js';
import { ConflictError, NotFoundError } from '../../utils/errors.js';
import { expenseFlow, purchaseFlow, salesFlow } from '../../utils/ledger.js';
import { dec, round2, todayIsoDate } from '../../utils/money.js';
import { buildEwayPayload, type EwayTransportInput } from './ewayPayload.js';

/** The papers goods can travel with. */
const E_WAY_KINDS = ['tax_invoice', 'pos_bill', 'export_tax', 'dispatch_challan'];
const FINISHED = ['finalized', 'partially_paid', 'paid', 'dispatched'];

const DEFAULT_FOLLOWUP_RULES = [
  {
    name: '3 Days Before Due Date',
    triggerType: 'before_due',
    daysOffset: 3,
    channel: 'both',
    subjectTemplate: 'Payment Reminder: Invoice {{invoiceNumber}} due soon',
    messageTemplate:
      'Hello {{customerName}}, friendly reminder that Invoice {{invoiceNumber}} for {{amount}} is due on {{dueDate}}. Thank you for your business!',
  },
  {
    name: 'On Due Date',
    triggerType: 'on_due',
    daysOffset: 0,
    channel: 'both',
    subjectTemplate: 'Payment Due Today: Invoice {{invoiceNumber}}',
    messageTemplate:
      'Hello {{customerName}}, Invoice {{invoiceNumber}} with balance {{amount}} is due today ({{dueDate}}). Kindly share payment confirmation.',
  },
  {
    name: '7 Days Overdue',
    triggerType: 'after_due',
    daysOffset: 7,
    channel: 'email',
    subjectTemplate: 'Overdue Notice: Invoice {{invoiceNumber}}',
    messageTemplate:
      'Dear {{customerName}}, Invoice {{invoiceNumber}} ({{amount}}) is overdue since {{dueDate}}. Please arrange settlement at your earliest convenience.',
  },
] as const;

/** First and last day of a month written as YYYY-MM. */
function monthSpan(month: string) {
  const [year, number] = month.split('-').map(Number);
  const last = new Date(Date.UTC(year, number, 0)).getUTCDate();
  return { from: `${month}-01`, to: `${month}-${last}` };
}

/** Suppliers write the same bill as TT-01, TT/01 or tt 01, so only letters and digits count. */
const billKey = (gstin: string | null, number: string) =>
  `${(gstin ?? '').trim().toUpperCase()}|${number.toUpperCase().replace(/[^A-Z0-9]/g, '')}`;

/** E-way bills, GST of a month, matching purchases with the file of the GST portal, and payment reminders. */
export class ComplianceService {
  constructor(private readonly dbProvider: DatabaseProvider) {}

  private async ensureFollowupRules(tx: AppDb, organizationId: string) {
    const existing = await tx
      .select({ id: paymentFollowupRules.id })
      .from(paymentFollowupRules)
      .where(eq(paymentFollowupRules.organizationId, organizationId))
      .limit(1);
    if (existing.length === 0) {
      await tx.insert(paymentFollowupRules).values(
        DEFAULT_FOLLOWUP_RULES.map((r) => ({
          organizationId,
          ...r,
        })),
      );
    }
  }

  // ---------- E-WAY DISPATCH ----------

  async listEwayBills(organizationId: string) {
    return this.dbProvider.withTenant(organizationId, async (tx) => {
      const bills = await tx
        .select({
          eway: ewayBills,
          invoiceNumber: salesInvoices.invoiceNumber,
          invoiceDate: salesInvoices.invoiceDate,
          docType: salesInvoices.docType,
          billStatus: salesInvoices.status,
          customerName: salesInvoices.customerNameSnapshot,
          grandTotal: salesInvoices.grandTotal,
        })
        .from(ewayBills)
        .innerJoin(salesInvoices, eq(salesInvoices.id, ewayBills.salesInvoiceId))
        .where(and(eq(ewayBills.organizationId, organizationId), isNull(ewayBills.deletedAt)))
        .orderBy(desc(ewayBills.createdAt));

      const eligibleDocs = await tx
        .select()
        .from(salesInvoices)
        .where(
          and(
            eq(salesInvoices.organizationId, organizationId),
            isNull(salesInvoices.deletedAt),
            isNull(salesInvoices.ewayBillNumber),
            inArray(salesInvoices.docType, E_WAY_KINDS),
            inArray(salesInvoices.status, FINISHED),
          ),
        )
        .orderBy(desc(salesInvoices.invoiceDate), desc(salesInvoices.createdAt))
        .limit(300);

      return { items: bills, eligibleDocs };
    });
  }

  async createEwayBill(
    organizationId: string,
    userId: string,
    input: EwayTransportInput & {
      salesInvoiceId: string;
      ewayBillNumber?: string;
      validUntil?: string;
    },
  ) {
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
            isNull(salesInvoices.deletedAt),
          ),
        )
        .limit(1);
      if (!org || !inv) throw new NotFoundError('Sales document not found');
      if (!E_WAY_KINDS.includes(inv.docType) || !FINISHED.includes(inv.status)) {
        throw new ConflictError('An e-way bill is only for a finished invoice, counter bill or delivery challan');
      }
      if (inv.ewayBillNumber) {
        throw new ConflictError(`${inv.invoiceNumber} already has the e-way bill no. ${inv.ewayBillNumber}`);
      }

      const items = await tx
        .select()
        .from(salesInvoiceItems)
        .where(
          and(
            eq(salesInvoiceItems.invoiceId, inv.id),
            eq(salesInvoiceItems.organizationId, organizationId),
          ),
        );
      const [buyer] = inv.customerId
        ? await tx
            .select({ pinCode: customers.pinCode })
            .from(customers)
            .where(
              and(eq(customers.id, inv.customerId), eq(customers.organizationId, organizationId)),
            )
            .limit(1)
        : [];
      const nicPayload = buildEwayPayload(org, inv, items, buyer?.pinCode ?? null, input);
      const [bill] = nicPayload.billLists;

      // The portal issues the number after the file is uploaded, so it is saved later.
      const ewayBillNumber = input.ewayBillNumber || inv.ewayBillNumber || null;
      if (input.ewayBillNumber) {
        await tx
          .update(salesInvoices)
          .set({ ewayBillNumber, updatedAt: new Date() })
          .where(eq(salesInvoices.id, inv.id));
      }
      // A file made again takes the place of the one before it.
      await tx
        .update(ewayBills)
        .set({ deletedAt: new Date() })
        .where(
          and(
            eq(ewayBills.organizationId, organizationId),
            eq(ewayBills.salesInvoiceId, inv.id),
            isNull(ewayBills.deletedAt),
          ),
        );

      const [created] = await tx
        .insert(ewayBills)
        .values({
          organizationId,
          salesInvoiceId: inv.id,
          ewayBillNumber,
          transporterName: input.transporterName || null,
          transporterId: bill.transporterId || null,
          vehicleNumber: bill.vehicleNo || null,
          distanceKm: input.distanceKm,
          transportMode: input.transportMode,
          supplyType: 'outward',
          // Counted from the day the portal gives the number.
          validUntil: input.validUntil ?? null,
          status: 'generated',
          nicPayload,
          createdBy: userId,
        })
        .returning();

      await writeAuditLog(tx, {
        organizationId,
        userId,
        action: 'eway_bill.created',
        entityType: 'eway_bill',
        entityId: created.id,
        metadata: { ewayBillNumber, invoiceNumber: inv.invoiceNumber },
      });

      return created;
    });
  }

  // ---------- GST COMPLIANCE & 2A / 2B ITC MATCH ----------

  async getGstOverview(organizationId: string, month = todayIsoDate().slice(0, 7)) {
    return this.dbProvider.withTenant(organizationId, async (tx) => {
      const period = monthSpan(month);
      const sales = (
        await tx.execute(sql`
          SELECT COALESCE(SUM(f.taxable), 0)::numeric(14,2) AS taxable, COALESCE(SUM(f.cgst), 0)::numeric(14,2) AS cgst,
                 COALESCE(SUM(f.sgst), 0)::numeric(14,2) AS sgst, COALESCE(SUM(f.igst), 0)::numeric(14,2) AS igst,
                 COALESCE(SUM(f.tax), 0)::numeric(14,2) AS tax
          FROM ${salesFlow(organizationId, period)} f`)
      ).rows[0] as Record<string, string>;
      const bought = (
        await tx.execute(sql`
          SELECT COALESCE(SUM(f.taxable), 0)::numeric(14,2) AS taxable, COALESCE(SUM(f.claimable), 0)::numeric(14,2) AS claimable
          FROM ${purchaseFlow(organizationId, period)} f`)
      ).rows[0] as Record<string, string>;
      const spent = (
        await tx.execute(sql`
          SELECT COALESCE(SUM(f.claimable), 0)::numeric(14,2) AS claimable
          FROM ${expenseFlow(organizationId, period)} f`)
      ).rows[0] as Record<string, string>;
      const claimable = dec(bought.claimable).plus(dec(spent.claimable));

      return {
        filingPeriod: month,
        outputTax: {
          taxableSales: sales.taxable,
          cgst: sales.cgst,
          sgst: sales.sgst,
          igst: sales.igst,
          totalOutputTax: sales.tax,
        },
        inputTaxCredit: {
          taxablePurchases: bought.taxable,
          onExpenses: spent.claimable,
          totalItc: round2(claimable),
        },
        netGstPayable: round2(dec(sales.tax).minus(claimable)),
      };
    });
  }

  /**
   * The pasted rows of a month beside your own purchases. They are compared each time, so a purchase
   * that is entered or corrected later is found too.
   */
  async listGstrPortal(
    organizationId: string,
    returnType: '2A' | '2B',
    filingPeriod = todayIsoDate().slice(0, 7),
  ) {
    return this.dbProvider.withTenant(organizationId, async (tx) => {
      const rows = await tx
        .select()
        .from(gstPortalRecords)
        .where(
          and(
            eq(gstPortalRecords.organizationId, organizationId),
            eq(gstPortalRecords.returnType, returnType),
          ),
        )
        .orderBy(desc(gstPortalRecords.invoiceDate));
      const books = await tx
        .select()
        .from(purchases)
        .where(
          and(
            eq(purchases.organizationId, organizationId),
            isNull(purchases.deletedAt),
            sql`${purchases.status} IN ('received', 'partially_paid', 'paid')`,
          ),
        );
      const byKey = new Map(
        books.map((b) => [billKey(b.supplierGstinSnapshot, b.supplierInvoiceNumber ?? b.purchaseNumber), b]),
      );

      const found = new Set<string>();
      const portalRecords = [];
      for (const row of rows) {
        const bill =
          byKey.get(billKey(row.supplierGstin, row.invoiceNumber)) ??
          byKey.get(billKey(null, row.invoiceNumber));
        if (bill) found.add(bill.id);
        if (row.filingPeriod !== filingPeriod) continue;
        const near = (a: string, b: string) => dec(a).minus(dec(b)).abs().lte(1);
        portalRecords.push({
          ...row,
          matchedPurchaseId: bill?.id ?? null,
          matchStatus: !bill
            ? 'missing_in_books'
            : near(bill.taxAmount, row.totalTax) && near(bill.grandTotal, row.invoiceTotal)
              ? 'matched'
              : 'mismatch',
        });
      }

      const { from, to } = monthSpan(filingPeriod);
      // A supplier without a GSTIN files nothing, so those bills are never on the portal.
      const missingInPortal = books
        .filter(
          (b) =>
            b.supplierGstinSnapshot && !found.has(b.id) && b.purchaseDate >= from && b.purchaseDate <= to,
        )
        .map((b) => ({
          id: b.id,
          supplierGstin: b.supplierGstinSnapshot,
          supplierName: b.supplierNameSnapshot,
          invoiceNumber: b.supplierInvoiceNumber || b.purchaseNumber,
          invoiceDate: b.purchaseDate,
          totalTax: b.taxAmount,
          invoiceTotal: b.grandTotal,
          matchStatus: 'missing_in_portal' as const,
        }));

      return { filingPeriod, returnType, portalRecords, missingInPortal };
    });
  }

  /** Saves pasted rows. A bill that was pasted before is replaced, so pasting twice changes nothing. */
  async importGstrPortal(
    organizationId: string,
    userId: string,
    input: {
      returnType: '2A' | '2B';
      filingPeriod: string;
      records: Array<{
        supplierGstin: string;
        supplierName?: string;
        invoiceNumber: string;
        invoiceDate: string;
        taxableAmount: number;
        cgstAmount?: number;
        sgstAmount?: number;
        igstAmount?: number;
        totalTax?: number;
        invoiceTotal?: number;
      }>;
    },
  ) {
    return this.dbProvider.withTenant(organizationId, async (tx) => {
      // The portal writes a bill with two GST rates as two rows.
      const bills = new Map<string, (typeof input.records)[number]>();
      const seen = new Set<string>();
      for (const rec of input.records) {
        const text = JSON.stringify(rec);
        if (seen.has(text)) continue;
        seen.add(text);
        const key = billKey(rec.supplierGstin, rec.invoiceNumber);
        const other = bills.get(key);
        const plus = (a?: number, b?: number) => (a === undefined && b === undefined ? undefined : (a ?? 0) + (b ?? 0));
        bills.set(
          key,
          other
            ? {
                ...other,
                taxableAmount: other.taxableAmount + rec.taxableAmount,
                cgstAmount: plus(other.cgstAmount, rec.cgstAmount),
                sgstAmount: plus(other.sgstAmount, rec.sgstAmount),
                igstAmount: plus(other.igstAmount, rec.igstAmount),
                totalTax: plus(other.totalTax, rec.totalTax),
                invoiceTotal: Math.max(other.invoiceTotal ?? 0, rec.invoiceTotal ?? 0) || undefined,
              }
            : rec,
        );
      }

      const before = await tx
        .select({
          id: gstPortalRecords.id,
          supplierGstin: gstPortalRecords.supplierGstin,
          invoiceNumber: gstPortalRecords.invoiceNumber,
        })
        .from(gstPortalRecords)
        .where(
          and(
            eq(gstPortalRecords.organizationId, organizationId),
            eq(gstPortalRecords.returnType, input.returnType),
          ),
        );
      const replaced = before.filter((r) => bills.has(billKey(r.supplierGstin, r.invoiceNumber)));
      if (replaced.length > 0) {
        await tx.delete(gstPortalRecords).where(
          and(
            eq(gstPortalRecords.organizationId, organizationId),
            inArray(
              gstPortalRecords.id,
              replaced.map((r) => r.id),
            ),
          ),
        );
      }

      const records = await tx
        .insert(gstPortalRecords)
        .values(
          [...bills.values()].map((rec) => {
            const split = dec(rec.cgstAmount ?? 0).plus(rec.sgstAmount ?? 0).plus(rec.igstAmount ?? 0);
            const totalTax = rec.totalTax === undefined ? split : dec(rec.totalTax);
            return {
              organizationId,
              returnType: input.returnType,
              filingPeriod: input.filingPeriod,
              supplierGstin: rec.supplierGstin.trim().toUpperCase(),
              supplierName: rec.supplierName || null,
              invoiceNumber: rec.invoiceNumber.trim(),
              invoiceDate: rec.invoiceDate,
              taxableAmount: round2(rec.taxableAmount),
              cgstAmount: round2(rec.cgstAmount ?? 0),
              sgstAmount: round2(rec.sgstAmount ?? 0),
              igstAmount: round2(rec.igstAmount ?? 0),
              totalTax: round2(totalTax),
              invoiceTotal: round2(
                rec.invoiceTotal === undefined ? dec(rec.taxableAmount).plus(totalTax) : rec.invoiceTotal,
              ),
              rawData: rec,
              createdBy: userId,
            };
          }),
        )
        .returning();

      return { importedCount: records.length, replacedCount: replaced.length, records };
    });
  }

  /** Takes away the pasted rows of one month, for a wrong paste. Your purchases stay as they are. */
  async clearGstrPortal(
    organizationId: string,
    userId: string,
    returnType: '2A' | '2B',
    filingPeriod: string,
  ) {
    return this.dbProvider.withTenant(organizationId, async (tx) => {
      const gone = await tx
        .delete(gstPortalRecords)
        .where(
          and(
            eq(gstPortalRecords.organizationId, organizationId),
            eq(gstPortalRecords.returnType, returnType),
            eq(gstPortalRecords.filingPeriod, filingPeriod),
          ),
        )
        .returning({ id: gstPortalRecords.id });
      await writeAuditLog(tx, {
        organizationId,
        userId,
        action: 'gst.portal_rows_cleared',
        entityType: 'gst_portal',
        metadata: { returnType, filingPeriod, rows: gone.length },
      });
      return { clearedCount: gone.length };
    });
  }

  // ---------- PAYMENT FOLLOW-UP RULES ----------

  async listFollowups(organizationId: string) {
    return this.dbProvider.withTenant(organizationId, async (tx) => {
      await this.ensureFollowupRules(tx, organizationId);
      const rules = await tx
        .select()
        .from(paymentFollowupRules)
        .where(eq(paymentFollowupRules.organizationId, organizationId));

      const overdueInvoices = await tx.execute(sql`
        SELECT
          si.id,
          si.invoice_number,
          si.invoice_date::text AS invoice_date,
          si.due_date::text AS due_date,
          si.customer_name_snapshot AS customer_name,
          COALESCE(NULLIF(c.phone, ''), si.customer_phone_snapshot) AS customer_phone,
          c.email AS customer_email,
          si.balance_due::numeric(14,2)::text AS balance_due,
          si.currency_code
        FROM sales_invoices si
        LEFT JOIN customers c ON c.id = si.customer_id
        WHERE si.organization_id = ${organizationId}
          AND si.deleted_at IS NULL
          AND si.status IN ('finalized', 'partially_paid')
          AND si.balance_due > 0
        ORDER BY si.due_date ASC NULLS LAST, si.invoice_date
        LIMIT 1000
      `);

      return { rules, invoices: overdueInvoices.rows };
    });
  }

  async saveFollowupRule(
    organizationId: string,
    input: {
      id?: string;
      name: string;
      triggerType: 'before_due' | 'on_due' | 'after_due';
      daysOffset: number;
      channel: 'email' | 'whatsapp' | 'both';
      subjectTemplate: string;
      messageTemplate: string;
      isActive: boolean;
    },
  ) {
    return this.dbProvider.withTenant(organizationId, async (tx) => {
      if (input.id) {
        const [updated] = await tx
          .update(paymentFollowupRules)
          .set({
            name: input.name,
            triggerType: input.triggerType,
            daysOffset: input.daysOffset,
            channel: input.channel,
            subjectTemplate: input.subjectTemplate,
            messageTemplate: input.messageTemplate,
            isActive: input.isActive,
            updatedAt: new Date(),
          })
          .where(
            and(
              eq(paymentFollowupRules.id, input.id),
              eq(paymentFollowupRules.organizationId, organizationId),
            ),
          )
          .returning();
        if (!updated) throw new NotFoundError('Follow-up rule not found');
        return updated;
      }

      const [created] = await tx
        .insert(paymentFollowupRules)
        .values({
          organizationId,
          name: input.name,
          triggerType: input.triggerType,
          daysOffset: input.daysOffset,
          channel: input.channel,
          subjectTemplate: input.subjectTemplate,
          messageTemplate: input.messageTemplate,
          isActive: input.isActive,
        })
        .returning();
      return created;
    });
  }
}
