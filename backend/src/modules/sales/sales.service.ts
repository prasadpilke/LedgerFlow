import { and, asc, desc, eq, ilike, inArray, isNull, or, sql } from 'drizzle-orm';
import {
  approvalRequests,
  customerPriceListItems,
  customerPriceLists,
  customers,
  ewayBills,
  invoiceSettings,
  organizations,
  organizationSettings,
  paymentAllocations,
  payments,
  products,
  productVariants,
  salesInvoiceItems,
  salesInvoices,
  salesReturns,
  stockBalances,
  stockMovements,
  units,
} from '../../database/schema.js';
import type { AppDb, DatabaseProvider } from '../../providers/interfaces.js';
import { writeAuditLog } from '../../utils/audit.js';
import { BadRequestError, ConflictError, NotFoundError } from '../../utils/errors.js';
import { assertNotBefore } from '../../utils/dateRules.js';
import { calculateGstLine, canChargeGst, gstStateCode, taxState } from '../../utils/gst.js';
import { resolveGst } from '../../utils/gstOptions.js';
import { findIdempotentResponse, saveIdempotentResponse } from '../../utils/idempotency.js';
import { dec, getFinancialYear, round2, round4, todayIsoDate } from '../../utils/money.js';
import { buildPaginatedResult } from '../../utils/pagination.js';
import { assertNotPeriodLocked } from '../../utils/periodLock.js';
import { nextSequentialNumber } from '../../utils/sequences.js';
import { lineStock, lineUnit, roundStock } from '../../utils/stockUnits.js';
import {
  documentSignatory,
  resolveSignature,
  type SignatureInput,
} from '../businessImages/businessImage.service.js';
import {
  accessibleProductFilter,
  assertProductQuantities,
  looseUnits,
} from '../products/productAccess.js';
import { InventoryService } from '../inventory/inventory.service.js';
import { userHasPermission } from '../organizations/effectivePermissions.js';
import { PaymentService, type PaymentMethod } from '../payments/payment.service.js';
import { advanceOf, lockBill, partyBalance, releaseBill } from '../payments/settlement.js';
import { recountOrder, reopenSources } from './sourceDocs.js';
import { buyerLogo } from './buyerLogo.js';
import { soldBatches } from './soldBatches.js';

export type SalesDocType =
  | 'tax_invoice'
  | 'pos_bill'
  | 'proforma'
  | 'dispatch_challan'
  | 'export_tax'
  | 'export_proforma'
  | 'sales_adjustment';

const DOC_DEFAULT_PREFIX: Record<SalesDocType, string> = {
  tax_invoice: 'INV',
  pos_bill: 'POS',
  proforma: 'PF',
  dispatch_challan: 'DC',
  export_tax: 'EXP',
  export_proforma: 'EPF',
  sales_adjustment: 'ADJ',
};

const DOC_SEQUENCE_TYPE: Record<SalesDocType, Parameters<typeof nextSequentialNumber>[1]['sequenceType']> = {
  tax_invoice: 'sales_invoice',
  pos_bill: 'pos_bill',
  proforma: 'proforma',
  dispatch_challan: 'dispatch_challan',
  export_tax: 'export_tax',
  export_proforma: 'export_proforma',
  sales_adjustment: 'sales_adjustment',
};

export interface SalesLineInput {
  productId: string;
  variantId?: string | null;
  batchId?: string | null;
  description?: string;
  hsnSac?: string | null;
  quantity: number;
  /** Sold by the piece: quantity and price are of the product's smaller unit. */
  loose?: boolean;
  unitPrice?: number;
  discountType?: 'percent' | 'amount';
  discountPercent?: number;
  discountAmount?: number;
  gstType?: string | null;
  taxRate?: number;
  isTaxExempt?: boolean;
}

export interface InitialPaymentInput {
  /** Omitted means the full invoice total, as computed by the server. */
  amount?: number;
  paymentMethod: PaymentMethod;
  bankAccountId?: string | null;
  referenceNumber?: string;
}

/** A finished paper that the customer has to pay for. */
const isReceivable = (docType: string) =>
  !['proforma', 'export_proforma', 'dispatch_challan'].includes(docType);

export interface CreateInvoiceInput extends SignatureInput {
  customerId?: string | null;
  walkInCustomerName?: string;
  warehouseId?: string;
  invoiceDate?: string;
  dueDate?: string;
  placeOfSupply?: string;
  customerPoNumber?: string;
  paymentTerms?: string;
  discountAmount?: number;
  shippingCharges?: number;
  packagingCharges?: number;
  additionalCharges?: number;
  roundOff?: number;
  notes?: string;
  termsAndConditions?: string;
  internalRemarks?: string;
  quotationId?: string | null;
  salesOrderId?: string | null;
  docType?: SalesDocType;
  currencyCode?: string;
  exchangeRate?: number;
  lutBondNumber?: string;
  portCode?: string;
  shippingBillNumber?: string;
  shippingBillDate?: string;
  parentInvoiceId?: string | null;
  bankAccountId?: string | null;
  items: SalesLineInput[];
  finalizeImmediately?: boolean;
  overrideCreditLimit?: boolean;
  gstApplicableOverride?: boolean;
  initialPayment?: InitialPaymentInput;
  idempotencyKey?: string;
}

/** Counter bills are always settled in full, so the server total decides what is recorded. */
function resolvePaymentAmount(
  docType: string,
  payment: InitialPaymentInput | undefined,
  grandTotal: string,
): number {
  if (!payment) return 0;
  return docType === 'pos_bill' ? Number(grandTotal) : (payment.amount ?? Number(grandTotal));
}

/** A bill with GST keeps the GSTIN it was made with, also after the business changed its own. */
export function sellerOnBill(
  organization: typeof organizations.$inferSelect,
  invoice: Pick<typeof salesInvoices.$inferSelect, 'gstApplicable' | 'sellerGstinSnapshot'>,
): typeof organizations.$inferSelect {
  return invoice.gstApplicable && invoice.sellerGstinSnapshot
    ? { ...organization, gstin: invoice.sellerGstinSnapshot }
    : organization;
}

export class SalesService {
  private readonly inventoryService: InventoryService;
  private readonly paymentService: PaymentService;

  constructor(private readonly dbProvider: DatabaseProvider) {
    this.inventoryService = new InventoryService(dbProvider);
    this.paymentService = new PaymentService(dbProvider);
  }

  async listInvoices(
    organizationId: string,
    query: {
      page: number;
      limit: number;
      search?: string;
      status?: string;
      docTypes: readonly SalesDocType[];
      customerId?: string;
      fromDate?: string;
      toDate?: string;
    },
  ) {
    return this.dbProvider.withTenant(organizationId, async (tx) => {
      const conditions = [
        eq(salesInvoices.organizationId, organizationId),
        isNull(salesInvoices.deletedAt),
        inArray(salesInvoices.docType, [...query.docTypes]),
      ];
      if (query.status && query.status !== 'all') {
        conditions.push(
          query.status === 'unpaid' || query.status === 'late'
            ? and(
                inArray(salesInvoices.status, ['finalized', 'partially_paid']),
                sql`${salesInvoices.balanceDue} > 0`,
                query.status === 'late' ? sql`${salesInvoices.dueDate} < ${todayIsoDate()}` : undefined,
              )!
            : eq(salesInvoices.status, query.status),
        );
      }
      if (query.customerId) {
        conditions.push(eq(salesInvoices.customerId, query.customerId));
      }
      if (query.fromDate) conditions.push(sql`${salesInvoices.invoiceDate} >= ${query.fromDate}`);
      if (query.toDate) conditions.push(sql`${salesInvoices.invoiceDate} <= ${query.toDate}`);
      if (query.search) {
        const pattern = `%${query.search}%`;
        conditions.push(
          or(
            ilike(salesInvoices.invoiceNumber, pattern),
            ilike(salesInvoices.customerNameSnapshot, pattern),
            ilike(salesInvoices.customerPhoneSnapshot, pattern),
            ilike(salesInvoices.customerPoNumber, pattern),
          )!,
        );
      }

      const whereClause = and(...conditions);

      const [{ count }] = await tx
        .select({ count: sql<number>`count(*)::int` })
        .from(salesInvoices)
        .where(whereClause);

      const rows = await tx
        .select()
        .from(salesInvoices)
        .where(whereClause)
        .orderBy(desc(salesInvoices.invoiceDate), desc(salesInvoices.createdAt))
        .limit(query.limit)
        .offset((query.page - 1) * query.limit);

      return buildPaginatedResult(rows, count, query.page, query.limit);
    });
  }

  /** Document type of a sales document, used to pick the permission that guards it. */
  async getDocType(organizationId: string, invoiceId: string): Promise<string> {
    return this.dbProvider.withTenant(organizationId, async (tx) => {
      const [row] = await tx
        .select({ docType: salesInvoices.docType })
        .from(salesInvoices)
        .where(and(eq(salesInvoices.id, invoiceId), eq(salesInvoices.organizationId, organizationId)))
        .limit(1);
      if (!row) throw new NotFoundError('Sales invoice not found');
      return row.docType;
    });
  }

  async getInvoiceById(organizationId: string, invoiceId: string) {
    return this.dbProvider.withTenant(organizationId, async (tx) => {
      const [invoice] = await tx
        .select()
        .from(salesInvoices)
        .where(
          and(
            eq(salesInvoices.id, invoiceId),
            eq(salesInvoices.organizationId, organizationId),
            isNull(salesInvoices.deletedAt),
          ),
        )
        .limit(1);

      if (!invoice) throw new NotFoundError('Sales invoice not found');

      const items = await tx
        .select()
        .from(salesInvoiceItems)
        .where(
          and(
            eq(salesInvoiceItems.invoiceId, invoiceId),
            eq(salesInvoiceItems.organizationId, organizationId),
          ),
        )
        .orderBy(asc(salesInvoiceItems.lineNo));
      const batches = await soldBatches(tx, organizationId, invoice);

      const allocations = await tx
        .select({
          id: paymentAllocations.id,
          paymentId: payments.id,
          paymentNumber: payments.paymentNumber,
          paymentDate: payments.paymentDate,
          paymentMethod: payments.paymentMethod,
          referenceNumber: payments.referenceNumber,
          allocatedAmount: paymentAllocations.allocatedAmount,
        })
        .from(paymentAllocations)
        .innerJoin(payments, eq(payments.id, paymentAllocations.paymentId))
        .where(
          and(
            eq(paymentAllocations.salesInvoiceId, invoiceId),
            eq(paymentAllocations.organizationId, organizationId),
            isNull(payments.deletedAt),
          ),
        )
        .orderBy(asc(payments.paymentDate), asc(payments.createdAt));
      const otherSettlements = await tx.execute(sql`
        SELECT 'note' AS kind, cn.id, cn.credit_note_number AS number, na.created_at::date::text AS day, na.amount::text AS amount
        FROM note_applications na INNER JOIN credit_notes cn ON cn.id = na.credit_note_id
        WHERE na.organization_id = ${organizationId} AND na.sales_invoice_id = ${invoiceId}
        UNION ALL
        SELECT 'tds', t.id, t.entry_number, t.entry_date::text, t.tds_amount::text
        FROM tds_entries t
        WHERE t.organization_id = ${organizationId} AND t.sales_invoice_id = ${invoiceId} AND t.deleted_at IS NULL
        ORDER BY day
      `);
      const returned = await tx.execute(sql`
        SELECT ri.invoice_item_id AS "invoiceItemId", SUM(ri.quantity)::text AS quantity
        FROM sales_return_items ri INNER JOIN sales_returns r ON r.id = ri.sales_return_id
        WHERE r.organization_id = ${organizationId} AND r.sales_invoice_id = ${invoiceId} AND r.status = 'completed'
        GROUP BY ri.invoice_item_id
      `);
      const returnedQuantity = new Map(
        (returned.rows as Array<{ invoiceItemId: string; quantity: string }>).map((r) => [
          r.invoiceItemId,
          r.quantity,
        ]),
      );
      const source = await tx.execute(sql`
        SELECT 'quotation' AS kind, q.id, q.quotation_number AS number FROM quotations q WHERE q.id = ${invoice.quotationId}
        UNION ALL
        SELECT 'order', o.id, o.order_number FROM sales_orders o WHERE o.id = ${invoice.salesOrderId}
        UNION ALL
        SELECT 'document', d.id, d.invoice_number FROM sales_invoices d WHERE d.id = ${invoice.parentInvoiceId}
      `);
      const advance =
        invoice.customerId && Number(invoice.balanceDue) > 0 && Number(invoice.exchangeRate) === 1
          ? round2(await advanceOf(tx, organizationId, 'customer', invoice.customerId))
          : '0.00';

      const [organization] = await tx
        .select()
        .from(organizations)
        .where(eq(organizations.id, organizationId))
        .limit(1);

      const [invSettings] = await tx
        .select()
        .from(invoiceSettings)
        .where(eq(invoiceSettings.organizationId, organizationId))
        .limit(1);

      return {
        invoice: { ...invoice, customerLogoUrl: await buyerLogo(tx, invoice) },
        items: items.map((item) => ({
          ...item,
          batches: batches.get(`${item.productId}:${item.variantId ?? ''}`) ?? [],
          returnedQuantity: returnedQuantity.get(item.id) ?? '0',
        })),
        payments: allocations,
        otherSettlements: otherSettlements.rows,
        madeFrom: source.rows,
        advance,
        organization: sellerOnBill(organization, invoice),
        invoiceSettings: invSettings,
        signatory: documentSignatory(invoice, invSettings),
      };
    });
  }

  async computeInvoiceTotals(
    tx: AppDb,
    organizationId: string,
    items: SalesLineInput[],
    options: {
      warehouseId: string;
      gstApplicable: boolean;
      isInterState: boolean;
      extraDiscountAmount: number;
      shippingCharges?: number;
      packagingCharges?: number;
      additionalCharges?: number;
      roundOff?: number;
      priceListId?: string | null;
      customerDefaultDiscountPercent?: number;
      /** For goods that were already on the paper before they were archived. */
      allowArchived?: boolean;
    },
  ) {
    if (!items || items.length === 0) {
      throw new BadRequestError('At least one product line item is required');
    }

    const productIds = Array.from(new Set(items.map((i) => i.productId)));
    const prodRows = await tx
      .select({
        id: products.id,
        name: products.name,
        sku: products.sku,
        hsnSac: products.hsnSac,
        description: products.description,
        purchasePrice: products.purchasePrice,
        sellingPrice: products.sellingPrice,
        taxRate: products.taxRate,
        gstType: products.gstType,
        isTaxExempt: products.isTaxExempt,
        status: products.status,
        unit: units.shortName,
        looseUnit: looseUnits.shortName,
        piecesPerUnit: products.piecesPerUnit,
        loosePrice: products.loosePrice,
      })
      .from(products)
      .innerJoin(units, eq(units.id, products.unitId))
      .leftJoin(looseUnits, eq(looseUnits.id, products.looseUnitId))
      .where(and(inArray(products.id, productIds), accessibleProductFilter(organizationId)));

    const prodMap = new Map(prodRows.map((p) => [p.id, p]));

    const variantIds = Array.from(
      new Set(items.map((i) => i.variantId).filter((v): v is string => Boolean(v))),
    );
    const variantRows =
      variantIds.length > 0
        ? await tx
            .select()
            .from(productVariants)
            .where(inArray(productVariants.id, variantIds))
        : [];
    const variantMap = new Map(variantRows.map((v) => [v.id, v]));

    // Load warehouse stock avg_cost snapshots
    const balRows = await tx
      .select({
        productId: stockBalances.productId,
        variantId: stockBalances.variantId,
        avgCost: stockBalances.avgCost,
      })
      .from(stockBalances)
      .where(
        and(
          eq(stockBalances.warehouseId, options.warehouseId),
          inArray(stockBalances.productId, productIds),
        ),
      );
    const balMap = new Map(balRows.map((b) => [`${b.productId}:${b.variantId ?? 'base'}`, b.avgCost]));

    // Load customer price list overrides if assigned
    const priceListItems = options.priceListId
      ? await tx
          .select()
          .from(customerPriceListItems)
          .where(
            and(
              eq(customerPriceListItems.organizationId, organizationId),
              eq(customerPriceListItems.priceListId, options.priceListId),
              inArray(customerPriceListItems.productId, productIds),
            ),
          )
      : [];
    const priceListMap = new Map(
      priceListItems.map((p) => [`${p.productId}:${p.variantId ?? 'base'}`, p.customPrice]),
    );

    let subtotal = dec(0);
    let lineDiscountSum = dec(0);
    let taxableSum = dec(0);
    let cgstSum = dec(0);
    let sgstSum = dec(0);
    let igstSum = dec(0);
    let taxSum = dec(0);
    let lineTotalsSum = dec(0);
    let costTotal = dec(0);

    const computedItems = items.map((line, index) => {
      const prod = prodMap.get(line.productId);
      if (!prod) {
        throw new BadRequestError('One or more selected products do not belong to this organization');
      }
      if (prod.status !== 'active' && !options.allowArchived) {
        throw new ConflictError(`${prod.name} is archived. Bring it back first, or take it off the bill`);
      }

      const variant = line.variantId ? variantMap.get(line.variantId) : undefined;
      if (line.variantId && (!variant || variant.productId !== prod.id)) {
        throw new BadRequestError(`Invalid variant selected for product ${prod.name}`);
      }

      const key = `${prod.id}:${variant?.id ?? 'base'}`;
      const { unit, piecesPerUnit } = lineUnit(prod, line.loose);
      const priceOverride =
        priceListMap.get(key) ?? (variant ? priceListMap.get(`${prod.id}:base`) : undefined);

      // A special price is for the full unit. Loose pieces have their own price, or their share.
      const defaultSellPrice = line.loose
        ? ((variant?.sellingPrice ? null : prod.loosePrice) ??
          dec(variant?.sellingPrice ?? prod.sellingPrice).div(piecesPerUnit))
        : (priceOverride ?? variant?.sellingPrice ?? prod.sellingPrice ?? '0');
      const avgBalCost = balMap.get(key);
      const effectiveCost = dec(
        avgBalCost && Number(avgBalCost) > 0
          ? avgBalCost
          : (variant?.purchasePrice ?? prod.purchasePrice),
      ).div(piecesPerUnit);

      const qty = dec(line.quantity);
      const unitPrice = dec(round4(line.unitPrice ?? defaultSellPrice));
      const { gstType, taxRate, isTaxExempt } = resolveGst({
        gstType: line.gstType ?? (line.isTaxExempt === undefined ? prod.gstType : null),
        taxRate: line.taxRate ?? prod.taxRate,
        isTaxExempt: line.isTaxExempt ?? prod.isTaxExempt,
      });

      if (qty.lte(0)) throw new BadRequestError('Quantity must be greater than zero');
      if (unitPrice.lt(0)) throw new BadRequestError('Unit price cannot be negative');

      const gross = qty.mul(unitPrice);
      const discountType = line.discountType ?? 'percent';
      const discountAmount = discountType === 'amount' ? dec(line.discountAmount) : undefined;
      if (discountAmount && (discountAmount.lt(0) || discountAmount.gt(gross))) {
        throw new BadRequestError(`Discount on ${prod.name} cannot be more than the item amount`);
      }
      const discPct = discountAmount
        ? gross.isZero()
          ? dec(0)
          : discountAmount.div(gross).mul(100)
        : dec(line.discountPercent ?? options.customerDefaultDiscountPercent ?? 0);
      if (discPct.lt(0) || discPct.gt(100)) {
        throw new BadRequestError('Discount percentage must be between 0 and 100');
      }

      const gstLine = calculateGstLine({
        quantity: qty.toString(),
        unitPrice: unitPrice.toString(),
        discountPercent: discPct.toString(),
        discountAmount: discountAmount?.toString(),
        taxRate: taxRate.toString(),
        isTaxExempt,
        gstApplicable: options.gstApplicable,
        isInterState: options.isInterState,
      });

      const lineCost = effectiveCost.mul(qty);

      subtotal = subtotal.plus(dec(gstLine.grossAmount));
      lineDiscountSum = lineDiscountSum.plus(dec(gstLine.discountAmount));
      taxableSum = taxableSum.plus(dec(gstLine.taxableAmount));
      cgstSum = cgstSum.plus(dec(gstLine.cgstAmount));
      sgstSum = sgstSum.plus(dec(gstLine.sgstAmount));
      igstSum = igstSum.plus(dec(gstLine.igstAmount));
      taxSum = taxSum.plus(dec(gstLine.taxAmount));
      lineTotalsSum = lineTotalsSum.plus(dec(gstLine.lineTotal));
      costTotal = costTotal.plus(lineCost);

      return {
        productId: prod.id,
        variantId: variant?.id ?? null,
        lineNo: index + 1,
        batchId: line.batchId ?? null,
        productNameSnapshot: variant ? `${prod.name} (${variant.name})` : prod.name,
        skuSnapshot: variant?.sku ?? prod.sku,
        unitNameSnapshot: unit,
        piecesPerUnit,
        hsnSacSnapshot: line.hsnSac ?? prod.hsnSac ?? null,
        descriptionSnapshot: line.description ?? prod.description ?? null,
        quantity: round4(qty),
        unitPrice: round4(unitPrice),
        costPriceSnapshot: roundStock(effectiveCost),
        discountType,
        discountPercent: round4(discPct),
        discountAmount: gstLine.discountAmount,
        gstType,
        taxRate: round4(taxRate),
        isTaxExempt,
        taxableAmount: gstLine.taxableAmount,
        cgstRate: gstLine.cgstRate,
        cgstAmount: gstLine.cgstAmount,
        sgstRate: gstLine.sgstRate,
        sgstAmount: gstLine.sgstAmount,
        igstRate: gstLine.igstRate,
        igstAmount: gstLine.igstAmount,
        taxAmount: gstLine.taxAmount,
        lineTotal: gstLine.lineTotal,
      };
    });

    const extraDisc = dec(options.extraDiscountAmount);
    const shipping = dec(options.shippingCharges ?? 0);
    const packaging = dec(options.packagingCharges ?? 0);
    const additional = dec(options.additionalCharges ?? 0);
    const roundOff = dec(options.roundOff ?? 0);
    const totalDiscount = lineDiscountSum.plus(extraDisc);
    const grandTotal = lineTotalsSum
      .minus(extraDisc)
      .plus(shipping)
      .plus(packaging)
      .plus(additional)
      .plus(roundOff);

    if (grandTotal.lt(0)) {
      throw new BadRequestError('Discount cannot exceed invoice total');
    }

    return {
      computedItems,
      subtotal: round2(subtotal),
      discountAmount: round2(totalDiscount),
      taxableAmount: round2(taxableSum),
      cgstAmount: round2(cgstSum),
      sgstAmount: round2(sgstSum),
      igstAmount: round2(igstSum),
      taxAmount: round2(taxSum),
      shippingCharges: round2(shipping),
      packagingCharges: round2(packaging),
      additionalCharges: round2(additional),
      roundOff: round2(roundOff),
      grandTotal: round2(grandTotal),
      costTotal: round2(costTotal),
    };
  }

  /**
   * Validates the input and computes everything stored on an invoice except its number and
   * status. Shared by new invoices and draft edits so both follow the same rules.
   */
  private async prepareInvoice(
    tx: AppDb,
    organizationId: string,
    input: CreateInvoiceInput,
    existing?: typeof salesInvoices.$inferSelect,
  ) {
    const [org] = await tx
      .select()
      .from(organizations)
      .where(eq(organizations.id, organizationId))
      .limit(1);
    if (!org) throw new NotFoundError('Organization not found');

    const [orgSettings] = await tx
      .select()
      .from(organizationSettings)
      .where(eq(organizationSettings.organizationId, organizationId))
      .limit(1);

    const [invSettings] = await tx
      .select()
      .from(invoiceSettings)
      .where(eq(invoiceSettings.organizationId, organizationId))
      .limit(1);

    // A draft that is corrected, and the bill for a challan whose goods have left, go on as they are.
    const goesOn = Boolean(existing || input.parentInvoiceId);
    let customerRow: typeof customers.$inferSelect | null = null;
    if (input.customerId) {
      const [found] = await tx
        .select()
        .from(customers)
        .where(
          and(eq(customers.id, input.customerId), eq(customers.organizationId, organizationId)),
        )
        .limit(1);
      if (!found) throw new NotFoundError('Customer not found');
      if (found.status !== 'active' && !goesOn) {
        throw new ConflictError(`${found.name} is archived. Bring this customer back first`);
      }
      customerRow = found;
    }

    const invoiceDate = input.invoiceDate || existing?.invoiceDate || todayIsoDate();
    await assertNotPeriodLocked(tx, organizationId, invoiceDate);
    if (invoiceDate > todayIsoDate()) throw new BadRequestError('The date of a bill cannot be in the future');
    assertNotBefore('dueDate', 'Due date', input.dueDate, invoiceDate, 'invoice date');

    const docType = (existing?.docType as SalesDocType) ?? input.docType ?? 'tax_invoice';
    const financialYear = getFinancialYear(invoiceDate, org.financialYearStartMonth);

    const placeOfSupply =
      taxState({ state: input.placeOfSupply }) ?? (customerRow && taxState(customerRow)) ?? org.state ?? '';
    const isExportDoc = docType === 'export_tax' || docType === 'export_proforma';
    const gstApplicable =
      canChargeGst(org) &&
      (!isExportDoc || Boolean(input.gstApplicableOverride ?? existing?.gstApplicable));
    const isInterState = Boolean(
      gstApplicable &&
        org.state &&
        placeOfSupply &&
        gstStateCode({ state: org.state }) !== gstStateCode({ state: placeOfSupply }),
    );

    const warehouseId =
      input.warehouseId ||
      existing?.warehouseId ||
      (await this.inventoryService.getDefaultWarehouseId(tx, organizationId));
    await this.inventoryService.assertWarehouseAccess(tx, organizationId, warehouseId, 'sell');

    let activePriceListId: string | null = null;
    if (customerRow) {
      const [pl] = await tx
        .select({ id: customerPriceLists.id })
        .from(customerPriceLists)
        .where(
          and(
            eq(customerPriceLists.organizationId, organizationId),
            eq(customerPriceLists.customerId, customerRow.id),
            eq(customerPriceLists.isActive, true),
          ),
        )
        .limit(1);
      activePriceListId = pl?.id ?? null;
    }

    const calc = await this.computeInvoiceTotals(tx, organizationId, input.items, {
      warehouseId,
      gstApplicable,
      isInterState,
      extraDiscountAmount: input.discountAmount ?? 0,
      shippingCharges: input.shippingCharges,
      packagingCharges: input.packagingCharges,
      additionalCharges: input.additionalCharges,
      roundOff: input.roundOff,
      priceListId: activePriceListId,
      customerDefaultDiscountPercent: 0,
      allowArchived: goesOn,
    });

    const isNonReceivableDoc = !isReceivable(docType);
    // An adjustment changes what the customer owes. No goods leave, so nothing was spent on them.
    const costTotal = docType === 'sales_adjustment' ? '0.00' : calc.costTotal;
    const signature = await resolveSignature(
      tx,
      organizationId,
      input,
      invSettings?.showSignature ?? true,
    );

    return {
      org,
      invSettings,
      calc,
      docType,
      discountApprovalThreshold: Number(orgSettings?.discountApprovalThreshold || 0),
      values: {
        customerId: customerRow?.id ?? null,
        warehouseId,
        eInvoiceStatus: gstApplicable && !isNonReceivableDoc ? 'pending' : 'not_applicable',
        financialYear,
        invoiceDate,
        dueDate: input.dueDate || null,
        customerPoNumber: input.customerPoNumber || null,
        paymentTerms: input.paymentTerms || invSettings?.defaultPaymentTerms || null,
        customerNameSnapshot:
          customerRow?.name || input.walkInCustomerName?.trim() || 'Walk-in customer',
        customerPhoneSnapshot: customerRow?.phone ?? null,
        customerEmailSnapshot: customerRow?.email ?? null,
        customerLogoUrl: customerRow?.logoUrl ?? null,
        customerGstinSnapshot: customerRow?.gstin ?? null,
        customerStateSnapshot: customerRow?.state ?? null,
        billingAddressSnapshot: customerRow?.billingAddress ?? null,
        shippingAddressSnapshot: customerRow?.shippingAddress ?? null,
        placeOfSupply: placeOfSupply || null,
        isInterState,
        gstApplicable,
        taxInclusive: false,
        ...signature,
        subtotal: calc.subtotal,
        discountAmount: calc.discountAmount,
        taxableAmount: calc.taxableAmount,
        cgstAmount: calc.cgstAmount,
        sgstAmount: calc.sgstAmount,
        igstAmount: calc.igstAmount,
        taxAmount: calc.taxAmount,
        shippingCharges: calc.shippingCharges,
        packagingCharges: calc.packagingCharges,
        additionalCharges: calc.additionalCharges,
        grandTotal: calc.grandTotal,
        balanceDue: isNonReceivableDoc ? '0.00' : calc.grandTotal,
        roundOff: calc.roundOff,
        costTotal,
        sellerGstinSnapshot: gstApplicable ? org.gstin : null,
        termsAndConditions: input.termsAndConditions || null,
        internalRemarks: input.internalRemarks || null,
      },
    };
  }

  private async nextInvoiceNumber(
    tx: AppDb,
    organizationId: string,
    prepared: Awaited<ReturnType<SalesService['prepareInvoice']>>,
  ): Promise<string> {
    const { docType, invSettings, values } = prepared;
    const seriesCfg =
      (invSettings?.seriesConfig as Record<string, { prefix?: string; fyReset?: boolean }>) || {};
    const docSeries = seriesCfg[docType];
    // Two kinds of paper may share the same letters, so skip a number that is already taken.
    for (;;) {
      const number = await nextSequentialNumber(tx, {
        organizationId,
        sequenceType: DOC_SEQUENCE_TYPE[docType],
        financialYear: values.financialYear,
        prefix:
          docSeries?.prefix?.trim() ||
          (docType === 'tax_invoice' ? invSettings?.invoicePrefix : undefined) ||
          DOC_DEFAULT_PREFIX[docType],
        fyReset: docSeries?.fyReset ?? true,
      });
      const [taken] = await tx
        .select({ id: salesInvoices.id })
        .from(salesInvoices)
        .where(
          and(
            eq(salesInvoices.organizationId, organizationId),
            eq(salesInvoices.invoiceNumber, number),
          ),
        )
        .limit(1);
      if (!taken) return number;
    }
  }

  /** Stores the lines and asks for approval when the discount is above the configured limit. */
  private async insertInvoiceLines(
    tx: AppDb,
    organizationId: string,
    userId: string,
    invoice: typeof salesInvoices.$inferSelect,
    prepared: Awaited<ReturnType<SalesService['prepareInvoice']>>,
  ) {
    const { calc, discountApprovalThreshold: thresholdPct } = prepared;
    const items = await tx
      .insert(salesInvoiceItems)
      .values(
        calc.computedItems.map((item) => ({ organizationId, invoiceId: invoice.id, ...item })),
      )
      .returning();

    if (thresholdPct > 0 && Number(calc.subtotal) > 0) {
      const effectiveDiscPct = (Number(calc.discountAmount) / Number(calc.subtotal)) * 100;
      if (
        effectiveDiscPct > thresholdPct &&
        !(await userHasPermission(tx, organizationId, userId, 'approvals:edit'))
      ) {
        await tx.insert(approvalRequests).values({
          organizationId,
          entityType: 'sales_invoice',
          entityId: invoice.id,
          referenceNumber: invoice.invoiceNumber,
          requestedAction: 'large_discount',
          requestedBy: userId,
          status: 'pending',
          reason: `Invoice discount ${effectiveDiscPct.toFixed(1)}% exceeds threshold ${thresholdPct}%`,
          metadata: {
            invoiceId: invoice.id,
            invoiceNumber: invoice.invoiceNumber,
            discountAmount: calc.discountAmount,
          },
        });
      }
    }
    return items;
  }

  /**
   * A discount above the limit of the business needs a yes from somebody who may approve. Once it
   * was approved the bill can be finished, unless the discount was raised after that.
   */
  private async waitsForApproval(
    tx: AppDb,
    organizationId: string,
    userId: string,
    invoice: { id: string; subtotal: string; discountAmount: string },
  ): Promise<number | null> {
    const [settings] = await tx
      .select({ limit: organizationSettings.discountApprovalThreshold })
      .from(organizationSettings)
      .where(eq(organizationSettings.organizationId, organizationId))
      .limit(1);
    const limit = Number(settings?.limit || 0);
    if (limit <= 0 || Number(invoice.subtotal) <= 0) return null;
    if ((Number(invoice.discountAmount) / Number(invoice.subtotal)) * 100 <= limit) return null;
    if (await userHasPermission(tx, organizationId, userId, 'approvals:edit')) return null;

    const approved = await tx
      .select({ metadata: approvalRequests.metadata })
      .from(approvalRequests)
      .where(
        and(
          eq(approvalRequests.organizationId, organizationId),
          eq(approvalRequests.entityId, invoice.id),
          eq(approvalRequests.requestedAction, 'large_discount'),
          eq(approvalRequests.status, 'approved'),
        ),
      );
    return approved.some(
      (r) =>
        Number((r.metadata as { discountAmount?: string } | null)?.discountAmount ?? 0) >=
        Number(invoice.discountAmount),
    )
      ? null
      : limit;
  }

  async createInvoiceInTx(
    tx: AppDb,
    organizationId: string,
    userId: string,
    input: CreateInvoiceInput,
  ) {
    if (input.idempotencyKey) {
      const cached = await findIdempotentResponse(
        tx,
        organizationId,
        'sales:create',
        input.idempotencyKey,
      );
      if (cached) {
        return cached.body as { invoice: typeof salesInvoices.$inferSelect; items: unknown[] };
      }
    }

    const prepared = await this.prepareInvoice(tx, organizationId, input);
    const { org, invSettings, docType, values } = prepared;
    const invoiceNumber = await this.nextInvoiceNumber(tx, organizationId, prepared);

    const [created] = await tx
      .insert(salesInvoices)
      .values({
        ...values,
        organizationId,
        quotationId: input.quotationId ?? null,
        salesOrderId: input.salesOrderId ?? null,
        docType,
        currencyCode: input.currencyCode || org.currency || 'INR',
        exchangeRate: String(input.exchangeRate ?? 1),
        lutBondNumber: input.lutBondNumber || null,
        portCode: input.portCode || null,
        shippingBillNumber: input.shippingBillNumber || null,
        shippingBillDate: input.shippingBillDate || null,
        parentInvoiceId: input.parentInvoiceId ?? null,
        bankAccountId: input.bankAccountId ?? null,
        invoiceNumber,
        status: 'draft',
        paidAmount: '0.00',
        notes: input.notes || invSettings?.defaultNotes || null,
        createdBy: userId,
      })
      .returning();

    const items = await this.insertInvoiceLines(tx, organizationId, userId, created, prepared);

    await writeAuditLog(tx, {
      organizationId,
      userId,
      action: 'invoice.created_draft',
      entityType: 'sales_invoice',
      entityId: created.id,
      metadata: { invoiceNumber, grandTotal: values.grandTotal },
    });

    const waiting =
      input.finalizeImmediately &&
      (await this.waitsForApproval(tx, organizationId, userId, created)) !== null;
    const result: {
      invoice: typeof salesInvoices.$inferSelect;
      items: unknown[];
      waitingForApproval?: boolean;
    } =
      input.finalizeImmediately && !waiting
        ? await this.finalizeInvoiceInTx(tx, organizationId, userId, created.id, input.initialPayment, {
            overrideCreditLimit: input.overrideCreditLimit,
          })
        : { invoice: created, items, ...(waiting ? { waitingForApproval: true } : {}) };

    if (input.idempotencyKey) {
      await saveIdempotentResponse(
        tx,
        organizationId,
        'sales:create',
        input.idempotencyKey,
        201,
        result,
      );
    }

    return result;
  }

  /**
   * Replaces the contents of a draft. The document keeps its id, number and links (quotation,
   * order, export details); only a move to another financial year needs a new number.
   */
  async updateDraftInvoice(
    organizationId: string,
    userId: string,
    invoiceId: string,
    input: CreateInvoiceInput,
  ) {
    return this.dbProvider.withTenant(organizationId, async (tx) => {
      const [existing] = await tx
        .select()
        .from(salesInvoices)
        .where(
          and(
            eq(salesInvoices.id, invoiceId),
            eq(salesInvoices.organizationId, organizationId),
            isNull(salesInvoices.deletedAt),
          ),
        )
        .limit(1)
        .for('update');
      if (!existing) throw new NotFoundError('Sales invoice not found');
      if (existing.status !== 'draft') {
        throw new ConflictError(`Only draft invoices can be edited. This one is ${existing.status}`);
      }
      await assertNotPeriodLocked(tx, organizationId, existing.invoiceDate);
      await assertProductQuantities(tx, organizationId, input.items);

      const prepared = await this.prepareInvoice(tx, organizationId, input, existing);
      const invoiceNumber =
        prepared.values.financialYear === existing.financialYear
          ? existing.invoiceNumber
          : await this.nextInvoiceNumber(tx, organizationId, prepared);

      const [updated] = await tx
        .update(salesInvoices)
        .set({
          ...prepared.values,
          invoiceNumber,
          notes: input.notes || null,
          updatedAt: new Date(),
        })
        .where(eq(salesInvoices.id, existing.id))
        .returning();

      await tx
        .delete(salesInvoiceItems)
        .where(
          and(
            eq(salesInvoiceItems.invoiceId, existing.id),
            eq(salesInvoiceItems.organizationId, organizationId),
          ),
        );
      await tx
        .delete(approvalRequests)
        .where(
          and(
            eq(approvalRequests.organizationId, organizationId),
            eq(approvalRequests.entityId, existing.id),
            eq(approvalRequests.requestedAction, 'large_discount'),
            eq(approvalRequests.status, 'pending'),
          ),
        );
      const items = await this.insertInvoiceLines(tx, organizationId, userId, updated, prepared);

      await writeAuditLog(tx, {
        organizationId,
        userId,
        action: 'invoice.draft_updated',
        entityType: 'sales_invoice',
        entityId: updated.id,
        metadata: { invoiceNumber, grandTotal: updated.grandTotal },
      });

      if (updated.salesOrderId) await recountOrder(tx, organizationId, updated.salesOrderId);

      if (!input.finalizeImmediately) return { invoice: updated, items };
      if ((await this.waitsForApproval(tx, organizationId, userId, updated)) !== null) {
        return { invoice: updated, items, waitingForApproval: true };
      }
      return this.finalizeInvoiceInTx(tx, organizationId, userId, updated.id, input.initialPayment, {
        overrideCreditLimit: input.overrideCreditLimit,
      });
    });
  }

  /** Saves the 12-digit number issued by the e-way bill portal. */
  async setEwayBillNumber(
    organizationId: string,
    userId: string,
    invoiceId: string,
    ewayBillNumber: string | null,
  ) {
    return this.dbProvider.withTenant(organizationId, async (tx) => {
      const [updated] = await tx
        .update(salesInvoices)
        .set({ ewayBillNumber, updatedAt: new Date() })
        .where(
          and(
            eq(salesInvoices.id, invoiceId),
            eq(salesInvoices.organizationId, organizationId),
            isNull(salesInvoices.deletedAt),
          ),
        )
        .returning();
      if (!updated) throw new NotFoundError('Sales invoice not found');

      await tx
        .update(ewayBills)
        .set({
          ewayBillNumber,
          // One day for every 200 km, from the day the number was given.
          validUntil: ewayBillNumber
            ? sql`${todayIsoDate()}::date + GREATEST(1, CEIL(COALESCE(${ewayBills.distanceKm}, 0) / 200.0))::int`
            : null,
          updatedAt: new Date(),
        })
        .where(
          and(eq(ewayBills.salesInvoiceId, invoiceId), eq(ewayBills.organizationId, organizationId)),
        );
      await writeAuditLog(tx, {
        organizationId,
        userId,
        action: 'invoice.eway_bill_number_saved',
        entityType: 'sales_invoice',
        entityId: invoiceId,
        metadata: { ewayBillNumber },
      });
      return updated;
    });
  }

  async createInvoice(organizationId: string, userId: string, input: CreateInvoiceInput) {
    return this.dbProvider.withTenant(organizationId, async (tx) => {
      await assertProductQuantities(tx, organizationId, input.items);
      return this.createInvoiceInTx(tx, organizationId, userId, input);
    });
  }

  private async finalizeInvoiceInTx(
    tx: AppDb,
    organizationId: string,
    userId: string,
    invoiceId: string,
    initialPayment?: InitialPaymentInput,
    options?: { skipStockMovement?: boolean; overrideCreditLimit?: boolean },
  ) {
    const lockedRes = await tx.execute(sql`
      SELECT *
      FROM sales_invoices
      WHERE id = ${invoiceId}
        AND organization_id = ${organizationId}
        AND deleted_at IS NULL
      FOR UPDATE
    `);

    const inv = lockedRes.rows[0] as
      | {
          id: string;
          status: string;
          doc_type: string;
          warehouse_id: string;
          invoice_number: string;
          customer_id: string | null;
          invoice_date: string | Date;
          grand_total: string;
          subtotal: string;
          discount_amount: string;
          exchange_rate: string;
          gst_applicable: boolean;
          parent_invoice_id: string | null;
        }
      | undefined;

    if (!inv) throw new NotFoundError('Sales document not found');
    if (inv.status !== 'draft') {
      throw new ConflictError(`Document is already ${inv.status}`);
    }

    await assertNotPeriodLocked(tx, organizationId, inv.invoice_date);

    const limit = await this.waitsForApproval(tx, organizationId, userId, {
      id: inv.id,
      subtotal: inv.subtotal,
      discountAmount: inv.discount_amount,
    });
    if (limit !== null) {
      throw new ConflictError(
        `The discount on ${inv.invoice_number} is above ${limit}%. It has to be approved first`,
      );
    }

    const [org] = await tx
      .select()
      .from(organizations)
      .where(eq(organizations.id, organizationId))
      .limit(1);
    if (!inv.doc_type.startsWith('export') && inv.gst_applicable !== canChargeGst(org)) {
      throw new ConflictError(
        `GST was switched ${inv.gst_applicable ? 'off' : 'on'} after this draft was made. Press Edit and save it once more, then finish it`,
      );
    }

    const initialAmount = resolvePaymentAmount(inv.doc_type, initialPayment, inv.grand_total);
    if (inv.customer_id && isReceivable(inv.doc_type) && !options?.overrideCreditLimit) {
      const [buyer] = await tx
        .select({ name: customers.name, creditLimit: customers.creditLimit })
        .from(customers)
        .where(and(eq(customers.id, inv.customer_id), eq(customers.organizationId, organizationId)))
        .limit(1);
      const allowed = dec(buyer?.creditLimit);
      if (allowed.gt(0)) {
        const owes = (await partyBalance(tx, organizationId, 'customer', inv.customer_id)).plus(
          dec(inv.grand_total).minus(initialAmount).mul(dec(inv.exchange_rate)),
        );
        if (owes.gt(allowed)) {
          throw new ConflictError(
            `Customer credit limit of ${allowed.toFixed(2)} exceeded: with this bill ${buyer.name} would owe ${owes.toFixed(2)}`,
          );
        }
      }
    }

    const items = await tx
      .select()
      .from(salesInvoiceItems)
      .where(
        and(
          eq(salesInvoiceItems.invoiceId, invoiceId),
          eq(salesInvoiceItems.organizationId, organizationId),
        ),
      )
      .orderBy(asc(salesInvoiceItems.lineNo));

    const shouldDeductStock =
      !options?.skipStockMovement &&
      inv.doc_type !== 'proforma' &&
      inv.doc_type !== 'export_proforma' &&
      inv.doc_type !== 'sales_adjustment';

    if (shouldDeductStock) {
      const warehouseIds = await this.inventoryService.getSellableWarehouseIds(
        tx,
        organizationId,
        inv.warehouse_id,
      );
      for (const item of items) {
        await this.inventoryService.dispatchInTx(tx, warehouseIds, {
          organizationId,
          productId: item.productId,
          variantId: item.variantId,
          batchId: item.batchId,
          quantity: lineStock(item),
          unitCost: dec(item.costPriceSnapshot).mul(item.piecesPerUnit),
          referenceType: inv.doc_type === 'dispatch_challan' ? 'dispatch_challan' : 'sales_invoice',
          referenceId: inv.id,
          referenceNumber: inv.invoice_number,
          remarks: `Stock dispatched for ${inv.doc_type} ${inv.invoice_number}`,
          userId,
        });
      }
    }

    const nextStatus = inv.doc_type === 'dispatch_challan' ? 'dispatched' : 'finalized';

    await tx
      .update(salesInvoices)
      .set({
        status: nextStatus,
        finalizedAt: new Date(),
        finalizedBy: userId,
        updatedAt: new Date(),
      })
      .where(and(eq(salesInvoices.organizationId, organizationId), eq(salesInvoices.id, inv.id)));

    await writeAuditLog(tx, {
      organizationId,
      userId,
      action: `${inv.doc_type}.finalized`,
      entityType: 'sales_invoice',
      entityId: inv.id,
      metadata: { invoiceNumber: inv.invoice_number, docType: inv.doc_type, grandTotal: inv.grand_total },
    });

    if (initialPayment && initialAmount > 0 && isReceivable(inv.doc_type)) {
      const billDate =
        typeof inv.invoice_date === 'string'
          ? inv.invoice_date
          : inv.invoice_date.toISOString().slice(0, 10);
      const today = todayIsoDate();
      await this.paymentService.recordPaymentInTx(tx, organizationId, userId, {
        partyType: 'customer',
        customerId: inv.customer_id ?? undefined,
        salesInvoiceId: inv.id,
        paymentDate: billDate > today ? today : billDate,
        amount: initialAmount,
        paymentMethod: initialPayment.paymentMethod,
        bankAccountId: initialPayment.bankAccountId,
        referenceNumber: initialPayment.referenceNumber,
        notes: `Payment on ${inv.invoice_number}`,
      });
    }

    const [updatedInvoice] = await tx
      .select()
      .from(salesInvoices)
      .where(and(eq(salesInvoices.organizationId, organizationId), eq(salesInvoices.id, inv.id)))
      .limit(1);

    return { invoice: updatedInvoice, items };
  }

  async convertToInvoice(
    organizationId: string,
    userId: string,
    sourceId: string,
    options?: { finalizeImmediately?: boolean },
  ) {
    return this.dbProvider.withTenant(organizationId, async (tx) => {
      const [source] = await tx
        .select()
        .from(salesInvoices)
        .where(
          and(
            eq(salesInvoices.id, sourceId),
            eq(salesInvoices.organizationId, organizationId),
            isNull(salesInvoices.deletedAt),
          ),
        )
        .limit(1)
        .for('update');
      if (!source) throw new NotFoundError('Source document not found');
      if (source.status === 'cancelled') {
        throw new ConflictError('A cancelled document cannot become an invoice');
      }
      if (source.status === 'converted' || source.convertedInvoiceId) {
        throw new ConflictError('Document has already been converted to an invoice');
      }
      if (!['proforma', 'export_proforma', 'dispatch_challan'].includes(source.docType)) {
        throw new BadRequestError('Only Proforma Bills or Dispatch Challans can be converted');
      }

      const sourceItems = await tx
        .select()
        .from(salesInvoiceItems)
        .where(
          and(eq(salesInvoiceItems.invoiceId, sourceId), eq(salesInvoiceItems.organizationId, organizationId)),
        )
        .orderBy(asc(salesInvoiceItems.lineNo));

      const targetDocType: SalesDocType =
        source.docType === 'export_proforma' ? 'export_tax' : 'tax_invoice';

      const draftResult = await this.createInvoiceInTx(tx, organizationId, userId, {
        customerId: source.customerId,
        walkInCustomerName: source.customerNameSnapshot,
        warehouseId: source.warehouseId,
        invoiceDate: todayIsoDate(),
        // The new invoice is dated today, so an older due date no longer applies.
        dueDate: source.dueDate && source.dueDate >= todayIsoDate() ? source.dueDate : undefined,
        placeOfSupply: source.placeOfSupply ?? undefined,
        customerPoNumber: source.customerPoNumber ?? undefined,
        paymentTerms: source.paymentTerms ?? undefined,
        shippingCharges: Number(source.shippingCharges),
        packagingCharges: Number(source.packagingCharges),
        additionalCharges: Number(source.additionalCharges),
        discountAmount: Number(
          round2(
            sourceItems.reduce(
              (left, i) => left.minus(dec(i.discountAmount)),
              dec(source.discountAmount),
            ),
          ),
        ),
        roundOff: Number(source.roundOff),
        notes: source.notes ?? undefined,
        termsAndConditions: source.termsAndConditions ?? undefined,
        docType: targetDocType,
        currencyCode: source.currencyCode,
        exchangeRate: Number(source.exchangeRate),
        lutBondNumber: source.lutBondNumber ?? undefined,
        portCode: source.portCode ?? undefined,
        shippingBillNumber: source.shippingBillNumber ?? undefined,
        shippingBillDate: source.shippingBillDate ?? undefined,
        parentInvoiceId: source.id,
        items: sourceItems.map((it) => ({
          productId: it.productId,
          variantId: it.variantId,
          batchId: it.batchId,
          description: it.descriptionSnapshot ?? undefined,
          hsnSac: it.hsnSacSnapshot,
          quantity: Number(it.quantity),
          loose: it.piecesPerUnit > 1,
          unitPrice: Number(it.unitPrice),
          discountType: it.discountType as 'percent' | 'amount',
          discountPercent: Number(it.discountPercent),
          discountAmount: Number(it.discountAmount),
          gstType: it.gstType,
          taxRate: Number(it.taxRate),
          isTaxExempt: it.isTaxExempt,
        })),
        finalizeImmediately: false,
      });

      const skipStock = source.docType === 'dispatch_challan' && source.status === 'dispatched';
      const finalResult =
        options?.finalizeImmediately !== false
          ? await this.finalizeInvoiceInTx(
              tx,
              organizationId,
              userId,
              draftResult.invoice.id,
              undefined,
              { skipStockMovement: skipStock },
            )
          : draftResult;

      await tx
        .update(salesInvoices)
        .set({
          status: 'converted',
          convertedInvoiceId: finalResult.invoice.id,
          updatedAt: new Date(),
        })
        .where(and(eq(salesInvoices.organizationId, organizationId), eq(salesInvoices.id, source.id)));

      return finalResult;
    });
  }

  async finalizeInvoice(
    organizationId: string,
    userId: string,
    invoiceId: string,
    initialPayment?: InitialPaymentInput,
    options?: { overrideCreditLimit?: boolean },
  ) {
    return this.dbProvider.withTenant(organizationId, async (tx) => {
      return this.finalizeInvoiceInTx(tx, organizationId, userId, invoiceId, initialPayment, options);
    });
  }

  async cancelInvoice(
    organizationId: string,
    userId: string,
    invoiceId: string,
    reason: string,
    /** How the money that was paid on the bill is given back now. Without it the customer keeps it to their credit. */
    refund?: { paymentMethod: PaymentMethod; bankAccountId?: string | null },
  ) {
    return this.dbProvider.withTenant(organizationId, async (tx) => {
      const bill = await lockBill(tx, organizationId, 'customer', invoiceId);
      const [inv] = await tx
        .select()
        .from(salesInvoices)
        .where(eq(salesInvoices.id, bill.id))
        .limit(1);

      if (inv.status === 'cancelled') {
        throw new ConflictError('Invoice is already cancelled');
      }
      if (inv.status === 'converted') {
        throw new ConflictError('This document became an invoice. Cancel that invoice instead');
      }
      const [returned] = await tx
        .select({ id: salesReturns.id })
        .from(salesReturns)
        .where(eq(salesReturns.salesInvoiceId, inv.id))
        .limit(1);
      if (returned) {
        throw new ConflictError('Goods of this invoice were returned, so it cannot be cancelled');
      }
      await assertNotPeriodLocked(tx, organizationId, inv.invoiceDate);

      const paid = await releaseBill(tx, organizationId, 'customer', bill);
      if (paid.gt(0) && refund) {
        await this.paymentService.insertPayment(tx, organizationId, userId, {
          side: 'customer',
          isRefund: true,
          partyId: inv.customerId,
          amount: round2(paid),
          paymentDate: todayIsoDate(),
          paymentMethod: refund.paymentMethod,
          bankAccountId: refund.bankAccountId,
          notes: `Given back for the cancelled bill ${inv.invoiceNumber}`,
        });
      } else if (paid.gt(0) && !inv.customerId) {
        throw new ConflictError(
          `${round2(paid)} was paid on this bill. Choose how the money is given back`,
        );
      }

      if (inv.status !== 'draft') {
        // Put stock back where this bill took it from: a shared sale can span two warehouses. A bill
        // made from a challan took nothing, so the goods stay out until the challan is cancelled.
        const dispatched = await tx
          .select({
            productId: stockMovements.productId,
            variantId: stockMovements.variantId,
            batchId: stockMovements.batchId,
            warehouseId: stockMovements.warehouseId,
            quantity: sql<string>`-${stockMovements.quantityChange}`,
            unitCost: stockMovements.unitCostSnapshot,
          })
          .from(stockMovements)
          .where(
            and(
              eq(stockMovements.organizationId, organizationId),
              eq(stockMovements.movementType, 'sales_dispatched'),
              eq(stockMovements.referenceId, inv.id),
            ),
          );

        for (const item of dispatched) {
          await this.inventoryService.recordMovementInTx(tx, {
            organizationId,
            productId: item.productId,
            variantId: item.variantId,
            batchId: item.batchId,
            warehouseId: item.warehouseId,
            movementType: 'sale_cancelled',
            quantityDelta: item.quantity,
            unitCost: item.unitCost,
            referenceType: 'sales_invoice_cancellation',
            referenceId: inv.id,
            referenceNumber: inv.invoiceNumber,
            remarks: `Stock reversed due to cancellation of ${inv.invoiceNumber}: ${reason}`,
            userId,
          });
        }
      }

      const [cancelled] = await tx
        .update(salesInvoices)
        .set({
          status: 'cancelled',
          paidAmount: '0.00',
          balanceDue: '0.00',
          cancellationReason: reason,
          cancelledAt: new Date(),
          cancelledBy: userId,
          updatedAt: new Date(),
        })
        .where(and(eq(salesInvoices.organizationId, organizationId), eq(salesInvoices.id, inv.id)))
        .returning();
      await reopenSources(tx, organizationId, inv);

      await writeAuditLog(tx, {
        organizationId,
        userId,
        action: 'invoice.cancelled',
        entityType: 'sales_invoice',
        entityId: inv.id,
        metadata: {
          invoiceNumber: inv.invoiceNumber,
          reason,
          ...(paid.gt(0) ? { paid: round2(paid), givenBack: Boolean(refund) } : {}),
        },
      });

      return cancelled;
    });
  }
}
