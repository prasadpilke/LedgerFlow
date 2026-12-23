import type { Request } from 'express';
import { ForbiddenError } from '../../utils/errors.js';
import type { PermissionAction, PermissionCode } from '../organizations/constants.js';
import type { SalesDocType } from './sales.service.js';

const FEATURE_BY_DOC_TYPE = {
  tax_invoice: 'invoices',
  export_tax: 'invoices',
  sales_adjustment: 'invoices',
  pos_bill: 'pos',
  proforma: 'proforma',
  export_proforma: 'proforma',
  dispatch_challan: 'delivery_challans',
} as const satisfies Record<SalesDocType, string>;

export const SALES_DOC_TYPES = Object.keys(FEATURE_BY_DOC_TYPE) as [SalesDocType, ...SalesDocType[]];

/** All sales documents share one table, so the permission depends on the document type. */
export function salesDocPermission(docType: string, action: PermissionAction): PermissionCode {
  return `${FEATURE_BY_DOC_TYPE[docType as SalesDocType] ?? 'invoices'}:${action}`;
}

export function salesDocPermissions(action: PermissionAction): PermissionCode[] {
  return Array.from(new Set(SALES_DOC_TYPES.map((t) => salesDocPermission(t, action))));
}

export function canAccessSalesDoc(req: Request, docType: string, action: PermissionAction): boolean {
  return (
    req.tenant!.isOwner || req.tenant!.permissions.has(salesDocPermission(docType, action))
  );
}

export function assertSalesDocAccess(req: Request, docType: string, ...anyOf: PermissionAction[]) {
  if (!anyOf.some((action) => canAccessSalesDoc(req, docType, action))) {
    throw new ForbiddenError('Insufficient permissions to perform this action');
  }
}
