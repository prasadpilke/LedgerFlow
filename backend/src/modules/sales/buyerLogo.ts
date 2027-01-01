import { and, eq } from 'drizzle-orm';
import { customers, type salesInvoices } from '../../database/schema.js';
import type { AppDb } from '../../providers/interfaces.js';

/** The buyer's logo on a bill: the one it was made with, or the one that was added to the buyer later. */
export async function buyerLogo(
  tx: AppDb,
  invoice: Pick<typeof salesInvoices.$inferSelect, 'organizationId' | 'customerId' | 'customerLogoUrl'>,
): Promise<string | null> {
  if (invoice.customerLogoUrl || !invoice.customerId) return invoice.customerLogoUrl;
  const [buyer] = await tx
    .select({ logoUrl: customers.logoUrl })
    .from(customers)
    .where(and(eq(customers.id, invoice.customerId), eq(customers.organizationId, invoice.organizationId)))
    .limit(1);
  return buyer?.logoUrl ?? null;
}
