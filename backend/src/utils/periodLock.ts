import { eq } from 'drizzle-orm';
import { organizationSettings } from '../database/schema.js';
import type { AppDb } from '../providers/interfaces.js';
import { ConflictError } from './errors.js';

/**
 * Blocks creating, updating, or deleting financial transactions dated on or before
 * the organization's configured `period_lock_date`.
 */
export async function assertNotPeriodLocked(
  tx: AppDb,
  organizationId: string,
  transactionDate: string | Date,
): Promise<void> {
  const [settings] = await tx
    .select({ periodLockDate: organizationSettings.periodLockDate })
    .from(organizationSettings)
    .where(eq(organizationSettings.organizationId, organizationId))
    .limit(1);

  if (!settings?.periodLockDate) return;

  const txIso =
    typeof transactionDate === 'string'
      ? transactionDate.slice(0, 10)
      : transactionDate.toISOString().slice(0, 10);
  const lockIso = String(settings.periodLockDate).slice(0, 10);

  if (txIso <= lockIso) {
    throw new ConflictError(
      `The books are locked up to ${lockIso.split('-').reverse().join('/')}. Use a later date, or ask the owner to take the lock off.`,
    );
  }
}

/** An opening balance belongs to every period, so it stays as it is once a period is closed. */
export async function assertOpeningMayChange(tx: AppDb, organizationId: string): Promise<void> {
  const [settings] = await tx
    .select({ lock: organizationSettings.periodLockDate })
    .from(organizationSettings)
    .where(eq(organizationSettings.organizationId, organizationId))
    .limit(1);
  if (settings?.lock) {
    throw new ConflictError(
      `The books are locked up to ${String(settings.lock).slice(0, 10)}, so an opening balance cannot change. Enter the difference as a journal voucher`,
    );
  }
}
