import { and, desc, eq, sql } from 'drizzle-orm';
import {
  approvalRequests,
  expenses,
  notifications,
  purchaseOrders,
  stockCounts,
  users,
} from '../../database/schema.js';
import type { AppDb, DatabaseProvider } from '../../providers/interfaces.js';
import { writeAuditLog } from '../../utils/audit.js';
import { assertNotPeriodLocked } from '../../utils/periodLock.js';
import { ConflictError, NotFoundError } from '../../utils/errors.js';
import { buildPaginatedResult } from '../../utils/pagination.js';
import { assertMayApprove } from './mayApprove.js';
import { StockCountService } from '../stockCounts/stockCount.service.js';

/** Approves or rejects what staff asked for, and carries out what was waiting. */
export class ApprovalService {
  private readonly stockCountService: StockCountService;

  constructor(private readonly dbProvider: DatabaseProvider) {
    this.stockCountService = new StockCountService(dbProvider);
  }

  /** The open request, locked, and only for somebody who may decide it. */
  private async openRequest(
    tx: AppDb,
    organizationId: string,
    userId: string,
    approvalId: string,
  ) {
    const [request] = await tx
      .select()
      .from(approvalRequests)
      .where(
        and(
          eq(approvalRequests.id, approvalId),
          eq(approvalRequests.organizationId, organizationId),
        ),
      )
      .limit(1)
      .for('update');
    if (!request) throw new NotFoundError('This request was not found');
    if (request.status !== 'pending') {
      throw new ConflictError(`This request was already ${request.status}`);
    }
    await assertMayApprove(tx, organizationId, userId, request.requestedBy);
    return request;
  }

  async listApprovals(
    organizationId: string,
    query: { page: number; limit: number; status?: string; requestType?: string },
  ) {
    return this.dbProvider.withTenant(organizationId, async (tx) => {
      const conditions = [eq(approvalRequests.organizationId, organizationId)];
      if (query.status && query.status !== 'all') {
        conditions.push(eq(approvalRequests.status, query.status));
      }
      if (query.requestType && query.requestType !== 'all') {
        conditions.push(eq(approvalRequests.entityType, query.requestType));
      }

      const whereClause = and(...conditions);
      const [{ count }] = await tx
        .select({ count: sql<number>`count(*)::int` })
        .from(approvalRequests)
        .where(whereClause);

      const rows = await tx
        .select({
          id: approvalRequests.id,
          requestType: approvalRequests.entityType,
          entityType: approvalRequests.entityType,
          entityId: approvalRequests.entityId,
          entityNumber: approvalRequests.referenceNumber,
          requestedAction: approvalRequests.requestedAction,
          requestedBy: approvalRequests.requestedBy,
          requestedByName: users.fullName,
          status: approvalRequests.status,
          reason: approvalRequests.reason,
          payload: approvalRequests.metadata,
          reviewedBy: approvalRequests.approverId,
          reviewNotes: approvalRequests.decisionNotes,
          reviewedAt: approvalRequests.decidedAt,
          createdAt: approvalRequests.submittedAt,
        })
        .from(approvalRequests)
        .innerJoin(users, eq(users.id, approvalRequests.requestedBy))
        .where(whereClause)
        .orderBy(desc(approvalRequests.submittedAt))
        .limit(query.limit)
        .offset((query.page - 1) * query.limit);

      return buildPaginatedResult(rows, count, query.page, query.limit);
    });
  }

  async approveRequest(
    organizationId: string,
    reviewerUserId: string,
    approvalId: string,
    reviewNotes?: string,
  ) {
    return this.dbProvider.withTenant(organizationId, async (tx) => {
      const reqRow = await this.openRequest(tx, organizationId, reviewerUserId, approvalId);

      let changed: Array<{ id: string }> | undefined;
      if (reqRow.entityType === 'stock_count') {
        await this.stockCountService.applyCountInTx(
          tx,
          organizationId,
          reviewerUserId,
          reqRow.entityId,
        );
      } else if (reqRow.entityType === 'purchase_order') {
        changed = await tx
          .update(purchaseOrders)
          .set({ status: 'approved', updatedAt: new Date() })
          .where(
            and(
              eq(purchaseOrders.id, reqRow.entityId),
              eq(purchaseOrders.organizationId, organizationId),
              eq(purchaseOrders.status, 'pending_approval'),
            ),
          )
          .returning({ id: purchaseOrders.id });
      } else if (reqRow.entityType === 'expense') {
        const [exp] = await tx
          .select({ day: expenses.expenseDate })
          .from(expenses)
          .where(and(eq(expenses.id, reqRow.entityId), eq(expenses.organizationId, organizationId)));
        if (exp) await assertNotPeriodLocked(tx, organizationId, exp.day);
        changed = await tx
          .update(expenses)
          .set({ status: 'approved', approvedBy: reviewerUserId, approvedAt: new Date(), updatedAt: new Date() })
          .where(
            and(
              eq(expenses.id, reqRow.entityId),
              eq(expenses.organizationId, organizationId),
              eq(expenses.status, 'pending_approval'),
            ),
          )
          .returning({ id: expenses.id });
      }
      if (changed?.length === 0) {
        throw new ConflictError('It was cancelled or paid in the meantime. Reject this request to close it');
      }

      const [updated] = await tx
        .update(approvalRequests)
        .set({
          status: 'approved',
          approverId: reviewerUserId,
          decisionNotes: reviewNotes || null,
          decidedAt: new Date(),
        })
        .where(and(eq(approvalRequests.organizationId, organizationId), eq(approvalRequests.id, approvalId)))
        .returning();

      await tx.insert(notifications).values({
        organizationId,
        userId: reqRow.requestedBy,
        eventType: 'approval_decision',
        title: `${reqRow.referenceNumber ?? 'Your request'} was approved`,
        message:
          reviewNotes ||
          (reqRow.requestedAction === 'large_discount'
            ? 'The discount is fine. You can finish the bill now.'
            : 'You can go on with it.'),
        entityType: reqRow.entityType,
        entityId: reqRow.entityId,
      });

      await writeAuditLog(tx, {
        organizationId,
        userId: reviewerUserId,
        action: 'approval.approved',
        entityType: 'approval_request',
        entityId: approvalId,
        metadata: { entityType: reqRow.entityType, targetEntityId: reqRow.entityId },
      });

      return updated;
    });
  }

  async rejectRequest(
    organizationId: string,
    reviewerUserId: string,
    approvalId: string,
    reviewNotes?: string,
  ) {
    return this.dbProvider.withTenant(organizationId, async (tx) => {
      const reqRow = await this.openRequest(tx, organizationId, reviewerUserId, approvalId);

      if (reqRow.entityType === 'stock_count') {
        await tx
          .update(stockCounts)
          .set({ status: 'draft', submittedAt: null, updatedAt: new Date() })
          .where(and(eq(stockCounts.organizationId, organizationId), eq(stockCounts.id, reqRow.entityId)));
      } else if (reqRow.entityType === 'purchase_order') {
        await tx
          .update(purchaseOrders)
          .set({ status: 'cancelled', updatedAt: new Date() })
          .where(and(eq(purchaseOrders.organizationId, organizationId), eq(purchaseOrders.id, reqRow.entityId),
              eq(purchaseOrders.status, 'pending_approval'),
            ));
      } else if (reqRow.entityType === 'expense') {
        await tx
          .update(expenses)
          .set({ status: 'cancelled', updatedAt: new Date() })
          .where(
            and(
              eq(expenses.organizationId, organizationId),
              eq(expenses.id, reqRow.entityId),
              eq(expenses.status, 'pending_approval'),
            ),
          );
      }

      const [updated] = await tx
        .update(approvalRequests)
        .set({
          status: 'rejected',
          approverId: reviewerUserId,
          decisionNotes: reviewNotes || 'Rejected',
          decidedAt: new Date(),
        })
        .where(and(eq(approvalRequests.organizationId, organizationId), eq(approvalRequests.id, approvalId)))
        .returning();

      await tx.insert(notifications).values({
        organizationId,
        userId: reqRow.requestedBy,
        eventType: 'approval_decision',
        title: `${reqRow.referenceNumber ?? 'Your request'} was rejected`,
        message: reviewNotes || 'No reason was given.',
        entityType: reqRow.entityType,
        entityId: reqRow.entityId,
      });

      await writeAuditLog(tx, {
        organizationId,
        userId: reviewerUserId,
        action: 'approval.rejected',
        entityType: 'approval_request',
        entityId: approvalId,
        metadata: { entityType: reqRow.entityType, targetEntityId: reqRow.entityId },
      });

      return updated;
    });
  }
}
