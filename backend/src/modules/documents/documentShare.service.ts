import crypto from 'node:crypto';
import { and, asc, desc, eq, gt, isNull, sql } from 'drizzle-orm';
import { env } from '../../config/env.js';
import {
  creditNotes,
  customers,
  documentShareTokens,
  invoiceSettings,
  organizations,
  paymentAllocations,
  payments,
  quotationItems,
  quotations,
  salesInvoiceItems,
  salesInvoices,
  salesOrderItems,
  salesOrders,
  salesReturnItems,
  salesReturns,
} from '../../database/schema.js';
import type { AppDb, DatabaseProvider } from '../../providers/interfaces.js';
import type { PermissionCode } from '../organizations/constants.js';
import { salesDocPermission } from '../sales/docTypeAccess.js';
import { buyerLogo } from '../sales/buyerLogo.js';
import { soldBatches, type SoldBatch } from '../sales/soldBatches.js';
import { dec, round2 } from '../../utils/money.js';
import {
  documentSignatory,
  type DocumentSignatory,
} from '../businessImages/businessImage.service.js';
import { AppError, ForbiddenError, NotFoundError } from '../../utils/errors.js';

export const SHARE_DOCUMENT_TYPES = [
  'INVOICE',
  'QUOTATION',
  'SALES_ORDER',
  'CREDIT_NOTE',
  'SALES_RETURN',
  'PAYMENT_RECEIPT',
] as const;

export type ShareDocumentType = (typeof SHARE_DOCUMENT_TYPES)[number];

const REQUIRED_PERMISSION_BY_DOC: Record<Exclude<ShareDocumentType, 'INVOICE'>, PermissionCode> = {
  QUOTATION: 'quotations:view',
  SALES_ORDER: 'sales_orders:view',
  CREDIT_NOTE: 'credit_notes:view',
  SALES_RETURN: 'credit_notes:view',
  PAYMENT_RECEIPT: 'payment_receipts:view',
};

const SHARE_TTL_DAYS = 30;
const MIN_REUSE_MS = 7 * 24 * 60 * 60 * 1000;

export interface PublicSharedDocument {
  documentType: ShareDocumentType;
  documentLabel: string;
  documentNumber: string;
  documentDate: string;
  dueDate: string | null;
  status: string;
  currencyCode: string;
  gstApplicable: boolean;
  isInterState: boolean;
  business: {
    name: string;
    logoUrl: string | null;
    gstRegistered: boolean;
    gstin: string | null;
    address: string | null;
    phone: string | null;
    email: string | null;
    bankDetails: string | null;
    termsAndConditions: string | null;
    footerText: string | null;
    printTemplate: string;
    paperSize: string;
    visibleFields: unknown;
  };
  customer: {
    name: string;
    phone: string | null;
    gstin: string | null;
    address: string | null;
    placeOfSupply: string | null;
    email?: string | null;
    logoUrl?: string | null;
  };
  signatory?: DocumentSignatory | null;
  ewayBillNumber?: string | null;
  items: Array<{
    name: string;
    sku: string;
    hsnSac: string | null;
    batches?: SoldBatch[];
    unit: string;
    quantity: string;
    unitPrice: string;
    discountAmount: string;
    taxRate: string;
    taxAmount: string;
    lineTotal: string;
  }>;
  summary: {
    subtotal: string;
    discountAmount: string;
    taxableAmount: string;
    cgstAmount: string;
    sgstAmount: string;
    igstAmount: string;
    taxAmount: string;
    shippingCharges: string;
    packagingCharges: string;
    additionalCharges: string;
    roundOff?: string;
    grandTotal: string;
    paidAmount: string;
    /** The part of the paid amount that is no money: returned goods and TDS. */
    creditedAmount?: string;
    balanceDue: string;
    paymentMethod: string | null;
    referenceNumber: string | null;
    notes: string | null;
  };
  expiresAt: string;
}

/** CGST and SGST are half each, with the odd paisa on SGST. */
function splitTax(taxAmount: string, isInterState: boolean) {
  const half = round2(dec(taxAmount).div(2));
  return {
    cgstAmount: isInterState ? '0.00' : half,
    sgstAmount: isInterState ? '0.00' : round2(dec(taxAmount).minus(half)),
    igstAmount: isInterState ? taxAmount : '0.00',
    taxAmount,
  };
}

function resolveInvoiceLabel(docType: string, gstApplicable: boolean): string {
  switch (docType) {
    case 'pos_bill':
      return 'Counter bill';
    case 'proforma':
      return 'Proforma invoice';
    case 'dispatch_challan':
      return 'Delivery challan';
    case 'export_tax':
      return 'Export invoice';
    case 'export_proforma':
      return 'Export proforma invoice';
    case 'sales_adjustment':
      return 'Sales adjustment';
    default:
      return gstApplicable ? 'Tax invoice' : 'Invoice';
  }
}

/** Share links that open one document without a login. A link holds a random token and ends after 30 days. */
export class DocumentShareService {
  constructor(private readonly dbProvider: DatabaseProvider) {}

  /** Confirms the document belongs to this business and returns the permission needed to share it. */
  private async verifyDocumentExists(
    tx: AppDb,
    organizationId: string,
    documentType: ShareDocumentType,
    documentId: string,
  ): Promise<PermissionCode> {
    if (documentType === 'INVOICE') {
      const [row] = await tx
        .select({ docType: salesInvoices.docType })
        .from(salesInvoices)
        .where(
          and(
            eq(salesInvoices.id, documentId),
            eq(salesInvoices.organizationId, organizationId),
            isNull(salesInvoices.deletedAt),
          ),
        )
        .limit(1);
      if (!row) throw new NotFoundError('Invoice not found');
      return salesDocPermission(row.docType, 'view');
    }

    if (documentType === 'QUOTATION') {
      const [row] = await tx
        .select({ id: quotations.id })
        .from(quotations)
        .where(
          and(
            eq(quotations.id, documentId),
            eq(quotations.organizationId, organizationId),
            isNull(quotations.deletedAt),
          ),
        )
        .limit(1);
      if (!row) throw new NotFoundError('Quotation not found');
      return REQUIRED_PERMISSION_BY_DOC.QUOTATION;
    }

    if (documentType === 'SALES_ORDER') {
      const [row] = await tx
        .select({ id: salesOrders.id })
        .from(salesOrders)
        .where(
          and(
            eq(salesOrders.id, documentId),
            eq(salesOrders.organizationId, organizationId),
            isNull(salesOrders.deletedAt),
          ),
        )
        .limit(1);
      if (!row) throw new NotFoundError('Sales order not found');
      return REQUIRED_PERMISSION_BY_DOC.SALES_ORDER;
    }

    if (documentType === 'CREDIT_NOTE') {
      const [row] = await tx
        .select({ id: creditNotes.id })
        .from(creditNotes)
        .where(
          and(
            eq(creditNotes.id, documentId),
            eq(creditNotes.organizationId, organizationId),
            isNull(creditNotes.deletedAt),
          ),
        )
        .limit(1);
      if (!row) throw new NotFoundError('Credit note not found');
      return REQUIRED_PERMISSION_BY_DOC.CREDIT_NOTE;
    }

    if (documentType === 'SALES_RETURN') {
      const [row] = await tx
        .select({ id: salesReturns.id })
        .from(salesReturns)
        .where(
          and(
            eq(salesReturns.id, documentId),
            eq(salesReturns.organizationId, organizationId),
          ),
        )
        .limit(1);
      if (!row) throw new NotFoundError('Sales return not found');
      return REQUIRED_PERMISSION_BY_DOC.SALES_RETURN;
    }

    const [payRow] = await tx
      .select({ id: payments.id })
      .from(payments)
      .where(
        and(
          eq(payments.id, documentId),
          eq(payments.organizationId, organizationId),
          eq(payments.partyType, 'customer'),
          isNull(payments.deletedAt),
        ),
      )
      .limit(1);
    if (!payRow) throw new NotFoundError('Customer payment receipt not found');
    return REQUIRED_PERMISSION_BY_DOC.PAYMENT_RECEIPT;
  }

  async createShareLink(
    organizationId: string,
    userId: string,
    userPermissions: ReadonlySet<string>,
    isOwner: boolean,
    input: { documentType: ShareDocumentType; documentId: string },
  ): Promise<{ token: string; shareUrl: string; expiresAt: string }> {
    const baseUrl = env.FRONTEND_URL.replace(/\/+$/, '');

    return this.dbProvider.withTenant(organizationId, async (tx) => {
      const requiredPerm = await this.verifyDocumentExists(
        tx,
        organizationId,
        input.documentType,
        input.documentId,
      );
      if (!isOwner && !userPermissions.has(requiredPerm)) {
        throw new ForbiddenError(`Missing permission "${requiredPerm}" to share this document`);
      }

      const reuseThreshold = new Date(Date.now() + MIN_REUSE_MS);
      const [existing] = await tx
        .select()
        .from(documentShareTokens)
        .where(
          and(
            eq(documentShareTokens.organizationId, organizationId),
            eq(documentShareTokens.documentType, input.documentType),
            eq(documentShareTokens.documentId, input.documentId),
            gt(documentShareTokens.expiresAt, reuseThreshold),
          ),
        )
        .orderBy(desc(documentShareTokens.expiresAt))
        .limit(1);

      if (existing) {
        return {
          token: existing.token,
          shareUrl: `${baseUrl}/share/${existing.token}`,
          expiresAt: existing.expiresAt.toISOString(),
        };
      }

      const token = crypto.randomBytes(32).toString('hex');
      const expiresAt = new Date(Date.now() + SHARE_TTL_DAYS * 24 * 60 * 60 * 1000);

      await tx.insert(documentShareTokens).values({
        token,
        organizationId,
        businessId: organizationId,
        documentType: input.documentType,
        documentId: input.documentId,
        createdBy: userId,
        expiresAt,
      });

      return {
        token,
        shareUrl: `${baseUrl}/share/${token}`,
        expiresAt: expiresAt.toISOString(),
      };
    });
  }

  async getPublicDocumentByToken(token: string): Promise<PublicSharedDocument> {
    const cleanToken = token.trim();
    if (!cleanToken) {
      throw new NotFoundError('Share link is invalid');
    }

    const tokenRow = await this.dbProvider.transaction(async (tx) => {
      const [row] = await tx
        .select()
        .from(documentShareTokens)
        .where(eq(documentShareTokens.token, cleanToken))
        .limit(1);
      return row ?? null;
    });

    if (!tokenRow) {
      throw new NotFoundError('This document share link is invalid or unavailable');
    }

    if (tokenRow.expiresAt <= new Date()) {
      throw new AppError(410, 'SHARE_LINK_EXPIRED', 'This document share link has expired');
    }

    return this.dbProvider.withTenant(tokenRow.organizationId, async (tx) => {
      const [org] = await tx
        .select({
          name: organizations.name,
          logoUrl: organizations.logoUrl,
          gstRegistered: organizations.gstRegistered,
          gstin: organizations.gstin,
          addressLine1: organizations.addressLine1,
          addressLine2: organizations.addressLine2,
          city: organizations.city,
          state: organizations.state,
          pinCode: organizations.pinCode,
          phone: organizations.phone,
          email: organizations.email,
          currency: organizations.currency,
        })
        .from(organizations)
        .where(eq(organizations.id, tokenRow.organizationId))
        .limit(1);

      if (!org) throw new NotFoundError('Organization not found');

      const [settings] = await tx
        .select({
          showBusinessAddress: invoiceSettings.showBusinessAddress,
          showBankDetails: invoiceSettings.showBankDetails,
          bankDetails: invoiceSettings.bankDetails,
          defaultPaymentTerms: invoiceSettings.defaultPaymentTerms,
          footerText: invoiceSettings.footerText,
          showSignature: invoiceSettings.showSignature,
          signatureLabel: invoiceSettings.signatureLabel,
          signatureImageUrl: invoiceSettings.signatureImageUrl,
          stampImageUrl: invoiceSettings.stampImageUrl,
          printTemplate: invoiceSettings.printTemplate,
          paperSize: invoiceSettings.paperSize,
          counterPaperSize: invoiceSettings.counterPaperSize,
          visibleFields: invoiceSettings.visibleFields,
        })
        .from(invoiceSettings)
        .where(eq(invoiceSettings.organizationId, tokenRow.organizationId))
        .limit(1);

      const addressParts = [org.addressLine1, org.addressLine2, org.city, org.state, org.pinCode]
        .filter(Boolean)
        .join(', ');

      /** A paper with GST on it always carries a GSTIN, also after GST was switched off. */
      const gstinOn = (withGst: boolean, snapshot?: string | null) =>
        withGst ? snapshot || org.gstin : null;

      const businessInfo = {
        name: org.name,
        logoUrl: org.logoUrl,
        gstRegistered: org.gstRegistered,
        gstin: gstinOn(org.gstRegistered),
        address: settings?.showBusinessAddress !== false ? addressParts || null : null,
        phone: org.phone,
        email: org.email,
        bankDetails: settings?.showBankDetails ? settings.bankDetails : null,
        termsAndConditions: settings?.defaultPaymentTerms ?? null,
        footerText: settings?.footerText ?? null,
        printTemplate: settings?.printTemplate ?? 'classic',
        paperSize: settings?.paperSize ?? 'A4',
        visibleFields: settings?.visibleFields ?? {},
      };

      const docType = tokenRow.documentType as ShareDocumentType;
      const expiresAtIso = tokenRow.expiresAt.toISOString();

      if (docType === 'INVOICE') {
        const [inv] = await tx
          .select()
          .from(salesInvoices)
          .where(
            and(
              eq(salesInvoices.id, tokenRow.documentId),
              eq(salesInvoices.organizationId, tokenRow.organizationId),
              isNull(salesInvoices.deletedAt),
            ),
          )
          .limit(1);
        if (!inv) throw new NotFoundError('Invoice not found');

        const lines = await tx
          .select()
          .from(salesInvoiceItems)
          .where(
            and(
              eq(salesInvoiceItems.invoiceId, inv.id),
              eq(salesInvoiceItems.organizationId, tokenRow.organizationId),
            ),
          )
          .orderBy(asc(salesInvoiceItems.lineNo));
        const terms = inv.termsAndConditions || inv.paymentTerms || businessInfo.termsAndConditions;
        const credited = await tx.execute(sql`
          SELECT (
            COALESCE((SELECT SUM(amount) FROM note_applications
              WHERE organization_id = ${tokenRow.organizationId} AND sales_invoice_id = ${inv.id}), 0) +
            COALESCE((SELECT SUM(tds_amount) FROM tds_entries
              WHERE organization_id = ${tokenRow.organizationId} AND sales_invoice_id = ${inv.id} AND deleted_at IS NULL), 0)
          )::text AS amount
        `);
        const batches = await soldBatches(tx, tokenRow.organizationId, inv);

        return {
          documentType: 'INVOICE',
          documentLabel: resolveInvoiceLabel(inv.docType, inv.gstApplicable),
          documentNumber: inv.invoiceNumber,
          documentDate: inv.invoiceDate,
          dueDate: inv.dueDate,
          status: inv.status,
          currencyCode: inv.currencyCode || org.currency || 'INR',
          gstApplicable: inv.gstApplicable,
          isInterState: inv.isInterState,
          business: {
            ...businessInfo,
            // A Non-GST bill carries no GSTIN. Export bills are zero-rated but still need it.
            gstin: inv.gstApplicable
              ? gstinOn(true, inv.sellerGstinSnapshot)
              : inv.docType.startsWith('export')
                ? businessInfo.gstin
                : null,
            paperSize:
              (inv.docType === 'pos_bill' && settings?.counterPaperSize) || businessInfo.paperSize,
            // "Due on receipt" would contradict a later due date, which is printed at the top.
            termsAndConditions:
              inv.dueDate && inv.dueDate > inv.invoiceDate && /^due on receipt$/i.test(terms ?? '') ? null : terms,
          },
          customer: {
            name: inv.customerNameSnapshot,
            phone: inv.customerPhoneSnapshot,
            gstin: inv.customerGstinSnapshot,
            address: inv.billingAddressSnapshot,
            placeOfSupply: inv.placeOfSupply || org.state,
            email: inv.customerEmailSnapshot,
            logoUrl: await buyerLogo(tx, inv),
          },
          signatory: documentSignatory(inv, settings),
          ewayBillNumber: inv.ewayBillNumber,
          items: lines.map((it) => ({
            name: it.productNameSnapshot,
            sku: it.skuSnapshot,
            batches: batches.get(`${it.productId}:${it.variantId ?? ''}`) ?? [],
            hsnSac: it.hsnSacSnapshot,
            unit: it.unitNameSnapshot,
            quantity: it.quantity,
            unitPrice: it.unitPrice,
            discountAmount: it.discountAmount,
            taxRate: it.taxRate,
            taxAmount: it.taxAmount,
            lineTotal: it.lineTotal,
          })),
          summary: {
            subtotal: inv.subtotal,
            discountAmount: inv.discountAmount,
            taxableAmount: inv.taxableAmount,
            cgstAmount: inv.cgstAmount,
            sgstAmount: inv.sgstAmount,
            igstAmount: inv.igstAmount,
            taxAmount: inv.taxAmount,
            shippingCharges: inv.shippingCharges,
            packagingCharges: inv.packagingCharges,
            additionalCharges: inv.additionalCharges,
            roundOff: inv.roundOff,
            grandTotal: inv.grandTotal,
            paidAmount: inv.paidAmount,
            creditedAmount: (credited.rows[0] as { amount: string }).amount,
            balanceDue: inv.balanceDue,
            paymentMethod: null,
            referenceNumber: null,
            notes: inv.notes,
          },
          expiresAt: expiresAtIso,
        };
      }

      if (docType === 'QUOTATION') {
        const [qRow] = await tx
          .select({
            q: quotations,
            custPhone: customers.phone,
            custGstin: customers.gstin,
            custAddr: customers.billingAddress,
            custEmail: customers.email,
            custLogo: customers.logoUrl,
          })
          .from(quotations)
          .leftJoin(customers, eq(customers.id, quotations.customerId))
          .where(
            and(
              eq(quotations.id, tokenRow.documentId),
              eq(quotations.organizationId, tokenRow.organizationId),
              isNull(quotations.deletedAt),
            ),
          )
          .limit(1);
        if (!qRow) throw new NotFoundError('Quotation not found');

        const lines = await tx
          .select()
          .from(quotationItems)
          .where(
            and(
              eq(quotationItems.quotationId, qRow.q.id),
              eq(quotationItems.organizationId, tokenRow.organizationId),
            ),
          )
          .orderBy(asc(quotationItems.lineNo));

        return {
          documentType: 'QUOTATION',
          documentLabel: 'Quotation',
          documentNumber: qRow.q.quotationNumber,
          documentDate: qRow.q.quotationDate,
          dueDate: qRow.q.expiryDate,
          status: qRow.q.status,
          currencyCode: org.currency || 'INR',
          gstApplicable: qRow.q.gstApplicable,
          isInterState: qRow.q.isInterState,
          business: {
            ...businessInfo,
            gstin: gstinOn(qRow.q.gstApplicable),
            termsAndConditions: qRow.q.termsAndConditions || businessInfo.termsAndConditions,
          },
          customer: {
            name: qRow.q.customerNameSnapshot,
            phone: qRow.custPhone,
            gstin: qRow.custGstin,
            address: qRow.custAddr,
            placeOfSupply: qRow.q.placeOfSupply || org.state,
            email: qRow.custEmail,
            logoUrl: qRow.custLogo,
          },
          signatory: documentSignatory(qRow.q, settings),
          items: lines.map((it) => ({
            name: it.productNameSnapshot,
            sku: it.skuSnapshot,
            hsnSac: it.hsnSacSnapshot,
            unit: it.unitNameSnapshot,
            quantity: it.quantity,
            unitPrice: it.unitPrice,
            discountAmount: it.discountAmount,
            taxRate: it.taxRate,
            taxAmount: it.taxAmount,
            lineTotal: it.lineTotal,
          })),
          summary: {
            subtotal: qRow.q.subtotal,
            discountAmount: qRow.q.discountAmount,
            taxableAmount: qRow.q.subtotal,
            ...splitTax(qRow.q.taxAmount, qRow.q.isInterState),
            shippingCharges: '0.00',
            packagingCharges: '0.00',
            additionalCharges: '0.00',
            grandTotal: qRow.q.grandTotal,
            paidAmount: '0.00',
            balanceDue: '0.00',
            paymentMethod: null,
            referenceNumber: null,
            notes: qRow.q.notes,
          },
          expiresAt: expiresAtIso,
        };
      }

      if (docType === 'SALES_ORDER') {
        const [soRow] = await tx
          .select({
            so: salesOrders,
            custPhone: customers.phone,
            custGstin: customers.gstin,
            custAddr: customers.billingAddress,
          })
          .from(salesOrders)
          .leftJoin(customers, eq(customers.id, salesOrders.customerId))
          .where(
            and(
              eq(salesOrders.id, tokenRow.documentId),
              eq(salesOrders.organizationId, tokenRow.organizationId),
              isNull(salesOrders.deletedAt),
            ),
          )
          .limit(1);
        if (!soRow) throw new NotFoundError('Sales order not found');

        const lines = await tx
          .select()
          .from(salesOrderItems)
          .where(
            and(
              eq(salesOrderItems.salesOrderId, soRow.so.id),
              eq(salesOrderItems.organizationId, tokenRow.organizationId),
            ),
          )
          .orderBy(asc(salesOrderItems.lineNo));

        const orderHasGst = Number(soRow.so.taxAmount) > 0;
        const orderIsInterState =
          orderHasGst &&
          Boolean(org.state && soRow.so.placeOfSupply) &&
          org.state!.trim().toLowerCase() !== soRow.so.placeOfSupply!.trim().toLowerCase();

        return {
          documentType: 'SALES_ORDER',
          documentLabel: 'Sales order',
          documentNumber: soRow.so.orderNumber,
          documentDate: soRow.so.orderDate,
          dueDate: soRow.so.expectedDeliveryDate,
          status: soRow.so.status,
          currencyCode: org.currency || 'INR',
          gstApplicable: orderHasGst,
          isInterState: orderIsInterState,
          business: { ...businessInfo, gstin: gstinOn(orderHasGst) },
          customer: {
            name: soRow.so.customerNameSnapshot,
            phone: soRow.custPhone,
            gstin: soRow.custGstin,
            address: soRow.custAddr,
            placeOfSupply: soRow.so.placeOfSupply || org.state,
          },
          items: lines.map((it) => {
            const gross = dec(it.quantity).times(dec(it.unitPrice));
            const discount = gross.times(dec(it.discountPercent)).div(100);
            return {
              name: it.productNameSnapshot,
              sku: it.skuSnapshot,
              hsnSac: null,
              unit: it.unitNameSnapshot,
              quantity: it.quantity,
              unitPrice: it.unitPrice,
              discountAmount: round2(discount),
              taxRate: orderHasGst ? it.taxRate : '0',
              // The line total is the value after discount with the GST on top.
              taxAmount: orderHasGst
                ? round2(dec(it.lineTotal).minus(dec(round2(gross.minus(discount)))))
                : '0.00',
              lineTotal: it.lineTotal,
            };
          }),
          summary: {
            subtotal: soRow.so.subtotal,
            discountAmount: soRow.so.discountAmount,
            taxableAmount: soRow.so.subtotal,
            ...splitTax(soRow.so.taxAmount, orderIsInterState),
            shippingCharges: '0.00',
            packagingCharges: '0.00',
            additionalCharges: '0.00',
            grandTotal: soRow.so.grandTotal,
            paidAmount: '0.00',
            balanceDue: '0.00',
            paymentMethod: null,
            referenceNumber: null,
            notes: soRow.so.notes,
          },
          expiresAt: expiresAtIso,
        };
      }

      if (docType === 'CREDIT_NOTE') {
        const [cnRow] = await tx
          .select({
            cn: creditNotes,
            invNumber: salesInvoices.invoiceNumber,
            custName: salesInvoices.customerNameSnapshot,
            custPhone: salesInvoices.customerPhoneSnapshot,
            custGstin: salesInvoices.customerGstinSnapshot,
            custAddr: salesInvoices.billingAddressSnapshot,
            placeOfSupply: salesInvoices.placeOfSupply,
            isInterState: salesInvoices.isInterState,
            gstApplicable: salesInvoices.gstApplicable,
            currencyCode: salesInvoices.currencyCode,
            sellerGstin: salesInvoices.sellerGstinSnapshot,
            retReason: salesReturns.reason,
            retSubtotal: salesReturns.subtotal,
            retCgst: salesReturns.cgstAmount,
            retSgst: salesReturns.sgstAmount,
            retIgst: salesReturns.igstAmount,
            retTax: salesReturns.taxAmount,
          })
          .from(creditNotes)
          .innerJoin(salesInvoices, eq(salesInvoices.id, creditNotes.salesInvoiceId))
          .innerJoin(salesReturns, eq(salesReturns.id, creditNotes.salesReturnId))
          .where(
            and(
              eq(creditNotes.id, tokenRow.documentId),
              eq(creditNotes.organizationId, tokenRow.organizationId),
              isNull(creditNotes.deletedAt),
            ),
          )
          .limit(1);
        if (!cnRow) throw new NotFoundError('Credit note not found');

        const retLines = await tx
          .select({
            retItem: salesReturnItems,
            name: salesInvoiceItems.productNameSnapshot,
            sku: salesInvoiceItems.skuSnapshot,
            hsn: salesInvoiceItems.hsnSacSnapshot,
            unit: salesInvoiceItems.unitNameSnapshot,
            taxRate: salesInvoiceItems.taxRate,
          })
          .from(salesReturnItems)
          .innerJoin(salesInvoiceItems, eq(salesInvoiceItems.id, salesReturnItems.invoiceItemId))
          .where(
            and(
              eq(salesReturnItems.salesReturnId, cnRow.cn.salesReturnId),
              eq(salesReturnItems.organizationId, tokenRow.organizationId),
            ),
          );

        return {
          documentType: 'CREDIT_NOTE',
          documentLabel: 'Credit note',
          documentNumber: cnRow.cn.creditNoteNumber,
          documentDate: cnRow.cn.issueDate,
          dueDate: null,
          status: cnRow.cn.status,
          currencyCode: cnRow.currencyCode || org.currency || 'INR',
          gstApplicable: cnRow.gstApplicable,
          isInterState: cnRow.isInterState,
          business: { ...businessInfo, gstin: gstinOn(cnRow.gstApplicable, cnRow.sellerGstin) },
          customer: {
            name: cnRow.custName,
            phone: cnRow.custPhone,
            gstin: cnRow.custGstin,
            address: cnRow.custAddr,
            placeOfSupply: cnRow.placeOfSupply || org.state,
          },
          items: retLines.map((l) => ({
            name: l.name,
            sku: l.sku,
            hsnSac: l.hsn,
            unit: l.unit,
            quantity: l.retItem.quantity,
            unitPrice: l.retItem.unitPrice,
            discountAmount: '0.00',
            taxRate: l.taxRate,
            taxAmount: l.retItem.taxAmount,
            lineTotal: l.retItem.lineTotal,
          })),
          summary: {
            subtotal: cnRow.retSubtotal,
            discountAmount: '0.00',
            taxableAmount: cnRow.retSubtotal,
            cgstAmount: cnRow.retCgst,
            sgstAmount: cnRow.retSgst,
            igstAmount: cnRow.retIgst,
            taxAmount: cnRow.retTax,
            shippingCharges: '0.00',
            packagingCharges: '0.00',
            additionalCharges: '0.00',
            grandTotal: cnRow.cn.totalAmount,
            paidAmount: cnRow.cn.appliedAmount,
            balanceDue: cnRow.cn.remainingAmount,
            paymentMethod: null,
            referenceNumber: `Against bill ${cnRow.invNumber}`,
            notes: cnRow.retReason,
          },
          expiresAt: expiresAtIso,
        };
      }

      if (docType === 'SALES_RETURN') {
        const [srRow] = await tx
          .select({
            sr: salesReturns,
            invNumber: salesInvoices.invoiceNumber,
            custName: salesInvoices.customerNameSnapshot,
            custPhone: salesInvoices.customerPhoneSnapshot,
            custGstin: salesInvoices.customerGstinSnapshot,
            custAddr: salesInvoices.billingAddressSnapshot,
            placeOfSupply: salesInvoices.placeOfSupply,
            isInterState: salesInvoices.isInterState,
            gstApplicable: salesInvoices.gstApplicable,
            currencyCode: salesInvoices.currencyCode,
            sellerGstin: salesInvoices.sellerGstinSnapshot,
          })
          .from(salesReturns)
          .innerJoin(salesInvoices, eq(salesInvoices.id, salesReturns.salesInvoiceId))
          .where(
            and(
              eq(salesReturns.id, tokenRow.documentId),
              eq(salesReturns.organizationId, tokenRow.organizationId),
            ),
          )
          .limit(1);
        if (!srRow) throw new NotFoundError('Sales return not found');

        const retLines = await tx
          .select({
            retItem: salesReturnItems,
            name: salesInvoiceItems.productNameSnapshot,
            sku: salesInvoiceItems.skuSnapshot,
            hsn: salesInvoiceItems.hsnSacSnapshot,
            unit: salesInvoiceItems.unitNameSnapshot,
            taxRate: salesInvoiceItems.taxRate,
          })
          .from(salesReturnItems)
          .innerJoin(salesInvoiceItems, eq(salesInvoiceItems.id, salesReturnItems.invoiceItemId))
          .where(
            and(
              eq(salesReturnItems.salesReturnId, srRow.sr.id),
              eq(salesReturnItems.organizationId, tokenRow.organizationId),
            ),
          );

        return {
          documentType: 'SALES_RETURN',
          documentLabel: 'Sales return',
          documentNumber: srRow.sr.returnNumber,
          documentDate: srRow.sr.returnDate,
          dueDate: null,
          status: srRow.sr.status,
          currencyCode: srRow.currencyCode || org.currency || 'INR',
          gstApplicable: srRow.gstApplicable,
          isInterState: srRow.isInterState,
          business: { ...businessInfo, gstin: gstinOn(srRow.gstApplicable, srRow.sellerGstin) },
          customer: {
            name: srRow.custName,
            phone: srRow.custPhone,
            gstin: srRow.custGstin,
            address: srRow.custAddr,
            placeOfSupply: srRow.placeOfSupply || org.state,
          },
          items: retLines.map((l) => ({
            name: l.name,
            sku: l.sku,
            hsnSac: l.hsn,
            unit: l.unit,
            quantity: l.retItem.quantity,
            unitPrice: l.retItem.unitPrice,
            discountAmount: '0.00',
            taxRate: l.taxRate,
            taxAmount: l.retItem.taxAmount,
            lineTotal: l.retItem.lineTotal,
          })),
          summary: {
            subtotal: srRow.sr.subtotal,
            discountAmount: '0.00',
            taxableAmount: srRow.sr.subtotal,
            cgstAmount: srRow.sr.cgstAmount,
            sgstAmount: srRow.sr.sgstAmount,
            igstAmount: srRow.sr.igstAmount,
            taxAmount: srRow.sr.taxAmount,
            shippingCharges: '0.00',
            packagingCharges: '0.00',
            additionalCharges: '0.00',
            grandTotal: srRow.sr.totalAmount,
            paidAmount: '0.00',
            balanceDue: '0.00',
            paymentMethod: null,
            referenceNumber: `Against bill ${srRow.invNumber}`,
            notes: srRow.sr.reason,
          },
          expiresAt: expiresAtIso,
        };
      }

      // PAYMENT_RECEIPT
      const [payRow] = await tx
        .select({
          pay: payments,
          custName: customers.name,
          custPhone: customers.phone,
          custGstin: customers.gstin,
          custAddr: customers.billingAddress,
        })
        .from(payments)
        .leftJoin(customers, eq(customers.id, payments.customerId))
        .where(
          and(
            eq(payments.id, tokenRow.documentId),
            eq(payments.organizationId, tokenRow.organizationId),
            eq(payments.partyType, 'customer'),
            isNull(payments.deletedAt),
          ),
        )
        .limit(1);
      if (!payRow) throw new NotFoundError('Payment receipt not found');

      const allocs = await tx
        .select({
          invoiceNumber: salesInvoices.invoiceNumber,
          invoiceDate: salesInvoices.invoiceDate,
          allocatedAmount: paymentAllocations.allocatedAmount,
        })
        .from(paymentAllocations)
        .innerJoin(salesInvoices, eq(salesInvoices.id, paymentAllocations.salesInvoiceId))
        .where(
          and(
            eq(paymentAllocations.paymentId, payRow.pay.id),
            eq(paymentAllocations.organizationId, tokenRow.organizationId),
          ),
        );

      return {
        documentType: 'PAYMENT_RECEIPT',
        documentLabel:
          payRow.pay.direction === 'outgoing' ? 'Refund voucher' : 'Payment receipt',
        documentNumber: payRow.pay.paymentNumber,
        documentDate: payRow.pay.paymentDate,
        dueDate: null,
        status: payRow.pay.direction,
        currencyCode: org.currency || 'INR',
        gstApplicable: false,
        isInterState: false,
        business: businessInfo,
        customer: {
          name: payRow.custName || 'Walk-in customer',
          phone: payRow.custPhone,
          gstin: payRow.custGstin,
          address: payRow.custAddr,
          placeOfSupply: org.state,
        },
        items: allocs.map((a) => ({
          name: `Bill ${a.invoiceNumber}`,
          sku: a.invoiceDate,
          hsnSac: null,
          unit: 'INV',
          quantity: '1',
          unitPrice: a.allocatedAmount,
          discountAmount: '0.00',
          taxRate: '0',
          taxAmount: '0.00',
          lineTotal: a.allocatedAmount,
        })),
        summary: {
          subtotal: payRow.pay.amount,
          discountAmount: '0.00',
          taxableAmount: payRow.pay.amount,
          cgstAmount: '0.00',
          sgstAmount: '0.00',
          igstAmount: '0.00',
          taxAmount: '0.00',
          shippingCharges: '0.00',
          packagingCharges: '0.00',
          additionalCharges: '0.00',
          grandTotal: payRow.pay.amount,
          paidAmount: payRow.pay.amount,
          balanceDue: '0.00',
          paymentMethod: payRow.pay.paymentMethod,
          referenceNumber: payRow.pay.referenceNumber,
          notes: payRow.pay.notes,
        },
        expiresAt: expiresAtIso,
      };
    });
  }
}
