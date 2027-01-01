import type { SalesInvoice } from '../types/api';

/** Keep in step with resolveInvoiceLabel in backend/src/modules/documents/documentShare.service.ts. */
const NAMES: Record<string, string> = {
  pos_bill: 'Counter bill',
  proforma: 'Proforma invoice',
  dispatch_challan: 'Delivery challan',
  export_tax: 'Export invoice',
  export_proforma: 'Export proforma invoice',
  sales_adjustment: 'Sales adjustment',
};

/** What a sales document is called on screen and in messages. */
export function salesDocName(docType: string | undefined): string {
  return NAMES[docType ?? ''] ?? 'Invoice';
}

const LISTS: Record<string, { to: string; label: string }> = {
  pos_bill: { to: '/sales/pos', label: 'Counter sale' },
  proforma: { to: '/sales/proforma', label: 'All proforma invoices' },
  dispatch_challan: { to: '/sales/challans', label: 'All delivery challans' },
  export_tax: { to: '/sales/export', label: 'All export invoices' },
  export_proforma: { to: '/sales/export', label: 'All export invoices' },
  sales_adjustment: { to: '/sales/adjustments', label: 'All sales adjustments' },
};

/** The page a document of this kind is listed on. */
export function salesDocList(docType: string | undefined): { to: string; label: string } {
  return LISTS[docType ?? ''] ?? { to: '/sales/invoices', label: 'All invoices' };
}

/** The heading on the printed document. A plain invoice with GST on it is headed "Tax invoice". */
export function salesDocHeading({ docType, gstApplicable }: Pick<SalesInvoice, 'docType' | 'gstApplicable'>): string {
  const name = salesDocName(docType);
  return name === 'Invoice' && gstApplicable ? 'Tax invoice' : name;
}

/** The state to show. A finished proforma or challan is also "finalized", but nobody has to pay it. */
export function salesDocStatus({ status, balanceDue }: Pick<SalesInvoice, 'status' | 'balanceDue'>): string {
  return status === 'finalized' && Number(balanceDue) <= 0 ? 'open' : status;
}
