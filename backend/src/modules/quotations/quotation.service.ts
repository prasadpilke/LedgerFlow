import { and, asc, desc, eq, getTableColumns, ilike, isNull, ne, or, sql } from 'drizzle-orm';
import {
  customerPriceLists,
  customers,
  organizations,
  quotationItems,
  quotations,
  salesOrderItems,
  salesOrders,
} from '../../database/schema.js';
import type { DatabaseProvider } from '../../providers/interfaces.js';
import { writeAuditLog } from '../../utils/audit.js';
import { BadRequestError, ConflictError, NotFoundError } from '../../utils/errors.js';
import { assertNotBefore } from '../../utils/dateRules.js';
import { canChargeGst } from '../../utils/gst.js';
import { dec, getFinancialYear, round2, round4, todayIsoDate } from '../../utils/money.js';
import { buildPaginatedResult } from '../../utils/pagination.js';
import { nextSequentialNumber } from '../../utils/sequences.js';
import { resolveSignature, type SignatureInput } from '../businessImages/businessImage.service.js';
import { InventoryService } from '../inventory/inventory.service.js';
import { assertProductQuantities } from '../products/productAccess.js';
import { SalesService, type SalesLineInput } from '../sales/sales.service.js';

export interface CreateQuotationInput extends SignatureInput {
  customerId?: string | null;
  customerName?: string;
  quotationDate?: string;
  validUntil?: string;
  placeOfSupply?: string;
  discountAmount?: number;
  notes?: string;
  termsAndConditions?: string;
  items: SalesLineInput[];
}

/** The stored discount includes the item discounts; this is the part given on the whole quote. */
function headerDiscount(
  quotation: { discountAmount: string },
  items: Array<{ discountAmount: string }>,
): number {
  const onItems = items.reduce((sum, item) => sum.plus(dec(item.discountAmount)), dec(0));
  return Math.max(0, Number(dec(quotation.discountAmount).minus(onItems)));
}

/** A refused quotation is over. One that ran out can still be used when the seller says so. */
function assertStillOpen(
  qtn: { status: string; expiryDate: string | null },
  evenIfExpired?: boolean,
): void {
  if (qtn.status === 'rejected') {
    throw new ConflictError('This quotation was rejected. Make a copy of it to offer it again');
  }
  const ranOut = qtn.status === 'expired' || (qtn.expiryDate !== null && qtn.expiryDate < todayIsoDate());
  if (ranOut && !evenIfExpired) {
    throw new ConflictError('This quotation has expired. Confirm that its rates still count');
  }
}

/** Quotations, and turning one into an invoice or a sales order. */
export class QuotationService {
  private readonly salesService: SalesService;
  private readonly inventoryService: InventoryService;

  constructor(private readonly dbProvider: DatabaseProvider) {
    this.salesService = new SalesService(dbProvider);
    this.inventoryService = new InventoryService(dbProvider);
  }

  async listQuotations(
    organizationId: string,
    query: { page: number; limit: number; search?: string; status?: string },
  ) {
    return this.dbProvider.withTenant(organizationId, async (tx) => {
      const conditions = [eq(quotations.organizationId, organizationId), isNull(quotations.deletedAt)];
      if (query.status && query.status !== 'all') {
        // Nobody marks a quotation as expired; the date does.
        const ranOut = sql`(${quotations.status} IN ('draft', 'sent') AND ${quotations.expiryDate} < ${todayIsoDate()})`;
        conditions.push(
          query.status === 'expired'
            ? sql`(${quotations.status} = 'expired' OR ${ranOut})`
            : sql`(${quotations.status} = ${query.status} AND NOT COALESCE(${ranOut}, false))`,
        );
      }
      if (query.search) {
        const p = `%${query.search}%`;
        conditions.push(
          or(
            ilike(quotations.quotationNumber, p),
            ilike(quotations.customerNameSnapshot, p),
          )!,
        );
      }

      const whereClause = and(...conditions);
      const [{ count }] = await tx
        .select({ count: sql<number>`count(*)::int` })
        .from(quotations)
        .where(whereClause);

      const rows = await tx
        .select({
          ...getTableColumns(quotations),
          customerPhone: customers.phone,
        })
        .from(quotations)
        .leftJoin(customers, eq(customers.id, quotations.customerId))
        .where(whereClause)
        .orderBy(desc(quotations.quotationDate), desc(quotations.createdAt))
        .limit(query.limit)
        .offset((query.page - 1) * query.limit);

      return buildPaginatedResult(rows, count, query.page, query.limit);
    });
  }

  async getQuotationById(organizationId: string, quotationId: string) {
    return this.dbProvider.withTenant(organizationId, async (tx) => {
      const [quotation] = await tx
        .select()
        .from(quotations)
        .where(
          and(
            eq(quotations.id, quotationId),
            eq(quotations.organizationId, organizationId),
            isNull(quotations.deletedAt),
          ),
        )
        .limit(1);
      if (!quotation) throw new NotFoundError('Quotation not found');

      const items = await tx
        .select()
        .from(quotationItems)
        .where(and(eq(quotationItems.organizationId, organizationId), eq(quotationItems.quotationId, quotationId)))
        .orderBy(asc(quotationItems.lineNo));

      return { quotation, items };
    });
  }

  async createQuotation(organizationId: string, userId: string, input: CreateQuotationInput) {
    return this.dbProvider.withTenant(organizationId, async (tx) => {
      const [org] = await tx
        .select()
        .from(organizations)
        .where(eq(organizations.id, organizationId))
        .limit(1);
      if (!org) throw new NotFoundError('Organization not found');

      let customerRow: typeof customers.$inferSelect | null = null;
      let activePriceListId: string | null = null;
      if (input.customerId) {
        const [found] = await tx
          .select()
          .from(customers)
          .where(
            and(eq(customers.id, input.customerId), eq(customers.organizationId, organizationId)),
          )
          .limit(1);
        if (!found) throw new NotFoundError('Customer not found');
        customerRow = found;

        const [pl] = await tx
          .select({ id: customerPriceLists.id })
          .from(customerPriceLists)
          .where(
            and(
              eq(customerPriceLists.organizationId, organizationId),
              eq(customerPriceLists.customerId, found.id),
              eq(customerPriceLists.isActive, true),
            ),
          )
          .limit(1);
        activePriceListId = pl?.id ?? null;
      }

      const quotationDate = input.quotationDate || todayIsoDate();
      assertNotBefore(
        'validUntil',
        'Valid until date',
        input.validUntil,
        quotationDate,
        'quotation date',
      );
      await assertProductQuantities(tx, organizationId, input.items);
      const fy = getFinancialYear(quotationDate, org.financialYearStartMonth);
      const quotationNumber = await nextSequentialNumber(tx, {
        organizationId,
        sequenceType: 'quotation',
        financialYear: fy,
        prefix: 'QTN',
      });

      const placeOfSupply = input.placeOfSupply || customerRow?.state || org.state || '';
      const gstApplicable = canChargeGst(org);
      const isInterState = Boolean(
        gstApplicable &&
          org.state &&
          placeOfSupply &&
          org.state.trim().toLowerCase() !== placeOfSupply.trim().toLowerCase(),
      );

      const warehouseId = await this.inventoryService.getDefaultWarehouseId(tx, organizationId);
      const calc = await this.salesService.computeInvoiceTotals(tx, organizationId, input.items, {
        warehouseId,
        gstApplicable,
        isInterState,
        extraDiscountAmount: input.discountAmount ?? 0,
        priceListId: activePriceListId,
      });

      const [created] = await tx
        .insert(quotations)
        .values({
          organizationId,
          customerId: customerRow?.id ?? null,
          quotationNumber,
          quotationDate,
          expiryDate: input.validUntil || null,
          customerNameSnapshot:
            customerRow?.name || input.customerName?.trim() || 'Walk-in customer',
          placeOfSupply: placeOfSupply || null,
          isInterState,
          gstApplicable,
          taxInclusive: false,
          status: 'draft',
          subtotal: calc.subtotal,
          discountAmount: calc.discountAmount,
          taxAmount: calc.taxAmount,
          grandTotal: calc.grandTotal,
          notes: input.notes || null,
          termsAndConditions: input.termsAndConditions || null,
          ...(await resolveSignature(tx, organizationId, input, false)),
          createdBy: userId,
        })
        .returning();

      const items = await tx
        .insert(quotationItems)
        .values(
          calc.computedItems.map((item) => ({
            organizationId,
            quotationId: created.id,
            productId: item.productId,
            variantId: item.variantId,
            productNameSnapshot: item.productNameSnapshot,
            skuSnapshot: item.skuSnapshot,
            unitNameSnapshot: item.unitNameSnapshot,
            piecesPerUnit: item.piecesPerUnit,
            lineNo: item.lineNo,
            hsnSacSnapshot: item.hsnSacSnapshot,
            quantity: item.quantity,
            unitPrice: item.unitPrice,
            discountType: item.discountType,
            discountPercent: item.discountPercent,
            discountAmount: item.discountAmount,
            gstType: item.gstType,
            taxRate: item.taxRate,
            taxAmount: item.taxAmount,
            lineTotal: item.lineTotal,
          })),
        )
        .returning();

      await writeAuditLog(tx, {
        organizationId,
        userId,
        action: 'quotation.created',
        entityType: 'quotation',
        entityId: created.id,
        metadata: { quotationNumber, grandTotal: calc.grandTotal },
      });

      return { quotation: created, items };
    });
  }

  async updateStatus(
    organizationId: string,
    userId: string,
    quotationId: string,
    status: 'sent' | 'accepted' | 'rejected' | 'expired',
  ) {
    return this.dbProvider.withTenant(organizationId, async (tx) => {
      const [existing] = await tx
        .select()
        .from(quotations)
        .where(
          and(
            eq(quotations.id, quotationId),
            eq(quotations.organizationId, organizationId),
            isNull(quotations.deletedAt),
          ),
        )
        .limit(1);
      if (!existing) throw new NotFoundError('Quotation not found');
      if (existing.status === 'converted') {
        throw new ConflictError('Converted quotation status cannot be changed');
      }

      const [updated] = await tx
        .update(quotations)
        .set({ status, updatedAt: new Date() })
        .where(and(eq(quotations.organizationId, organizationId), eq(quotations.id, quotationId)))
        .returning();

      await writeAuditLog(tx, {
        organizationId,
        userId,
        action: 'quotation.status_updated',
        entityType: 'quotation',
        entityId: quotationId,
        metadata: { status },
      });

      return updated;
    });
  }

  async duplicateQuotation(organizationId: string, userId: string, quotationId: string) {
    const existing = await this.getQuotationById(organizationId, quotationId);
    return this.createQuotation(organizationId, userId, {
      customerId: existing.quotation.customerId,
      customerName: existing.quotation.customerNameSnapshot,
      placeOfSupply: existing.quotation.placeOfSupply ?? undefined,
      notes: existing.quotation.notes ?? undefined,
      termsAndConditions: existing.quotation.termsAndConditions ?? undefined,
      discountAmount: headerDiscount(existing.quotation, existing.items),
      showSignature: existing.quotation.showSignature,
      signatureUrl: existing.quotation.signatureUrl,
      stampUrl: existing.quotation.stampUrl,
      items: existing.items.map((item) => ({
        productId: item.productId,
        variantId: item.variantId,
        hsnSac: item.hsnSacSnapshot,
        quantity: Number(item.quantity),
        loose: item.piecesPerUnit > 1,
        unitPrice: Number(item.unitPrice),
        discountType: item.discountType as 'percent' | 'amount',
        discountPercent: Number(item.discountPercent),
        discountAmount: Number(item.discountAmount),
        gstType: item.gstType,
        taxRate: Number(item.taxRate),
      })),
    });
  }

  async convertToInvoice(
    organizationId: string,
    userId: string,
    quotationId: string,
    options?: { finalizeImmediately?: boolean; warehouseId?: string; evenIfExpired?: boolean },
  ) {
    return this.dbProvider.withTenant(organizationId, async (tx) => {
      await tx.execute(sql`
        SELECT id FROM quotations
        WHERE id = ${quotationId} AND organization_id = ${organizationId}
        FOR UPDATE
      `);
      const [qtn] = await tx
        .select()
        .from(quotations)
        .where(
          and(
            eq(quotations.id, quotationId),
            eq(quotations.organizationId, organizationId),
            isNull(quotations.deletedAt),
          ),
        )
        .limit(1);

      if (!qtn) throw new NotFoundError('Quotation not found');
      if (qtn.status === 'converted' || qtn.convertedInvoiceId) {
        throw new ConflictError('Quotation has already been converted');
      }
      assertStillOpen(qtn, options?.evenIfExpired);

      const qItems = await tx
        .select()
        .from(quotationItems)
        .where(and(eq(quotationItems.organizationId, organizationId), eq(quotationItems.quotationId, quotationId)))
        .orderBy(asc(quotationItems.lineNo));

      const invResult = await this.salesService.createInvoiceInTx(tx, organizationId, userId, {
        customerId: qtn.customerId,
        walkInCustomerName: qtn.customerId ? undefined : qtn.customerNameSnapshot,
        warehouseId: options?.warehouseId,
        placeOfSupply: qtn.placeOfSupply ?? undefined,
        notes: qtn.notes ?? undefined,
        termsAndConditions: qtn.termsAndConditions ?? undefined,
        quotationId: qtn.id,
        discountAmount: headerDiscount(qtn, qItems),
        finalizeImmediately: Boolean(options?.finalizeImmediately),
        items: qItems.map((i) => ({
          productId: i.productId,
          variantId: i.variantId,
          hsnSac: i.hsnSacSnapshot,
          quantity: Number(i.quantity),
          loose: i.piecesPerUnit > 1,
          unitPrice: Number(i.unitPrice),
          discountType: i.discountType as 'percent' | 'amount',
          discountPercent: Number(i.discountPercent),
          discountAmount: Number(i.discountAmount),
          gstType: i.gstType,
          taxRate: Number(i.taxRate),
        })),
      });

      await tx
        .update(quotations)
        .set({
          status: 'converted',
          convertedInvoiceId: invResult.invoice.id,
          updatedAt: new Date(),
        })
        .where(and(eq(quotations.organizationId, organizationId), eq(quotations.id, qtn.id)));

      await writeAuditLog(tx, {
        organizationId,
        userId,
        action: 'quotation.converted_to_invoice',
        entityType: 'quotation',
        entityId: qtn.id,
        metadata: { invoiceId: invResult.invoice.id, invoiceNumber: invResult.invoice.invoiceNumber },
      });

      return invResult;
    });
  }

  async convertToSalesOrder(
    organizationId: string,
    userId: string,
    quotationId: string,
    options?: { evenIfExpired?: boolean },
  ) {
    return this.dbProvider.withTenant(organizationId, async (tx) => {
      await tx.execute(sql`
        SELECT id FROM quotations
        WHERE id = ${quotationId} AND organization_id = ${organizationId}
        FOR UPDATE
      `);
      const [qtn] = await tx
        .select()
        .from(quotations)
        .where(
          and(
            eq(quotations.id, quotationId),
            eq(quotations.organizationId, organizationId),
            isNull(quotations.deletedAt),
          ),
        )
        .limit(1);
      if (!qtn) throw new NotFoundError('Quotation not found');

      if (qtn.status === 'converted' || qtn.convertedInvoiceId) {
        throw new ConflictError('Quotation has already been converted');
      }
      assertStillOpen(qtn, options?.evenIfExpired);

      const [existingOrder] = await tx
        .select({ id: salesOrders.id })
        .from(salesOrders)
        .where(
          and(
            eq(salesOrders.organizationId, organizationId),
            eq(salesOrders.quotationId, quotationId),
            isNull(salesOrders.deletedAt),
            ne(salesOrders.status, 'cancelled'),
          ),
        )
        .limit(1);
      if (existingOrder) {
        throw new ConflictError('Quotation has already been converted to a sales order');
      }

      const [org] = await tx
        .select()
        .from(organizations)
        .where(eq(organizations.id, organizationId))
        .limit(1);

      const orderDate = todayIsoDate();
      const orderNumber = await nextSequentialNumber(tx, {
        organizationId,
        sequenceType: 'sales_order',
        financialYear: getFinancialYear(orderDate, org?.financialYearStartMonth ?? 4),
        prefix: 'SO',
      });

      const qItems = await tx
        .select()
        .from(quotationItems)
        .where(and(eq(quotationItems.organizationId, organizationId), eq(quotationItems.quotationId, quotationId)))
        .orderBy(asc(quotationItems.lineNo));

      const warehouseId = await this.inventoryService.getDefaultWarehouseId(tx, organizationId);

      const [order] = await tx
        .insert(salesOrders)
        .values({
          organizationId,
          customerId: qtn.customerId,
          quotationId: qtn.id,
          warehouseId,
          orderNumber,
          orderDate,
          customerNameSnapshot: qtn.customerNameSnapshot,
          placeOfSupply: qtn.placeOfSupply,
          status: 'confirmed',
          subtotal: round2(dec(qtn.subtotal)),
          discountAmount: round2(dec(qtn.discountAmount)),
          taxAmount: round2(dec(qtn.taxAmount)),
          grandTotal: round2(dec(qtn.grandTotal)),
          notes: qtn.notes,
          createdBy: userId,
        })
        .returning();

      await tx.insert(salesOrderItems).values(
        qItems.map((i) => ({
          organizationId,
          salesOrderId: order.id,
          productId: i.productId,
          variantId: i.variantId,
          productNameSnapshot: i.productNameSnapshot,
          skuSnapshot: i.skuSnapshot,
          unitNameSnapshot: i.unitNameSnapshot,
          piecesPerUnit: i.piecesPerUnit,
          lineNo: i.lineNo,
          gstType: i.gstType,
          quantity: round4(i.quantity),
          fulfilledQuantity: '0.0000',
          unitPrice: round4(i.unitPrice),
          discountPercent: round4(i.discountPercent),
          taxRate: round4(i.taxRate),
          lineTotal: round2(dec(i.lineTotal)),
        })),
      );

      await tx
        .update(quotations)
        .set({
          status: 'converted',
          updatedAt: new Date(),
        })
        .where(and(eq(quotations.organizationId, organizationId), eq(quotations.id, quotationId)));

      await writeAuditLog(tx, {
        organizationId,
        userId,
        action: 'quotation.converted_to_order',
        entityType: 'quotation',
        entityId: quotationId,
        metadata: { salesOrderId: order.id, orderNumber },
      });

      return order;
    });
  }
}
