import { and, asc, desc, eq, getTableColumns, ilike, inArray, isNull, or, sql } from 'drizzle-orm';
import {
  invoiceSettings,
  organizations,
  products,
  productVariants,
  purchaseItems,
  purchaseReturns,
  purchases,
  stockMovements,
  suppliers,
  units,
  warehouses,
} from '../../database/schema.js';
import type { AppDb, DatabaseProvider } from '../../providers/interfaces.js';
import { writeAuditLog } from '../../utils/audit.js';
import { BadRequestError, ConflictError, NotFoundError } from '../../utils/errors.js';
import { assertNotBefore, assertNotFuture, dueDateFromTerms } from '../../utils/dateRules.js';
import { canChargeGst } from '../../utils/gst.js';
import { resolveGst } from '../../utils/gstOptions.js';
import { findIdempotentResponse, saveIdempotentResponse } from '../../utils/idempotency.js';
import { dec, getFinancialYear, round2, round4, todayIsoDate } from '../../utils/money.js';
import { buildPaginatedResult } from '../../utils/pagination.js';
import { assertNotPeriodLocked } from '../../utils/periodLock.js';
import { nextSequentialNumber } from '../../utils/sequences.js';
import { lineStock, lineUnit } from '../../utils/stockUnits.js';
import { InventoryService } from '../inventory/inventory.service.js';
import {
  accessibleProductFilter,
  assertProductQuantities,
  looseUnits,
} from '../products/productAccess.js';
import { PaymentService, type PaymentMethod } from '../payments/payment.service.js';
import { advanceOf, lockBill, releaseBill } from '../payments/settlement.js';
import { landedCosts } from './landedCosts.js';

export interface PurchaseLineInput {
  productId: string;
  variantId?: string | null;
  batchId?: string | null;
  batchNumber?: string | null;
  manufacturingDate?: string | null;
  expiryDate?: string | null;
  /** Bought by the piece: quantity and cost are of the product's smaller unit. */
  loose?: boolean;
  hsnSac?: string | null;
  quantity: number;
  unitCost: number;
  discountAmount?: number;
  gstType?: string | null;
  taxRate?: number;
}

export interface PurchaseInput {
  supplierId: string;
  warehouseId?: string;
  purchaseOrderId?: string | null;
  goodsReceiptId?: string | null;
  supplierInvoiceNumber?: string;
  supplierInvoiceDate?: string;
  purchaseDate?: string;
  dueDate?: string;
  discountAmount?: number;
  shippingCharges?: number;
  additionalCharges?: number;
  roundOff?: number;
  notes?: string;
  items: PurchaseLineInput[];
  receiveImmediately?: boolean;
  skipStockReceipt?: boolean;
  initialPayment?: PurchasePaymentInput;
  idempotencyKey?: string;
}

interface PurchasePaymentInput {
  amount: number;
  paymentMethod: PaymentMethod;
  bankAccountId?: string | null;
  referenceNumber?: string;
}

/** GST can only be claimed back when the supplier charged it and the business files GST itself. */
export const isGstClaimable = (
  org: { gstRegistered: boolean; gstin: string | null },
  supplier: { gstin: string | null },
) => canChargeGst(org) && Boolean(supplier.gstin?.trim());

/** Purchase bills: drafts, totals with GST, receiving into stock, and cancelling. */
export class PurchaseService {
  private readonly inventoryService: InventoryService;
  private readonly paymentService: PaymentService;

  constructor(private readonly dbProvider: DatabaseProvider) {
    this.inventoryService = new InventoryService(dbProvider);
    this.paymentService = new PaymentService(dbProvider);
  }

  async listPurchases(
    organizationId: string,
    query: {
      page: number;
      limit: number;
      search?: string;
      status?: string;
      supplierId?: string;
      fromDate?: string;
      toDate?: string;
    },
  ) {
    return this.dbProvider.withTenant(organizationId, async (tx) => {
      const conditions = [eq(purchases.organizationId, organizationId), isNull(purchases.deletedAt)];
      if (query.status && query.status !== 'all') {
        conditions.push(
          query.status === 'unpaid'
            ? and(inArray(purchases.status, ['received', 'partially_paid']), sql`${purchases.balanceDue} > 0`)!
            : eq(purchases.status, query.status),
        );
      }
      if (query.supplierId) conditions.push(eq(purchases.supplierId, query.supplierId));
      if (query.fromDate) conditions.push(sql`${purchases.purchaseDate} >= ${query.fromDate}`);
      if (query.toDate) conditions.push(sql`${purchases.purchaseDate} <= ${query.toDate}`);
      if (query.search) {
        const pattern = `%${query.search}%`;
        conditions.push(
          or(
            ilike(purchases.purchaseNumber, pattern),
            ilike(purchases.supplierNameSnapshot, pattern),
            ilike(purchases.supplierInvoiceNumber, pattern),
          )!,
        );
      }

      const whereClause = and(...conditions);

      const [{ count }] = await tx
        .select({ count: sql<number>`count(*)::int` })
        .from(purchases)
        .where(whereClause);

      const rows = await tx
        .select()
        .from(purchases)
        .where(whereClause)
        .orderBy(desc(purchases.purchaseDate), desc(purchases.createdAt))
        .limit(query.limit)
        .offset((query.page - 1) * query.limit);

      return buildPaginatedResult(rows, count, query.page, query.limit);
    });
  }

  async getPurchaseById(organizationId: string, purchaseId: string) {
    return this.dbProvider.withTenant(organizationId, async (tx) => {
      const [purchase] = await tx
        .select()
        .from(purchases)
        .where(
          and(
            eq(purchases.id, purchaseId),
            eq(purchases.organizationId, organizationId),
            isNull(purchases.deletedAt),
          ),
        )
        .limit(1);

      if (!purchase) throw new NotFoundError('Purchase record not found');

      const items = await tx
        .select({ ...getTableColumns(purchaseItems), trackBatches: products.trackBatches })
        .from(purchaseItems)
        .innerJoin(products, eq(products.id, purchaseItems.productId))
        .where(
          and(
            eq(purchaseItems.purchaseId, purchaseId),
            eq(purchaseItems.organizationId, organizationId),
          ),
        )
        .orderBy(asc(purchaseItems.lineNo));

      const returned = await tx.execute(sql`
        SELECT ri.purchase_item_id AS id, SUM(ri.quantity)::text AS quantity
        FROM purchase_return_items ri INNER JOIN purchase_returns r ON r.id = ri.purchase_return_id
        WHERE r.organization_id = ${organizationId} AND r.purchase_id = ${purchaseId} AND r.status = 'completed'
        GROUP BY ri.purchase_item_id
      `);
      const returnedQuantity = new Map(
        (returned.rows as Array<{ id: string; quantity: string }>).map((r) => [r.id, r.quantity]),
      );
      const settlements = await tx.execute(sql`
        SELECT 'payment' AS kind, pay.id, pay.payment_number AS number, pay.payment_date::text AS day,
               pay.payment_method AS method, a.allocated_amount::text AS amount, pay.created_at
        FROM payment_allocations a INNER JOIN payments pay ON pay.id = a.payment_id
        WHERE a.organization_id = ${organizationId} AND a.purchase_id = ${purchaseId} AND pay.deleted_at IS NULL
        UNION ALL
        SELECT 'note', dn.id, dn.debit_note_number, na.created_at::date::text, NULL, na.amount::text, na.created_at
        FROM note_applications na INNER JOIN debit_notes dn ON dn.id = na.debit_note_id
        WHERE na.organization_id = ${organizationId} AND na.purchase_id = ${purchaseId}
        UNION ALL
        SELECT 'tds', t.id, t.entry_number, t.entry_date::text, NULL, t.tds_amount::text, t.created_at
        FROM tds_entries t
        WHERE t.organization_id = ${organizationId} AND t.purchase_id = ${purchaseId} AND t.deleted_at IS NULL
        ORDER BY day, created_at
      `);
      const related = await tx.execute(sql`
        SELECT 'order' AS kind, po.id, po.po_number AS number FROM purchase_orders po WHERE po.id = ${purchase.purchaseOrderId}
        UNION ALL
        SELECT 'delivery', g.id, g.grn_number FROM goods_receipts g WHERE g.id = ${purchase.goodsReceiptId}
        UNION ALL
        SELECT 'return', r.id, r.return_number FROM purchase_returns r
        WHERE r.organization_id = ${organizationId} AND r.purchase_id = ${purchaseId}
      `);
      const [place] = await tx
        .select({ name: warehouses.name })
        .from(warehouses)
        .where(eq(warehouses.id, purchase.warehouseId))
        .limit(1);
      // What the paper needs besides the bill: who you are, who the supplier is, and your paper size.
      const [organization] = await tx
        .select()
        .from(organizations)
        .where(eq(organizations.id, organizationId))
        .limit(1);
      const [supplier] = await tx
        .select({ phone: suppliers.phone, email: suppliers.email, address: suppliers.address })
        .from(suppliers)
        .where(and(eq(suppliers.id, purchase.supplierId), eq(suppliers.organizationId, organizationId)))
        .limit(1);
      const [design] = await tx
        .select({ printTemplate: invoiceSettings.printTemplate, paperSize: invoiceSettings.paperSize })
        .from(invoiceSettings)
        .where(eq(invoiceSettings.organizationId, organizationId))
        .limit(1);
      const advance =
        Number(purchase.balanceDue) > 0 && purchase.status !== 'draft'
          ? round2(await advanceOf(tx, organizationId, 'supplier', purchase.supplierId))
          : '0.00';

      return {
        purchase: { ...purchase, warehouseName: place?.name ?? null },
        items: items.map((i) => ({ ...i, returnedQuantity: returnedQuantity.get(i.id) ?? '0' })),
        settlements: settlements.rows,
        related: related.rows,
        advance,
        organization,
        supplier: supplier ?? null,
        design: design ?? null,
      };
    });
  }

  async computePurchaseLines(
    tx: AppDb,
    organizationId: string,
    items: PurchaseLineInput[],
    options: {
      headerDiscount: number;
      shippingCharges?: number;
      additionalCharges?: number;
      roundOff?: number;
      /** For goods that are in the shop already. */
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
        taxRate: products.taxRate,
        gstType: products.gstType,
        isTaxExempt: products.isTaxExempt,
        unit: units.shortName,
        looseUnit: looseUnits.shortName,
        piecesPerUnit: products.piecesPerUnit,
        status: products.status,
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

    let subtotal = dec(0);
    let totalTax = dec(0);
    let itemDiscountSum = dec(0);

    const computedItems = [];
    for (const line of items) {
      const prod = prodMap.get(line.productId);
      if (!prod) {
        throw new BadRequestError('One or more selected products do not belong to this organization');
      }
      if (prod.status === 'archived' && !options.allowArchived) {
        throw new ConflictError(`${prod.name} is archived. Bring the product back first`);
      }
      const variant = line.variantId ? variantMap.get(line.variantId) : undefined;
      if (line.variantId && (!variant || variant.productId !== prod.id)) {
        throw new BadRequestError(`Invalid variant for product ${prod.name}`);
      }

      const qty = dec(line.quantity);
      const cost = dec(line.unitCost);
      const disc = dec(round2(line.discountAmount ?? 0));
      const { gstType, taxRate } = resolveGst(
        line.gstType || line.taxRate === undefined
          ? {
              gstType: line.gstType ?? prod.gstType,
              taxRate: line.taxRate ?? prod.taxRate,
              isTaxExempt: prod.isTaxExempt,
            }
          : { taxRate: line.taxRate },
      );

      if (qty.lte(0)) throw new BadRequestError('Quantity must be greater than zero');
      if (cost.lt(0)) throw new BadRequestError('Unit cost cannot be negative');

      // Every line is rounded first, so the lines on the paper add up to its total.
      const gross = dec(round2(qty.mul(cost)));
      if (disc.gt(gross)) {
        throw new BadRequestError(`Discount cannot exceed line amount for ${prod.name}`);
      }

      const taxable = gross.minus(disc);
      const taxAmt = dec(round2(taxable.mul(taxRate).div(100)));
      const lineTotal = taxable.plus(taxAmt);

      subtotal = subtotal.plus(gross);
      itemDiscountSum = itemDiscountSum.plus(disc);
      totalTax = totalTax.plus(taxAmt);

      const { unit, piecesPerUnit } = lineUnit(prod, line.loose);

      computedItems.push({
        productId: prod.id,
        variantId: variant?.id ?? null,
        lineNo: computedItems.length + 1,
        batchId: line.batchId ?? null,
        batchNumber: line.batchNumber || null,
        manufacturingDate: line.manufacturingDate || null,
        expiryDate: line.expiryDate || null,
        productNameSnapshot: variant ? `${prod.name} (${variant.name})` : prod.name,
        skuSnapshot: variant?.sku ?? prod.sku,
        unitNameSnapshot: unit,
        piecesPerUnit,
        hsnSacSnapshot: line.hsnSac ?? prod.hsnSac ?? null,
        quantity: round4(qty),
        unitCost: round4(cost),
        discountAmount: round2(disc),
        gstType,
        taxRate: round4(taxRate),
        taxAmount: round2(taxAmt),
        lineTotal: round2(lineTotal),
      });
    }

    const totalDiscount = itemDiscountSum.plus(dec(options.headerDiscount));
    const shipping = dec(options.shippingCharges ?? 0);
    const additional = dec(options.additionalCharges ?? 0);
    const roundOff = dec(options.roundOff ?? 0);
    const grandTotal = subtotal
      .minus(totalDiscount)
      .plus(totalTax)
      .plus(shipping)
      .plus(additional)
      .plus(roundOff);

    if (grandTotal.lt(0)) {
      throw new BadRequestError('Discount cannot exceed purchase total');
    }

    return {
      computedItems,
      subtotal: round2(subtotal),
      discountAmount: round2(totalDiscount),
      taxAmount: round2(totalTax),
      shippingCharges: round2(shipping),
      additionalCharges: round2(additional),
      roundOff: round2(roundOff),
      grandTotal: round2(grandTotal),
    };
  }

  async createPurchaseInTx(
    tx: AppDb,
    organizationId: string,
    userId: string,
    input: PurchaseInput,
  ) {
    if (input.idempotencyKey) {
      const cached = await findIdempotentResponse(
        tx,
        organizationId,
        'purchase_create',
        input.idempotencyKey,
      );
      if (cached) return cached.body as Awaited<ReturnType<PurchaseService['savePurchaseInTx']>>;
    }
    const result = await this.savePurchaseInTx(tx, organizationId, userId, input);
    if (input.idempotencyKey) {
      await saveIdempotentResponse(
        tx,
        organizationId,
        'purchase_create',
        input.idempotencyKey,
        201,
        result,
      );
    }
    return result;
  }

  /** The same bill of a supplier entered twice would double the stock and the dues. */
  private async assertNewSupplierBill(
    tx: AppDb,
    organizationId: string,
    supplierId: string,
    billNumber: string | null | undefined,
    day: string,
    fyStart: number,
    ownId?: string,
  ) {
    const number = billNumber?.trim();
    if (!number) return;
    const same = await tx
      .select({
        id: purchases.id,
        purchaseNumber: purchases.purchaseNumber,
        day: sql<string>`COALESCE(${purchases.supplierInvoiceDate}, ${purchases.purchaseDate})::text`,
      })
      .from(purchases)
      .where(
        and(
          eq(purchases.organizationId, organizationId),
          eq(purchases.supplierId, supplierId),
          sql`lower(trim(${purchases.supplierInvoiceNumber})) = ${number.toLowerCase()}`,
          sql`${purchases.status} <> 'cancelled'`,
          isNull(purchases.deletedAt),
        ),
      );
    // Suppliers start again at 1 in a new financial year.
    const twin = same.find(
      (b) => b.id !== ownId && getFinancialYear(b.day, fyStart) === getFinancialYear(day, fyStart),
    );
    if (twin) {
      throw new ConflictError(
        `Bill ${number} of this supplier is already entered as ${twin.purchaseNumber}`,
      );
    }
  }

  private async savePurchaseInTx(
    tx: AppDb,
    organizationId: string,
    userId: string,
    input: PurchaseInput,
  ) {
    const [supplier] = await tx
      .select()
      .from(suppliers)
      .where(and(eq(suppliers.id, input.supplierId), eq(suppliers.organizationId, organizationId)))
      .limit(1);
    if (!supplier) throw new NotFoundError('Supplier not found');
    if (supplier.status === 'archived' && !input.goodsReceiptId) {
      throw new ConflictError(`${supplier.name} is archived. Bring the supplier back first`);
    }

    const [org] = await tx
      .select()
      .from(organizations)
      .where(eq(organizations.id, organizationId))
      .limit(1);

    const [invSettings] = await tx
      .select({ purchasePrefix: invoiceSettings.purchasePrefix })
      .from(invoiceSettings)
      .where(eq(invoiceSettings.organizationId, organizationId))
      .limit(1);

    const purchaseDate = input.purchaseDate || todayIsoDate();
    assertNotFuture('purchaseDate', 'The bill date', purchaseDate);
    await assertNotPeriodLocked(tx, organizationId, purchaseDate);
    assertNotBefore('dueDate', 'Due date', input.dueDate, purchaseDate, 'purchase date');
    const fyStart = org.financialYearStartMonth ?? 4;
    await this.assertNewSupplierBill(
      tx,
      organizationId,
      supplier.id,
      input.supplierInvoiceNumber,
      input.supplierInvoiceDate || purchaseDate,
      fyStart,
    );
    const fy = getFinancialYear(purchaseDate, fyStart);
    const purchaseNumber = await nextSequentialNumber(tx, {
      organizationId,
      sequenceType: 'purchase',
      financialYear: fy,
      prefix: invSettings?.purchasePrefix || 'PUR',
    });

    const warehouseId =
      input.warehouseId || (await this.inventoryService.getDefaultWarehouseId(tx, organizationId));
    await this.inventoryService.assertWarehouseAccess(tx, organizationId, warehouseId, 'write');
    const calc = await this.computePurchaseLines(tx, organizationId, input.items, {
      headerDiscount: input.discountAmount ?? 0,
      shippingCharges: input.shippingCharges,
      additionalCharges: input.additionalCharges,
      roundOff: input.roundOff,
      allowArchived: Boolean(input.goodsReceiptId),
    });

    const markReceivedNoStock = Boolean(input.skipStockReceipt && input.receiveImmediately);

    const [created] = await tx
      .insert(purchases)
      .values({
        organizationId,
        supplierId: supplier.id,
        warehouseId,
        purchaseOrderId: input.purchaseOrderId ?? null,
        goodsReceiptId: input.goodsReceiptId ?? null,
        purchaseNumber,
        supplierInvoiceNumber: input.supplierInvoiceNumber || null,
        supplierInvoiceDate: input.supplierInvoiceDate || null,
        supplierNameSnapshot: supplier.name,
        supplierGstinSnapshot: supplier.gstin,
        supplierStateSnapshot: supplier.state,
        gstClaimable: isGstClaimable(org, supplier),
        purchaseDate,
        dueDate: input.dueDate || dueDateFromTerms(supplier.paymentTerms, purchaseDate),
        status: !markReceivedNoStock ? 'draft' : Number(calc.grandTotal) === 0 ? 'paid' : 'received',
        subtotal: calc.subtotal,
        discountAmount: calc.discountAmount,
        shippingCharges: calc.shippingCharges,
        additionalCharges: calc.additionalCharges,
        roundOff: calc.roundOff,
        taxAmount: calc.taxAmount,
        grandTotal: calc.grandTotal,
        paidAmount: '0.00',
        balanceDue: calc.grandTotal,
        notes: input.notes || null,
        receivedAt: markReceivedNoStock ? new Date() : null,
        receivedBy: markReceivedNoStock ? userId : null,
        createdBy: userId,
      })
      .returning();

    const items = await tx
      .insert(purchaseItems)
      .values(
        calc.computedItems.map((item) => ({
          organizationId,
          purchaseId: created.id,
          ...item,
        })),
      )
      .returning();

    await writeAuditLog(tx, {
      organizationId,
      userId,
      action: 'purchase.created_draft',
      entityType: 'purchase',
      entityId: created.id,
      metadata: { purchaseNumber, grandTotal: calc.grandTotal },
    });

    if (markReceivedNoStock) {
      await this.rememberRates(tx, organizationId, items);
      if (input.initialPayment && input.initialPayment.amount > 0) {
        await this.paymentService.recordPaymentInTx(tx, organizationId, userId, {
          partyType: 'supplier',
          supplierId: supplier.id,
          purchaseId: created.id,
          paymentDate: purchaseDate,
          amount: input.initialPayment.amount,
          paymentMethod: input.initialPayment.paymentMethod,
          bankAccountId: input.initialPayment.bankAccountId,
          referenceNumber: input.initialPayment.referenceNumber,
          notes: `Payment on purchase bill ${created.purchaseNumber}`,
        });
      }
      const [latest] = await tx
        .select()
        .from(purchases)
        .where(and(eq(purchases.organizationId, organizationId), eq(purchases.id, created.id)))
        .limit(1);
      return { purchase: latest, items };
    }

    if (input.receiveImmediately) {
      return this.receivePurchaseInTx(tx, organizationId, userId, created.id, input.initialPayment);
    }

    return { purchase: created, items };
  }

  async createPurchase(organizationId: string, userId: string, input: PurchaseInput) {
    return this.dbProvider.withTenant(organizationId, async (tx) => {
      await assertProductQuantities(tx, organizationId, input.items);
      return this.createPurchaseInTx(tx, organizationId, userId, input);
    });
  }

  async updateDraftPurchase(
    organizationId: string,
    userId: string,
    purchaseId: string,
    input: Partial<PurchaseInput>,
  ) {
    return this.dbProvider.withTenant(organizationId, async (tx) => {
      const [existing] = await tx
        .select()
        .from(purchases)
        .where(
          and(
            eq(purchases.id, purchaseId),
            eq(purchases.organizationId, organizationId),
            isNull(purchases.deletedAt),
          ),
        )
        .limit(1);

      if (!existing) throw new NotFoundError('Purchase not found');
      if (existing.status !== 'draft') {
        throw new ConflictError('Only draft purchases can be edited');
      }

      await assertNotPeriodLocked(tx, organizationId, existing.purchaseDate);
      if (input.purchaseDate) await assertNotPeriodLocked(tx, organizationId, input.purchaseDate);
      assertNotBefore(
        'dueDate',
        'Due date',
        input.dueDate ?? existing.dueDate,
        input.purchaseDate ?? existing.purchaseDate,
        'purchase date',
      );
      if (input.items) await assertProductQuantities(tx, organizationId, input.items);
      if (input.purchaseDate) assertNotFuture('purchaseDate', 'The bill date', input.purchaseDate);
      const [org] = await tx
        .select()
        .from(organizations)
        .where(eq(organizations.id, organizationId))
        .limit(1);
      await this.assertNewSupplierBill(
        tx,
        organizationId,
        input.supplierId ?? existing.supplierId,
        input.supplierInvoiceNumber ?? existing.supplierInvoiceNumber,
        input.supplierInvoiceDate ??
          existing.supplierInvoiceDate ??
          input.purchaseDate ??
          existing.purchaseDate,
        org.financialYearStartMonth ?? 4,
        existing.id,
      );

      let supplierSnapshot: Record<string, unknown> = {};
      if (input.supplierId && input.supplierId !== existing.supplierId) {
        const [sup] = await tx
          .select()
          .from(suppliers)
          .where(
            and(eq(suppliers.id, input.supplierId), eq(suppliers.organizationId, organizationId)),
          )
          .limit(1);
        if (!sup) throw new NotFoundError('Supplier not found');
        supplierSnapshot = {
          supplierId: sup.id,
          supplierNameSnapshot: sup.name,
          supplierGstinSnapshot: sup.gstin,
          supplierStateSnapshot: sup.state,
          gstClaimable: isGstClaimable(org, sup),
        };
      }

      const warehouseId = input.warehouseId || existing.warehouseId;
      await this.inventoryService.assertWarehouseAccess(tx, organizationId, warehouseId, 'write');
      const patch: Record<string, unknown> = {
        ...supplierSnapshot,
        warehouseId,
        updatedAt: new Date(),
      };
      if (input.supplierInvoiceNumber !== undefined)
        patch.supplierInvoiceNumber = input.supplierInvoiceNumber || null;
      if (input.supplierInvoiceDate !== undefined)
        patch.supplierInvoiceDate = input.supplierInvoiceDate || null;
      if (input.purchaseDate !== undefined) patch.purchaseDate = input.purchaseDate;
      if (input.dueDate !== undefined) patch.dueDate = input.dueDate || null;
      if (input.notes !== undefined) patch.notes = input.notes || null;

      if (input.items) {
        const calc = await this.computePurchaseLines(tx, organizationId, input.items, {
          headerDiscount: input.discountAmount ?? 0,
          shippingCharges: input.shippingCharges ?? Number(existing.shippingCharges),
          additionalCharges: input.additionalCharges ?? Number(existing.additionalCharges),
          roundOff: input.roundOff ?? Number(existing.roundOff),
        });
        patch.subtotal = calc.subtotal;
        patch.discountAmount = calc.discountAmount;
        patch.taxAmount = calc.taxAmount;
        patch.shippingCharges = calc.shippingCharges;
        patch.additionalCharges = calc.additionalCharges;
        patch.roundOff = calc.roundOff;
        patch.grandTotal = calc.grandTotal;
        patch.balanceDue = calc.grandTotal;

        await tx
          .delete(purchaseItems)
          .where(
            and(
              eq(purchaseItems.purchaseId, purchaseId),
              eq(purchaseItems.organizationId, organizationId),
            ),
          );
        await tx.insert(purchaseItems).values(
          calc.computedItems.map((item) => ({
            organizationId,
            purchaseId,
            ...item,
          })),
        );
      }

      const [updated] = await tx
        .update(purchases)
        .set(patch)
        .where(and(eq(purchases.id, purchaseId), eq(purchases.organizationId, organizationId)))
        .returning();

      await writeAuditLog(tx, {
        organizationId,
        userId,
        action: 'purchase.updated',
        entityType: 'purchase',
        entityId: purchaseId,
      });

      const items = await tx
        .select()
        .from(purchaseItems)
        .where(and(eq(purchaseItems.organizationId, organizationId), eq(purchaseItems.purchaseId, purchaseId)))
        .orderBy(asc(purchaseItems.lineNo));

      return { purchase: updated, items };
    });
  }

  private async receivePurchaseInTx(
    tx: AppDb,
    organizationId: string,
    userId: string,
    purchaseId: string,
    initialPayment?: PurchasePaymentInput,
  ) {
    await lockBill(tx, organizationId, 'supplier', purchaseId);
    const [pur] = await tx.select().from(purchases).where(eq(purchases.id, purchaseId)).limit(1);
    if (pur.status !== 'draft') {
      throw new ConflictError(`Purchase is already ${pur.status}`);
    }
    await assertNotPeriodLocked(tx, organizationId, pur.purchaseDate);

    const [parties] = await tx
      .select({ org: organizations, supplier: suppliers })
      .from(suppliers)
      .innerJoin(organizations, eq(organizations.id, suppliers.organizationId))
      .where(and(eq(suppliers.id, pur.supplierId), eq(suppliers.organizationId, organizationId)))
      .limit(1);
    const gstClaimable = isGstClaimable(parties.org, { gstin: pur.supplierGstinSnapshot });

    const items = await tx
      .select()
      .from(purchaseItems)
      .where(
        and(eq(purchaseItems.purchaseId, purchaseId), eq(purchaseItems.organizationId, organizationId)),
      )
      .orderBy(asc(purchaseItems.lineNo));

    const costs = landedCosts({ grandTotal: pur.grandTotal, gstClaimable }, items);
    for (const [index, item] of items.entries()) {
      const { batchId } = await this.inventoryService.receiveInTx(tx, {
        organizationId,
        productId: item.productId,
        variantId: item.variantId,
        batchNumber: item.batchNumber,
        manufacturingDate: item.manufacturingDate,
        expiryDate: item.expiryDate,
        warehouseId: pur.warehouseId,
        movementType: 'purchase_received',
        quantity: lineStock(item),
        unitCost: costs[index],
        referenceType: 'purchase',
        referenceId: pur.id,
        referenceNumber: pur.purchaseNumber,
        remarks: `Goods received for ${pur.purchaseNumber}`,
        userId,
      });
      if (batchId) {
        await tx.update(purchaseItems).set({ batchId }).where(eq(purchaseItems.id, item.id));
      }
    }

    await tx
      .update(purchases)
      .set({
        status: Number(pur.grandTotal) === 0 ? 'paid' : 'received',
        gstClaimable,
        receivedAt: new Date(),
        receivedBy: userId,
        updatedAt: new Date(),
      })
      .where(and(eq(purchases.organizationId, organizationId), eq(purchases.id, pur.id)));

    await this.rememberRates(tx, organizationId, items);

    await writeAuditLog(tx, {
      organizationId,
      userId,
      action: 'purchase.received',
      entityType: 'purchase',
      entityId: pur.id,
      metadata: { purchaseNumber: pur.purchaseNumber, itemCount: items.length },
    });

    if (initialPayment && initialPayment.amount > 0) {
      await this.paymentService.recordPaymentInTx(tx, organizationId, userId, {
        partyType: 'supplier',
        supplierId: pur.supplierId,
        purchaseId: pur.id,
        paymentDate: pur.purchaseDate,
        amount: initialPayment.amount,
        paymentMethod: initialPayment.paymentMethod,
        bankAccountId: initialPayment.bankAccountId,
        referenceNumber: initialPayment.referenceNumber,
        notes: `Payment on receipt of ${pur.purchaseNumber}`,
      });
    }

    const [updatedPurchase] = await tx
      .select()
      .from(purchases)
      .where(and(eq(purchases.organizationId, organizationId), eq(purchases.id, pur.id)))
      .limit(1);

    return { purchase: updatedPurchase, items };
  }

  async receivePurchase(
    organizationId: string,
    userId: string,
    purchaseId: string,
    initialPayment?: PurchasePaymentInput,
    /** Batch numbers and expiry dates that were not known before the goods arrived. */
    batches: Array<{
      itemId: string;
      batchNumber?: string;
      manufacturingDate?: string;
      expiryDate: string;
    }> = [],
  ) {
    return this.dbProvider.withTenant(organizationId, async (tx) => {
      for (const { itemId, batchNumber, manufacturingDate, expiryDate } of batches) {
        await tx
          .update(purchaseItems)
          .set({
            batchNumber: batchNumber || null,
            manufacturingDate: manufacturingDate || null,
            expiryDate,
          })
          .where(
            and(
              eq(purchaseItems.id, itemId),
              eq(purchaseItems.purchaseId, purchaseId),
              eq(purchaseItems.organizationId, organizationId),
              isNull(purchaseItems.batchId),
            ),
          );
      }
      return this.receivePurchaseInTx(tx, organizationId, userId, purchaseId, initialPayment);
    });
  }

  /** The rate of the last bill is offered on the next one. */
  private async rememberRates(
    tx: AppDb,
    organizationId: string,
    items: Array<typeof purchaseItems.$inferSelect>,
  ) {
    for (const item of items) {
      const rate = dec(item.unitCost).mul(item.piecesPerUnit);
      if (rate.lte(0)) continue;
      const change = { purchasePrice: round4(rate), updatedAt: new Date() };
      if (item.variantId) {
        await tx
          .update(productVariants)
          .set(change)
          .where(
            and(
              eq(productVariants.id, item.variantId),
              eq(productVariants.organizationId, organizationId),
            ),
          );
      } else {
        await tx
          .update(products)
          .set(change)
          .where(and(eq(products.id, item.productId), eq(products.organizationId, organizationId)));
      }
    }
  }

  /**
   * For a bill that was entered wrongly. The goods leave the stock again, unless they came with a
   * delivery of their own: then only the bill goes and the delivery can be billed again.
   */
  async cancelPurchase(
    organizationId: string,
    userId: string,
    purchaseId: string,
    reason: string,
    /** How the supplier gave the paid money back. Without it, it stays as money paid ahead. */
    refund?: { paymentMethod: PaymentMethod; bankAccountId?: string | null },
  ) {
    return this.dbProvider.withTenant(organizationId, async (tx) => {
      const bill = await lockBill(tx, organizationId, 'supplier', purchaseId);
      if (bill.status === 'cancelled') throw new ConflictError('This bill is already cancelled');
      const [pur] = await tx.select().from(purchases).where(eq(purchases.id, purchaseId)).limit(1);
      await assertNotPeriodLocked(tx, organizationId, pur.purchaseDate);

      const [goneBack] = await tx
        .select({ number: purchaseReturns.returnNumber })
        .from(purchaseReturns)
        .where(
          and(
            eq(purchaseReturns.organizationId, organizationId),
            eq(purchaseReturns.purchaseId, purchaseId),
            eq(purchaseReturns.status, 'completed'),
          ),
        )
        .limit(1);
      if (goneBack) {
        throw new ConflictError(
          `Goods of this bill went back with ${goneBack.number}, so it cannot be cancelled. Send the rest back too`,
        );
      }

      if (bill.status !== 'draft') {
        const received = await tx
          .select()
          .from(stockMovements)
          .where(
            and(
              eq(stockMovements.organizationId, organizationId),
              eq(stockMovements.movementType, 'purchase_received'),
              eq(stockMovements.referenceId, purchaseId),
            ),
          );
        for (const line of received) {
          await this.inventoryService.recordMovementInTx(tx, {
            organizationId,
            productId: line.productId,
            variantId: line.variantId,
            batchId: line.batchId,
            warehouseId: line.warehouseId,
            movementType: 'purchase_return',
            quantityDelta: dec(line.quantityChange).negated(),
            unitCost: line.unitCostSnapshot,
            referenceType: 'purchase',
            referenceId: purchaseId,
            referenceNumber: pur.purchaseNumber,
            remarks: `${pur.purchaseNumber} cancelled: ${reason}`,
            userId,
          });
        }
      }

      const paid = await releaseBill(tx, organizationId, 'supplier', bill);
      if (paid.gt(0) && refund) {
        await this.paymentService.insertPayment(tx, organizationId, userId, {
          side: 'supplier',
          isRefund: true,
          partyId: pur.supplierId,
          amount: round2(paid),
          paymentDate: todayIsoDate(),
          paymentMethod: refund.paymentMethod,
          bankAccountId: refund.bankAccountId,
          notes: `Came back for the cancelled bill ${pur.purchaseNumber}`,
        });
      }

      const [cancelled] = await tx
        .update(purchases)
        .set({
          status: 'cancelled',
          paidAmount: '0.00',
          balanceDue: '0.00',
          notes: [pur.notes, `Cancelled: ${reason}`].filter(Boolean).join('\n'),
          updatedAt: new Date(),
        })
        .where(and(eq(purchases.id, purchaseId), eq(purchases.organizationId, organizationId)))
        .returning();
      await writeAuditLog(tx, {
        organizationId,
        userId,
        action: 'purchase.cancelled',
        entityType: 'purchase',
        entityId: purchaseId,
        metadata: { purchaseNumber: pur.purchaseNumber, reason, paid: round2(paid), cameBack: Boolean(refund) },
      });
      return cancelled;
    });
  }
}
