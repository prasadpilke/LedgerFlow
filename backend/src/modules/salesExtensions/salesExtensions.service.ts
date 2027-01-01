import { and, asc, desc, eq, inArray, isNull, lte, ne, sql } from 'drizzle-orm';
import {
  customers,
  jobWorkOrders,
  organizations,
  recurringSchedules,
  salesInvoiceItems,
  salesInvoices,
  suppliers,
} from '../../database/schema.js';
import type { AppDb, DatabaseProvider } from '../../providers/interfaces.js';
import { writeAuditLog } from '../../utils/audit.js';
import { addDays, assertNotBefore, assertNotFuture } from '../../utils/dateRules.js';
import { BadRequestError, ConflictError, NotFoundError } from '../../utils/errors.js';
import { gstStateCode } from '../../utils/gst.js';
import { dec, getFinancialYear, todayIsoDate } from '../../utils/money.js';
import { assertNotPeriodLocked } from '../../utils/periodLock.js';
import { nextSequentialNumber } from '../../utils/sequences.js';
import { portalUnit } from '../compliance/ewayPayload.js';
import { SalesService } from '../sales/sales.service.js';
import { InventoryService } from '../inventory/inventory.service.js';
import { assertProductQuantities, assertProductsAccessible } from '../products/productAccess.js';

/** `firstDay` is the day of the month it was set up for, so after a short month the 31st comes back. */
function addFrequencyInterval(isoDate: string, frequency: string, firstDay: number): string {
  if (frequency === 'weekly') return addDays(isoDate, 7);
  const d = new Date(`${isoDate.slice(0, 10)}T00:00:00Z`);
  // A bill of the 31st falls on the last day of a shorter month, not in the month after it.
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() + (frequency === 'monthly' ? 1 : frequency === 'quarterly' ? 3 : 12));
  const lastDay = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
  d.setUTCDate(Math.min(firstDay, lastDay));
  return d.toISOString().slice(0, 10);
}

interface RecurringInput {
  scheduleName: string;
  customerId: string;
  frequency: 'weekly' | 'monthly' | 'quarterly' | 'yearly';
  /** The first one, or when it is changed the next one. */
  startDate: string;
  endDate?: string | null;
  autoFinalize?: boolean;
  templatePayload: Record<string, unknown> & {
    items: Array<{ productId: string; variantId?: string | null; loose?: boolean; quantity: number }>;
  };
}

type Invoice = typeof salesInvoices.$inferSelect;
type InvoiceItem = typeof salesInvoiceItems.$inferSelect;
type Organization = typeof organizations.$inferSelect;

const E_INVOICE_KINDS = ['tax_invoice', 'pos_bill', 'export_tax', 'sales_adjustment'];
const FINISHED = ['finalized', 'partially_paid', 'paid'];
const PIN_CODE = /^[1-9]\d{5}$/;

/** What the e-invoice portal would refuse, each said as the thing to do about it. */
function eInvoiceProblems(
  org: Organization,
  inv: Invoice,
  items: Array<Pick<InvoiceItem, 'hsnSacSnapshot'>>,
  buyerPin: string | null,
): string[] {
  const isExport = inv.docType === 'export_tax';
  const problems: string[] = [];
  if (!org.gstin) problems.push('Add your GSTIN under Business settings');
  if (!org.addressLine1 || !org.city) problems.push('Add your address and city under Business settings');
  if (!PIN_CODE.test(org.pinCode?.trim() ?? '')) problems.push('Add your PIN code under Business settings');
  if (!isExport) {
    if (!inv.customerGstinSnapshot) problems.push('The bill has no GSTIN of the customer');
    if (!inv.billingAddressSnapshot) problems.push('The bill has no address of the customer');
    if (!PIN_CODE.test(buyerPin?.trim() ?? '')) problems.push('The customer has no PIN code');
    if (!gstStateCode({ state: inv.placeOfSupply })) problems.push('The bill has no place of supply');
  }
  if (items.some((it) => !/^(\d{4}|\d{6}|\d{8})$/.test(it.hsnSacSnapshot ?? ''))) {
    problems.push('An item has no HSN or SAC code of 4, 6 or 8 digits');
  }
  return problems;
}

/** Repeat invoices, goods sent out for job work, and the file for an e-invoice. */
export class SalesExtensionsService {
  private readonly salesService: SalesService;
  private readonly inventoryService: InventoryService;

  constructor(private readonly dbProvider: DatabaseProvider) {
    this.salesService = new SalesService(dbProvider);
    this.inventoryService = new InventoryService(dbProvider);
  }

  // ---------- AUTO-BILLING (RECURRING SCHEDULES) ----------

  async listRecurring(organizationId: string) {
    return this.dbProvider.withTenant(organizationId, async (tx) => {
      return tx
        .select({
          schedule: recurringSchedules,
          customerName: customers.name,
        })
        .from(recurringSchedules)
        .leftJoin(customers, eq(customers.id, recurringSchedules.customerId))
        .where(
          and(
            eq(recurringSchedules.organizationId, organizationId),
            isNull(recurringSchedules.deletedAt),
          ),
        )
        // Running ones first, and of those the one that is due first.
        .orderBy(
          sql`CASE ${recurringSchedules.status} WHEN 'active' THEN 0 WHEN 'paused' THEN 1 ELSE 2 END`,
          asc(recurringSchedules.nextRunDate),
        );
    });
  }

  private async assertRecurring(tx: AppDb, organizationId: string, input: RecurringInput) {
    assertNotBefore('endDate', 'The last date', input.endDate ?? undefined, input.startDate, 'first date');
    const [buyer] = await tx
      .select({ name: customers.name, status: customers.status })
      .from(customers)
      .where(and(eq(customers.id, input.customerId), eq(customers.organizationId, organizationId)));
    if (!buyer) throw new NotFoundError('Customer not found');
    if (buyer.status !== 'active') {
      throw new ConflictError(`${buyer.name} is archived. Bring this customer back first`);
    }
    await assertProductsAccessible(tx, organizationId, input.templatePayload.items);
    await assertProductQuantities(tx, organizationId, input.templatePayload.items);
  }

  async createRecurring(organizationId: string, userId: string, input: RecurringInput) {
    return this.dbProvider.withTenant(organizationId, async (tx) => {
      await this.assertRecurring(tx, organizationId, input);
      const [created] = await tx
        .insert(recurringSchedules)
        .values({
          organizationId,
          scheduleName: input.scheduleName,
          customerId: input.customerId,
          frequency: input.frequency,
          startDate: input.startDate,
          nextRunDate: input.startDate,
          endDate: input.endDate ?? null,
          autoFinalize: Boolean(input.autoFinalize),
          templatePayload: input.templatePayload,
          createdBy: userId,
        })
        .returning();

      await writeAuditLog(tx, {
        organizationId,
        userId,
        action: 'recurring.created',
        entityType: 'recurring_schedule',
        entityId: created.id,
        metadata: { scheduleName: created.scheduleName, frequency: created.frequency },
      });

      return created;
    });
  }

  /** Changes everything but the status. `startDate` is when the next one is due. */
  async updateRecurring(
    organizationId: string,
    userId: string,
    scheduleId: string,
    input: RecurringInput,
  ) {
    return this.dbProvider.withTenant(organizationId, async (tx) => {
      const mine = and(
        eq(recurringSchedules.id, scheduleId),
        eq(recurringSchedules.organizationId, organizationId),
        isNull(recurringSchedules.deletedAt),
      );
      const [sched] = await tx.select().from(recurringSchedules).where(mine).limit(1).for('update');
      if (!sched) throw new NotFoundError('This repeat invoice was not found');
      if (sched.status === 'completed') {
        throw new ConflictError('This repeat invoice was stopped for good. Make a new one');
      }
      await this.assertRecurring(tx, organizationId, input);
      const [updated] = await tx
        .update(recurringSchedules)
        .set({
          scheduleName: input.scheduleName,
          customerId: input.customerId,
          frequency: input.frequency,
          // The day of the month comes from the start date, so it only moves with a new due date.
          ...(input.startDate === sched.nextRunDate
            ? {}
            : { startDate: input.startDate, nextRunDate: input.startDate }),
          endDate: input.endDate ?? null,
          autoFinalize: Boolean(input.autoFinalize),
          templatePayload: input.templatePayload,
          updatedAt: new Date(),
        })
        .where(mine)
        .returning();
      await writeAuditLog(tx, {
        organizationId,
        userId,
        action: 'recurring.updated',
        entityType: 'recurring_schedule',
        entityId: scheduleId,
        metadata: { scheduleName: input.scheduleName },
      });
      return updated;
    });
  }

  async updateRecurringStatus(
    organizationId: string,
    scheduleId: string,
    status: 'active' | 'paused' | 'completed',
  ) {
    return this.dbProvider.withTenant(organizationId, async (tx) => {
      const [updated] = await tx
        .update(recurringSchedules)
        .set({ status, updatedAt: new Date() })
        .where(
          and(
            eq(recurringSchedules.id, scheduleId),
            eq(recurringSchedules.organizationId, organizationId),
            ne(recurringSchedules.status, 'completed'),
          ),
        )
        .returning();
      if (!updated) throw new NotFoundError('This repeat invoice was not found, or it was stopped for good');
      return updated;
    });
  }

  async runRecurringSchedule(organizationId: string, userId: string, scheduleId: string) {
    return this.dbProvider.withTenant(organizationId, async (tx) => {
      const [sched] = await tx
        .select()
        .from(recurringSchedules)
        .where(
          and(
            eq(recurringSchedules.id, scheduleId),
            eq(recurringSchedules.organizationId, organizationId),
            isNull(recurringSchedules.deletedAt),
          ),
        )
        .limit(1)
        .for('update');
      if (!sched) throw new NotFoundError('Recurring schedule not found');
      if (sched.status === 'completed') {
        throw new ConflictError('Schedule has already completed');
      }
      if (sched.status === 'paused') {
        throw new ConflictError('This repeat invoice is paused. Start it again first');
      }

      const payload = (sched.templatePayload || {}) as {
        items?: Array<{
          productId: string;
          variantId?: string | null;
          loose?: boolean;
          quantity: number;
          unitPrice?: number;
          taxRate?: number;
        }>;
        notes?: string;
        warehouseId?: string;
        paymentTerms?: string;
      };
      if (!payload.items || payload.items.length === 0) {
        throw new BadRequestError('Recurring template requires at least one product line');
      }

      const invoiceRes = await this.salesService.createInvoiceInTx(tx, organizationId, userId, {
        customerId: sched.customerId,
        warehouseId: payload.warehouseId,
        invoiceDate: todayIsoDate(),
        paymentTerms: payload.paymentTerms,
        notes: payload.notes || sched.scheduleName,
        items: payload.items,
        finalizeImmediately: sched.autoFinalize,
      });

      const nextDate = addFrequencyInterval(
        sched.nextRunDate,
        sched.frequency,
        Number(String(sched.startDate).slice(8, 10)),
      );
      const nextStatus =
        sched.endDate && nextDate > String(sched.endDate) ? 'completed' : sched.status;

      const [updatedSched] = await tx
        .update(recurringSchedules)
        .set({
          lastRunAt: new Date(),
          nextRunDate: nextDate,
          runCount: Number(sched.runCount) + 1,
          status: nextStatus,
          updatedAt: new Date(),
        })
        .where(and(eq(recurringSchedules.organizationId, organizationId), eq(recurringSchedules.id, sched.id)))
        .returning();

      return { schedule: updatedSched, invoice: invoiceRes.invoice };
    });
  }

  async processDueSchedules(organizationId: string, userId: string) {
    const today = todayIsoDate();
    const dueIds = await this.dbProvider.withTenant(organizationId, async (tx) => {
      const rows = await tx
        .select({ id: recurringSchedules.id })
        .from(recurringSchedules)
        .where(
          and(
            eq(recurringSchedules.organizationId, organizationId),
            eq(recurringSchedules.status, 'active'),
            lte(recurringSchedules.nextRunDate, today),
            isNull(recurringSchedules.deletedAt),
          ),
        );
      return rows.map((r) => r.id);
    });

    const generated = [];
    for (const id of dueIds) {
      generated.push(await this.runRecurringSchedule(organizationId, userId, id));
    }
    return { processedCount: generated.length, generated };
  }

  // ---------- JOB WORK ORDERS ----------

  async listJobWork(organizationId: string) {
    return this.dbProvider.withTenant(organizationId, async (tx) => {
      return tx
        .select()
        .from(jobWorkOrders)
        .where(and(eq(jobWorkOrders.organizationId, organizationId), isNull(jobWorkOrders.deletedAt)))
        .orderBy(desc(jobWorkOrders.issueDate), desc(jobWorkOrders.createdAt));
    });
  }

  async createJobWork(
    organizationId: string,
    userId: string,
    input: {
      direction: 'outward' | 'inward';
      partyType: 'customer' | 'supplier';
      customerId?: string | null;
      supplierId?: string | null;
      warehouseId?: string | null;
      challanRef?: string;
      issueDate?: string;
      expectedReturnDate?: string;
      processType?: string;
      notes?: string;
      items: Array<{
        productId?: string;
        itemName: string;
        quantity: number;
        unit?: string;
        unitCost?: number;
        remarks?: string;
      }>;
    },
  ) {
    return this.dbProvider.withTenant(organizationId, async (tx) => {
      const issueDate = input.issueDate || todayIsoDate();
      assertNotFuture('issueDate', 'The date', issueDate);
      assertNotBefore('expectedReturnDate', 'Back by', input.expectedReturnDate, issueDate, 'day it left');
      await assertNotPeriodLocked(tx, organizationId, issueDate);
      if (input.warehouseId) {
        await this.inventoryService.assertWarehouseAccess(tx, organizationId, input.warehouseId);
      }
      await assertProductsAccessible(
        tx,
        organizationId,
        input.items.flatMap((i) => (i.productId ? [{ productId: i.productId }] : [])),
      );
      await assertProductQuantities(
        tx,
        organizationId,
        input.items.flatMap((i) =>
          i.productId ? [{ productId: i.productId, quantity: i.quantity }] : [],
        ),
      );

      let partyName: string;
      if (input.partyType === 'customer') {
        if (!input.customerId) throw new BadRequestError('Choose the customer');
        const [c] = await tx
          .select({ name: customers.name })
          .from(customers)
          .where(and(eq(customers.id, input.customerId), eq(customers.organizationId, organizationId)))
          .limit(1);
        if (!c) throw new NotFoundError('Customer not found');
        partyName = c.name;
      } else {
        if (!input.supplierId) throw new BadRequestError('Choose the supplier');
        const [s] = await tx
          .select({ name: suppliers.name })
          .from(suppliers)
          .where(and(eq(suppliers.id, input.supplierId), eq(suppliers.organizationId, organizationId)))
          .limit(1);
        if (!s) throw new NotFoundError('Supplier not found');
        partyName = s.name;
      }

      const [org] = await tx
        .select({ fyStart: organizations.financialYearStartMonth })
        .from(organizations)
        .where(eq(organizations.id, organizationId))
        .limit(1);

      const fy = getFinancialYear(issueDate, org?.fyStart ?? 4);
      const jobNumber = await nextSequentialNumber(tx, {
        organizationId,
        sequenceType: 'job_work',
        financialYear: fy,
        prefix: 'JW',
      });

      const totalValue = input.items
        .reduce((acc, it) => acc + Number(it.quantity) * Number(it.unitCost ?? 0), 0)
        .toFixed(2);

      const [created] = await tx
        .insert(jobWorkOrders)
        .values({
          organizationId,
          jobNumber,
          direction: input.direction,
          partyType: input.partyType,
          customerId: input.customerId ?? null,
          supplierId: input.supplierId ?? null,
          partyNameSnapshot: partyName,
          warehouseId: input.warehouseId ?? null,
          challanRef: input.challanRef || null,
          issueDate,
          expectedReturnDate: input.expectedReturnDate || null,
          processType: input.processType || null,
          status: 'open',
          items: input.items,
          totalValue,
          notes: input.notes || null,
          createdBy: userId,
        })
        .returning();

      return created;
    });
  }

  async updateJobWorkStatus(
    organizationId: string,
    id: string,
    status: 'open' | 'in_process' | 'completed' | 'cancelled',
  ) {
    return this.dbProvider.withTenant(organizationId, async (tx) => {
      const [updated] = await tx
        .update(jobWorkOrders)
        .set({
          status,
          completionDate: status === 'completed' ? todayIsoDate() : null,
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(jobWorkOrders.id, id),
            eq(jobWorkOrders.organizationId, organizationId),
            isNull(jobWorkOrders.deletedAt),
            inArray(jobWorkOrders.status, ['open', 'in_process']),
          ),
        )
        .returning();
      if (!updated) throw new ConflictError('This job work is already finished or cancelled');
      return updated;
    });
  }

  // ---------- E-INVOICE HUB ----------

  async listEInvoices(organizationId: string) {
    return this.dbProvider.withTenant(organizationId, async (tx) => {
      const [org] = await tx
        .select()
        .from(organizations)
        .where(eq(organizations.id, organizationId))
        .limit(1);

      const invoices = await tx
        .select({ inv: salesInvoices, buyerPin: customers.pinCode })
        .from(salesInvoices)
        .leftJoin(customers, eq(customers.id, salesInvoices.customerId))
        .where(
          and(
            eq(salesInvoices.organizationId, organizationId),
            isNull(salesInvoices.deletedAt),
            inArray(salesInvoices.docType, E_INVOICE_KINDS),
            // A counter bill only needs one when the buyer has a GSTIN.
            sql`(${salesInvoices.docType} <> 'pos_bill' OR ${salesInvoices.customerGstinSnapshot} IS NOT NULL)`,
            inArray(salesInvoices.status, FINISHED),
            eq(salesInvoices.gstApplicable, true),
          ),
        )
        .orderBy(desc(salesInvoices.invoiceDate), desc(salesInvoices.createdAt))
        .limit(150);

      const items = invoices.length
        ? await tx
            .select({ invoiceId: salesInvoiceItems.invoiceId, hsnSacSnapshot: salesInvoiceItems.hsnSacSnapshot })
            .from(salesInvoiceItems)
            .where(
              and(
                eq(salesInvoiceItems.organizationId, organizationId),
                inArray(salesInvoiceItems.invoiceId, invoices.map(({ inv }) => inv.id)),
              ),
            )
        : [];

      const enriched = invoices.map(({ inv, buyerPin }) => {
        const own = items.filter((it) => it.invoiceId === inv.id);
        const problems = eInvoiceProblems(org, inv, own, buyerPin);
        return { ...inv, itemCount: own.length, validationErrors: problems, isEligibleValid: problems.length === 0 };
      });

      return { items: enriched };
    });
  }

  /** The bill, when it is a kind that needs an e-invoice and it is finished. */
  private async eInvoiceBill(tx: AppDb, organizationId: string, invoiceId: string) {
    const [found] = await tx
      .select({ inv: salesInvoices, buyerPin: customers.pinCode })
      .from(salesInvoices)
      .leftJoin(customers, eq(customers.id, salesInvoices.customerId))
      .where(
        and(
          eq(salesInvoices.id, invoiceId),
          eq(salesInvoices.organizationId, organizationId),
          isNull(salesInvoices.deletedAt),
        ),
      )
      .limit(1);
    if (!found) throw new NotFoundError('Invoice not found');
    if (!E_INVOICE_KINDS.includes(found.inv.docType) || !FINISHED.includes(found.inv.status)) {
      throw new ConflictError('An e-invoice is only for a finished invoice');
    }
    return found;
  }

  async getNicEInvoiceJson(organizationId: string, invoiceId: string) {
    return this.dbProvider.withTenant(organizationId, async (tx) => {
      const [org] = await tx
        .select()
        .from(organizations)
        .where(eq(organizations.id, organizationId))
        .limit(1);
      const { inv, buyerPin } = await this.eInvoiceBill(tx, organizationId, invoiceId);

      const items = await tx
        .select()
        .from(salesInvoiceItems)
        .where(and(eq(salesInvoiceItems.organizationId, organizationId), eq(salesInvoiceItems.invoiceId, inv.id)))
        .orderBy(asc(salesInvoiceItems.lineNo));
      const problems = eInvoiceProblems(org, inv, items, buyerPin);
      if (problems.length > 0) throw new BadRequestError(`${problems.join('. ')}.`);

      const isExport = inv.docType === 'export_tax';
      const code = (stateCode: number | null) => String(stateCode ?? '').padStart(2, '0');
      // The discount of a line is already out of its taxable amount, so only the one on the whole bill is left.
      const billDiscount = items.reduce((left, it) => left.minus(dec(it.discountAmount)), dec(inv.discountAmount));
      const charges = dec(inv.shippingCharges).plus(dec(inv.packagingCharges)).plus(dec(inv.additionalCharges));

      return {
        Version: '1.1',
        TranDtls: {
          TaxSch: 'GST',
          SupTyp: !isExport ? 'B2B' : dec(inv.taxAmount).gt(0) ? 'EXPWP' : 'EXPWOP',
          RegRev: 'N',
          IgstOnIntra: 'N',
        },
        DocDtls: {
          Typ: inv.docType === 'sales_adjustment' ? 'DBN' : 'INV',
          No: inv.invoiceNumber,
          Dt: inv.invoiceDate.split('-').reverse().join('/'),
        },
        SellerDtls: {
          Gstin: org.gstin,
          LglNm: org.name,
          Addr1: org.addressLine1,
          Loc: org.city,
          Pin: Number(org.pinCode),
          Stcd: code(gstStateCode(org)),
        },
        // For a buyer abroad the portal wants these fixed values.
        BuyerDtls: isExport
          ? {
              Gstin: 'URP',
              LglNm: inv.customerNameSnapshot,
              Pos: '96',
              Addr1: inv.billingAddressSnapshot || inv.customerNameSnapshot,
              Loc: inv.customerStateSnapshot || 'Outside India',
              Pin: 999999,
              Stcd: '96',
            }
          : {
              Gstin: inv.customerGstinSnapshot,
              LglNm: inv.customerNameSnapshot,
              Pos: code(gstStateCode({ state: inv.placeOfSupply })),
              Addr1: inv.billingAddressSnapshot,
              Loc: inv.customerStateSnapshot || inv.placeOfSupply,
              Pin: Number(buyerPin),
              Stcd: code(gstStateCode({ gstin: inv.customerGstinSnapshot })),
            },
        ItemList: items.map((it, idx) => ({
          SlNo: String(idx + 1),
          PrdDesc: it.productNameSnapshot,
          // Codes of services start with 99.
          IsServc: it.hsnSacSnapshot?.startsWith('99') ? 'Y' : 'N',
          HsnCd: it.hsnSacSnapshot,
          Qty: Number(it.quantity),
          Unit: portalUnit(it.unitNameSnapshot),
          UnitPrice: Number(it.unitPrice),
          TotAmt: dec(it.taxableAmount).plus(dec(it.discountAmount)).toNumber(),
          Discount: Number(it.discountAmount),
          AssAmt: Number(it.taxableAmount),
          GstRt: Number(it.taxRate),
          IgstAmt: Number(it.igstAmount),
          CgstAmt: Number(it.cgstAmount),
          SgstAmt: Number(it.sgstAmount),
          TotItemVal: Number(it.lineTotal),
        })),
        ValDtls: {
          AssVal: Number(inv.taxableAmount),
          CgstVal: Number(inv.cgstAmount),
          SgstVal: Number(inv.sgstAmount),
          IgstVal: Number(inv.igstAmount),
          Discount: billDiscount.toNumber(),
          OthChrg: charges.toNumber(),
          RndOffAmt: Number(inv.roundOff),
          TotInvVal: Number(inv.grandTotal),
        },
      };
    });
  }

  async recordIrn(
    organizationId: string,
    userId: string,
    invoiceId: string,
    input: { irn: string; ackNumber: string },
  ) {
    return this.dbProvider.withTenant(organizationId, async (tx) => {
      const { inv } = await this.eInvoiceBill(tx, organizationId, invoiceId);
      const [other] = await tx
        .select({ number: salesInvoices.invoiceNumber })
        .from(salesInvoices)
        .where(
          and(
            eq(salesInvoices.organizationId, organizationId),
            eq(salesInvoices.irn, input.irn),
            ne(salesInvoices.id, inv.id),
          ),
        )
        .limit(1);
      if (other) throw new ConflictError(`This IRN is already saved on ${other.number}`);

      const [updated] = await tx
        .update(salesInvoices)
        .set({
          irn: input.irn,
          ackNumber: input.ackNumber,
          ackDate: new Date(),
          eInvoiceStatus: 'generated',
          updatedAt: new Date(),
        })
        .where(and(eq(salesInvoices.organizationId, organizationId), eq(salesInvoices.id, inv.id)))
        .returning();

      await writeAuditLog(tx, {
        organizationId,
        userId,
        action: 'einvoice.irn_recorded',
        entityType: 'sales_invoice',
        entityId: inv.id,
        metadata: { invoiceNumber: inv.invoiceNumber, irn: input.irn },
      });

      return updated;
    });
  }
}
