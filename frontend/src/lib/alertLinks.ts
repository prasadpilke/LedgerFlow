const PAGES: Record<string, (id: string) => string> = {
  sales_invoice: (id) => `/sales/invoices/${id}`,
  purchase: (id) => `/purchases/${id}`,
  product: (id) => `/inventory/products/${id}`,
  product_batch: () => '/inventory/batches',
  approval_request: () => '/approvals',
  recurring_schedule: () => '/sales/auto-billing',
};

/** The page an alert is about, or null for news such as the answer to a request. */
export function alertLink(alert: { entityType: string | null; entityId: string | null }): string | null {
  return (alert.entityId && PAGES[alert.entityType ?? '']?.(alert.entityId)) || null;
}
