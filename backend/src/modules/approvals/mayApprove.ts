import { and, eq } from 'drizzle-orm';
import { approvalRequests } from '../../database/schema.js';
import type { AppDb } from '../../providers/interfaces.js';
import { ForbiddenError } from '../../utils/errors.js';
import { loadMemberAccess } from '../organizations/effectivePermissions.js';

/** Only people with the approval permission decide, and nobody but the owner on their own request. */
export async function assertMayApprove(
  tx: AppDb,
  organizationId: string,
  userId: string,
  requestedBy: string | null,
): Promise<void> {
  const access = await loadMemberAccess(tx, organizationId, userId);
  if (!access?.permissions.has('approvals:edit')) {
    throw new ForbiddenError('You may not approve this. Ask the owner or a manager');
  }
  if (requestedBy === userId && !access.isOwner) {
    throw new ForbiddenError('You asked for this yourself, so somebody else has to approve it');
  }
}

/** Answers the open request of a paper that was decided on its own page, cancelled or thrown away. */
export async function closeRequests(
  tx: AppDb,
  organizationId: string,
  entityId: string,
  userId: string,
  status: 'approved' | 'rejected' | 'cancelled',
  note: string | null = null,
): Promise<void> {
  await tx
    .update(approvalRequests)
    .set({ status, approverId: userId, decisionNotes: note, decidedAt: new Date() })
    .where(
      and(
        eq(approvalRequests.organizationId, organizationId),
        eq(approvalRequests.entityId, entityId),
        eq(approvalRequests.status, 'pending'),
      ),
    );
}
