/** Mirrors the backend rule: every sales document type is guarded by its own feature. */
const FEATURE_BY_DOC_TYPE: Record<string, string> = {
  pos_bill: 'pos',
  proforma: 'proforma',
  export_proforma: 'proforma',
  dispatch_challan: 'delivery_challans',
};

export function salesDocPermission(
  docType: string | undefined,
  action: 'view' | 'create' | 'edit' | 'delete',
): string {
  return `${FEATURE_BY_DOC_TYPE[docType ?? ''] ?? 'invoices'}:${action}`;
}
