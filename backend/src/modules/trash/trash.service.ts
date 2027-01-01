import { and, eq, sql } from 'drizzle-orm';
import { salesInvoices } from '../../database/schema.js';
import type { DatabaseProvider } from '../../providers/interfaces.js';
import { writeAuditLog } from '../../utils/audit.js';
import { BadRequestError, ConflictError, NotFoundError } from '../../utils/errors.js';
import { closeRequests } from '../approvals/mayApprove.js';
import type { PermissionCode } from '../organizations/constants.js';
import { salesDocPermission } from '../sales/docTypeAccess.js';
import { assertNotPeriodLocked } from '../../utils/periodLock.js';
import { recountOrder, relinkSources, reopenSources } from '../sales/sourceDocs.js';

export type SoftDeletableEntity =
  | 'sales_invoice'
  | 'purchase'
  | 'expense'
  | 'quotation'
  | 'sales_order'
  | 'purchase_order'
  | 'job_work_order'
  | 'journal_voucher';

interface EntityMeta {
  table: string;
  label: string;
  numCol: string;
  partyCol: string;
  dateCol: string;
  amountCol: string;
}

const ENTITY_MAP: Record<SoftDeletableEntity, EntityMeta> = {
  sales_invoice: {
    table: 'sales_invoices',
    label: 'Sales Document',
    numCol: 'invoice_number',
    partyCol: 'customer_name_snapshot',
    dateCol: 'invoice_date',
    amountCol: 'grand_total',
  },
  purchase: {
    table: 'purchases',
    label: 'Purchase Bill',
    numCol: 'purchase_number',
    partyCol: 'supplier_name_snapshot',
    dateCol: 'purchase_date',
    amountCol: 'grand_total',
  },
  expense: {
    table: 'expenses',
    label: 'Expense',
    numCol: 'expense_number',
    partyCol: 'vendor_payee',
    dateCol: 'expense_date',
    amountCol: 'amount',
  },
  quotation: {
    table: 'quotations',
    label: 'Quotation',
    numCol: 'quotation_number',
    partyCol: 'customer_name_snapshot',
    dateCol: 'quotation_date',
    amountCol: 'grand_total',
  },
  sales_order: {
    table: 'sales_orders',
    label: 'Sales Order',
    numCol: 'order_number',
    partyCol: 'customer_name_snapshot',
    dateCol: 'order_date',
    amountCol: 'grand_total',
  },
  purchase_order: {
    table: 'purchase_orders',
    label: 'Purchase Order',
    numCol: 'po_number',
    partyCol: 'supplier_name_snapshot',
    dateCol: 'order_date',
    amountCol: 'grand_total',
  },
  job_work_order: {
    table: 'job_work_orders',
    label: 'Job Work Order',
    numCol: 'job_number',
    partyCol: 'party_name_snapshot',
    dateCol: 'issue_date',
    amountCol: 'total_value',
  },
  journal_voucher: {
    table: 'journal_vouchers',
    label: 'Journal Voucher',
    numCol: 'voucher_number',
    partyCol: 'narration',
    dateCol: 'voucher_date',
    amountCol: 'total_debit',
  },
};

/**
 * A finished paper moved stock, dues or money. Throwing it away would leave those changed, so it
 * has to be cancelled first. Kinds that are not named here can always go to the trash.
 */
const CAN_BE_TRASHED: Partial<Record<SoftDeletableEntity, string[]>> = {
  sales_invoice: ['draft', 'cancelled'],
  purchase: ['draft', 'cancelled'],
  expense: ['draft', 'cancelled'],
  sales_order: ['draft', 'confirmed', 'cancelled'],
  purchase_order: ['draft', 'pending_approval', 'approved', 'ordered', 'cancelled'],
  quotation: ['draft', 'sent', 'accepted', 'rejected', 'expired'],
};

/** Puts records in the trash and brings them back. Nothing is removed for good here. */
export class TrashService {
  constructor(private readonly dbProvider: DatabaseProvider) {}

  async listTrash(organizationId: string, entityType?: SoftDeletableEntity) {
    return this.dbProvider.withTenant(organizationId, async (tx) => {
      const types = entityType
        ? [entityType]
        : (Object.keys(ENTITY_MAP) as SoftDeletableEntity[]);

      const items: Array<{
        entityType: SoftDeletableEntity;
        entityLabel: string;
        id: string;
        documentNumber: string;
        partyOrDescription: string;
        documentDate: string;
        amount: string;
        status: string;
        deletedAt: string;
      }> = [];

      for (const t of types) {
        const meta = ENTITY_MAP[t];
        const res = await tx.execute(sql`
          SELECT
            id,
            ${sql.raw(meta.numCol)}::text AS doc_num,
            COALESCE(${sql.raw(meta.partyCol)}::text, '-') AS party,
            ${sql.raw(meta.dateCol)}::text AS doc_date,
            COALESCE(${sql.raw(meta.amountCol)}, 0)::numeric(14,2)::text AS amount,
            COALESCE(status::text, 'deleted') AS status,
            deleted_at::text AS deleted_at
          FROM ${sql.raw(meta.table)}
          WHERE organization_id = ${organizationId}
            AND deleted_at IS NOT NULL
          ORDER BY deleted_at DESC
          LIMIT 100
        `);
        for (const r of res.rows) {
          items.push({
            entityType: t,
            entityLabel: meta.label,
            id: String(r.id),
            documentNumber: String(r.doc_num),
            partyOrDescription: String(r.party),
            documentDate: String(r.doc_date),
            amount: String(r.amount),
            status: String(r.status),
            deletedAt: String(r.deleted_at),
          });
        }
      }

      items.sort((a, b) => (a.deletedAt < b.deletedAt ? 1 : -1));
      return { items };
    });
  }

  /** Permission a staff member needs to move this record to Trash. */
  async deletePermission(
    organizationId: string,
    entityType: SoftDeletableEntity,
    entityId: string,
  ): Promise<PermissionCode> {
    const kind = await this.dbProvider.withTenant(organizationId, async (tx) => {
      if (entityType !== 'sales_invoice') return '';
      const res = await tx.execute(sql`
        SELECT doc_type AS kind FROM sales_invoices
        WHERE id = ${entityId} AND organization_id = ${organizationId}
      `);
      if (!res.rows[0]) throw new NotFoundError(`${ENTITY_MAP[entityType].label} not found`);
      return String(res.rows[0].kind);
    });

    switch (entityType) {
      case 'sales_invoice':
        return salesDocPermission(kind, 'delete');
      case 'purchase':
        return 'purchase_bills:delete';
      case 'expense':
        return 'expenses:delete';
      case 'quotation':
        return 'quotations:edit';
      case 'sales_order':
        return 'sales_orders:edit';
      case 'purchase_order':
        return 'purchase_orders:edit';
      case 'job_work_order':
        return 'recurring_job_work:edit';
      case 'journal_voucher':
        return 'books:create';
    }
  }

  async softDelete(
    organizationId: string,
    userId: string,
    entityType: SoftDeletableEntity,
    entityId: string,
  ) {
    const meta = ENTITY_MAP[entityType];
    if (!meta) throw new BadRequestError('Unsupported entity type for deletion');

    return this.dbProvider.withTenant(organizationId, async (tx) => {
      const found = await tx.execute(sql`
        SELECT id, ${sql.raw(meta.numCol)}::text AS doc_num, ${sql.raw(meta.dateCol)}::text AS doc_date, status, deleted_at
        FROM ${sql.raw(meta.table)}
        WHERE id = ${entityId}
          AND organization_id = ${organizationId}
        LIMIT 1
      `);
      const row = found.rows[0] as
        | { id: string; doc_num: string; doc_date: string; status: string; deleted_at: string | null }
        | undefined;
      if (!row) throw new NotFoundError(`${meta.label} not found`);
      if (row.deleted_at) throw new BadRequestError(`${meta.label} is already in Trash`);
      const allowed = CAN_BE_TRASHED[entityType];
      if (allowed && !allowed.includes(row.status)) {
        throw new ConflictError(
          `${row.doc_num} already changed stock, dues or money. Cancel it first, then it can go to Trash`,
        );
      }

      await assertNotPeriodLocked(tx, organizationId, row.doc_date);

      await tx.execute(sql`
        UPDATE ${sql.raw(meta.table)}
        SET deleted_at = NOW()
        WHERE id = ${entityId}
          AND organization_id = ${organizationId}
      `);
      await closeRequests(tx, organizationId, entityId, userId, 'cancelled', 'It was moved to Trash');
      if (entityType === 'sales_invoice') {
        // What the draft was made from can be billed again.
        const [draft] = await tx
          .select()
          .from(salesInvoices)
          .where(and(eq(salesInvoices.id, entityId), eq(salesInvoices.organizationId, organizationId)));
        await reopenSources(tx, organizationId, draft);
      }

      await writeAuditLog(tx, {
        organizationId,
        userId,
        action: `${entityType}.soft_deleted`,
        entityType,
        entityId,
        metadata: { documentNumber: row.doc_num },
      });

      return { entityType, entityId, deleted: true };
    });
  }

  async restore(
    organizationId: string,
    userId: string,
    entityType: SoftDeletableEntity,
    entityId: string,
  ) {
    const meta = ENTITY_MAP[entityType];
    if (!meta) throw new BadRequestError('Unsupported entity type for restore');

    return this.dbProvider.withTenant(organizationId, async (tx) => {
      const found = await tx.execute(sql`
        SELECT id, ${sql.raw(meta.numCol)}::text AS doc_num, ${sql.raw(meta.dateCol)}::text AS doc_date, deleted_at
        FROM ${sql.raw(meta.table)}
        WHERE id = ${entityId}
          AND organization_id = ${organizationId}
        LIMIT 1
      `);
      const row = found.rows[0] as
        | { id: string; doc_num: string; doc_date: string; deleted_at: string | null }
        | undefined;
      if (!row) throw new NotFoundError(`${meta.label} not found`);
      if (!row.deleted_at) throw new BadRequestError(`${meta.label} is not deleted`);

      await assertNotPeriodLocked(tx, organizationId, row.doc_date);

      await tx.execute(sql`
        UPDATE ${sql.raw(meta.table)}
        SET deleted_at = NULL
        WHERE id = ${entityId}
          AND organization_id = ${organizationId}
      `);
      if (entityType === 'sales_invoice') {
        const [draft] = await tx
          .select()
          .from(salesInvoices)
          .where(and(eq(salesInvoices.id, entityId), eq(salesInvoices.organizationId, organizationId)));
        if (draft.salesOrderId) await recountOrder(tx, organizationId, draft.salesOrderId);
        await relinkSources(tx, organizationId, draft);
      }

      await writeAuditLog(tx, {
        organizationId,
        userId,
        action: `${entityType}.restored`,
        entityType,
        entityId,
        metadata: { documentNumber: row.doc_num },
      });

      return { entityType, entityId, restored: true };
    });
  }
}
