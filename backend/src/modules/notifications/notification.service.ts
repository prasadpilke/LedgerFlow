import { sql, type SQL } from 'drizzle-orm';
import type { AppDb, DatabaseProvider } from '../../providers/interfaces.js';
import type { TenantContext } from '../../types/express.js';
import { NotFoundError } from '../../utils/errors.js';
import { liveSale, openPurchase, openSale } from '../../utils/ledger.js';
import { todayIsoDate } from '../../utils/money.js';
import { buildPaginatedResult } from '../../utils/pagination.js';
import { stockText } from '../../utils/stockUnits.js';
import type { PermissionCode } from '../organizations/constants.js';

/** Alerts that follow the books: shown while something is true and gone once it is not. */
const SHARED_ALERTS: Record<string, PermissionCode> = {
  overdue_receivable: 'payment_receipts:view',
  overdue_payable: 'payments_made:view',
  low_stock: 'stock:view',
  out_of_stock: 'stock:view',
  near_expiry: 'stock:view',
  expired_batch: 'stock:view',
  approval_request: 'approvals:edit',
  recurring_due: 'recurring_job_work:view',
};

/** The first alert comes 3 days (72 hours) before the expiry date, then a new one on each day that follows. */
const EXPIRY_NOTICE_DAYS = 3;
const REFRESH_EVERY_MS = 15 * 60 * 1000;

interface Alert {
  type: string;
  entityType: string;
  entityId: string;
  title: string;
  message: string;
  /** With a new stage an alert comes back as unread, although it is about the same thing. */
  stage?: string;
}

type Access = Pick<TenantContext, 'organizationId' | 'isOwner' | 'permissions'>;

/** Alerts for low stock, expiry dates, late bills, approvals and repeat invoices. The same alert is never made twice. */
export class NotificationService {
  private readonly refreshedAt = new Map<string, number>();

  constructor(private readonly dbProvider: DatabaseProvider) {}

  /** Own notices, and the shared ones this person's job covers. `n` is the alias of notifications. */
  private visible(access: Access, userId: string): SQL {
    const hidden = access.isOwner
      ? []
      : Object.entries(SHARED_ALERTS)
          .filter(([, permission]) => !access.permissions.has(permission))
          .map(([type]) => type);
    return sql`n.organization_id = ${access.organizationId}
      AND (n.user_id = ${userId} OR (n.user_id IS NULL
        ${hidden.length > 0 ? sql`AND n.event_type NOT IN (${sql.join(hidden.map((t) => sql`${t}`), sql`, `)})` : sql``}))`;
  }

  private read(userId: string): SQL {
    return sql`(n.is_read OR EXISTS (
      SELECT 1 FROM notification_reads nr WHERE nr.notification_id = n.id AND nr.user_id = ${userId}
    ))`;
  }

  async listNotifications(
    access: Access,
    userId: string,
    query: { page: number; limit: number; unreadOnly?: boolean; type?: string },
  ) {
    const { organizationId } = access;
    if (Date.now() - (this.refreshedAt.get(organizationId) ?? 0) > REFRESH_EVERY_MS) {
      await this.refreshOperationalAlerts(organizationId);
    }
    return this.dbProvider.withTenant(organizationId, async (tx) => {
      const mine = this.visible(access, userId);
      const where = sql`${mine}
        ${query.unreadOnly ? sql`AND NOT ${this.read(userId)}` : sql``}
        ${query.type && query.type !== 'all' ? sql`AND n.event_type = ${query.type}` : sql``}`;
      const counts = await tx.execute(sql`
        SELECT (SELECT COUNT(*)::int FROM notifications n WHERE ${where}) AS count,
               (SELECT COUNT(*)::int FROM notifications n WHERE ${mine} AND NOT ${this.read(userId)}) AS unread
      `);
      const { count, unread } = counts.rows[0] as { count: number; unread: number };
      const rows = await tx.execute(sql`
        SELECT n.id, n.event_type AS "eventType", n.title, n.message, n.entity_type AS "entityType",
               n.entity_id AS "entityId", ${this.read(userId)} AS "isRead", n.created_at AS "createdAt"
        FROM notifications n WHERE ${where}
        ORDER BY n.created_at DESC, n.id
        LIMIT ${query.limit} OFFSET ${(query.page - 1) * query.limit}
      `);
      return {
        ...buildPaginatedResult(rows.rows, count, query.page, query.limit),
        unreadCount: unread,
      };
    });
  }

  async markAsRead(access: Access, userId: string, notificationId: string) {
    const marked = await this.markRead(access, userId, sql`AND n.id = ${notificationId}`);
    if (marked === 0) throw new NotFoundError('Notification not found');
    return { id: notificationId, isRead: true };
  }

  async markAllAsRead(access: Access, userId: string) {
    await this.markRead(access, userId, sql``);
    return { markedAllRead: true };
  }

  /** Everyone has their own mark, so one person reading an alert does not hide it from the others. */
  private async markRead(access: Access, userId: string, which: SQL): Promise<number> {
    return this.dbProvider.withTenant(access.organizationId, async (tx) => {
      const found = await tx.execute(sql`
        SELECT n.id FROM notifications n WHERE ${this.visible(access, userId)} ${which}
      `);
      await tx.execute(sql`
        INSERT INTO notification_reads (notification_id, user_id, organization_id)
        SELECT n.id, ${userId}, n.organization_id
        FROM notifications n WHERE ${this.visible(access, userId)} ${which}
        ON CONFLICT DO NOTHING
      `);
      return found.rows.length;
    });
  }

  /** Brings the shared alerts in line with the books: new ones come, settled ones go. */
  async refreshOperationalAlerts(organizationId: string) {
    const generated = await this.dbProvider.withTenant(organizationId, async (tx) => {
      const alerts = await this.currentAlerts(tx, organizationId);
      const types = sql.join(
        Object.keys(SHARED_ALERTS).map((t) => sql`${t}`),
        sql`, `,
      );
      const before = await tx.execute(sql`
        SELECT id, dedupe_key, message FROM notifications
        WHERE organization_id = ${organizationId} AND user_id IS NULL AND event_type IN (${types})
        ORDER BY created_at DESC
      `);
      const current = new Map(
        alerts.map((a) => [[a.type, a.entityId, a.stage].filter(Boolean).join(':'), a]),
      );
      const gone: string[] = [];
      for (const row of before.rows as Array<{ id: string; dedupe_key: string; message: string }>) {
        const alert = current.get(row.dedupe_key);
        if (!alert) {
          gone.push(row.id);
          continue;
        }
        // Still true: the same alert stays, read or not, with today's numbers in it.
        current.delete(row.dedupe_key);
        if (alert.message !== row.message) {
          await tx.execute(sql`
            UPDATE notifications SET title = ${alert.title}, message = ${alert.message} WHERE id = ${row.id}
          `);
        }
      }
      if (gone.length > 0) {
        await tx.execute(sql`
          DELETE FROM notifications WHERE organization_id = ${organizationId}
            AND id IN (${sql.join(gone.map((id) => sql`${id}::uuid`), sql`, `)})
        `);
      }
      for (const [key, a] of current) {
        await tx.execute(sql`
          INSERT INTO notifications (organization_id, event_type, dedupe_key, title, message, entity_type, entity_id)
          VALUES (${organizationId}, ${a.type}, ${key}, ${a.title.slice(0, 200)}, ${a.message}, ${a.entityType}, ${a.entityId})
          ON CONFLICT DO NOTHING
        `);
      }
      return current.size;
    });
    this.refreshedAt.set(organizationId, Date.now());
    return { generated };
  }

  /** 31 Dec 2026, as people write it. */
  private day(iso: string) {
    return new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-IN', {
      day: 'numeric',
      month: 'short',
      year: 'numeric',
      timeZone: 'UTC',
    });
  }

  private async currentAlerts(tx: AppDb, organizationId: string): Promise<Alert[]> {
    const today = todayIsoDate();
    const rows = async <T>(query: SQL) => (await tx.execute(query)).rows as T[];
    const alerts: Alert[] = [];

    for (const b of await rows<{ id: string; number: string; name: string; due: string; left: string }>(sql`
      SELECT si.id, si.invoice_number AS number, si.customer_name_snapshot AS name, si.due_date::text AS due,
             CASE si.currency_code WHEN 'USD' THEN '$' ELSE '₹' END || to_char(si.balance_due, 'FM99,99,99,99,990.00') AS left
      FROM sales_invoices si
      WHERE si.organization_id = ${organizationId} AND ${openSale('si')} AND ${liveSale('si')} AND si.due_date < ${today}
    `)) {
      alerts.push({
        type: 'overdue_receivable',
        entityType: 'sales_invoice',
        entityId: b.id,
        title: `${b.name} has not paid ${b.number}`,
        message: `${b.left} was due on ${this.day(b.due)}`,
      });
    }

    for (const b of await rows<{ id: string; number: string; name: string; due: string; left: string }>(sql`
      SELECT p.id, p.purchase_number AS number, p.supplier_name_snapshot AS name, p.due_date::text AS due,
             '₹' || to_char(p.balance_due, 'FM99,99,99,99,990.00') AS left
      FROM purchases p
      WHERE p.organization_id = ${organizationId} AND ${openPurchase('p')} AND p.due_date < ${today}
    `)) {
      alerts.push({
        type: 'overdue_payable',
        entityType: 'purchase',
        entityId: b.id,
        title: `You have not paid ${b.name} for ${b.number}`,
        message: `${b.left} was due on ${this.day(b.due)}`,
      });
    }

    interface StockRow {
      id: string;
      name: string;
      quantity: string;
      unit: string;
      looseUnit: string | null;
      piecesPerUnit: number | null;
    }
    const unitColumns = sql`u.short_name AS unit, lu.short_name AS "looseUnit", p.pieces_per_unit AS "piecesPerUnit"`;
    const unitJoins = sql`INNER JOIN units u ON u.id = p.unit_id LEFT JOIN units lu ON lu.id = p.loose_unit_id`;

    // A reorder level of 0 means: do not warn.
    for (const p of await rows<StockRow & { level: string }>(sql`
      SELECT p.id, p.name, COALESCE(SUM(sb.quantity), 0)::text AS quantity, p.min_stock_level::text AS level,
             ${unitColumns}
      FROM products p ${unitJoins}
      LEFT JOIN stock_balances sb ON sb.product_id = p.id AND sb.warehouse_id IN (
        SELECT bi.inventory_id FROM business_inventories bi WHERE bi.business_id = ${organizationId}
      )
      WHERE p.organization_id = ${organizationId} AND p.status = 'active' AND NOT p.is_service
        AND p.min_stock_level > 0
      GROUP BY p.id, u.short_name, lu.short_name
      HAVING COALESCE(SUM(sb.quantity), 0) <= p.min_stock_level
    `)) {
      const empty = Number(p.quantity) <= 0;
      alerts.push({
        type: empty ? 'out_of_stock' : 'low_stock',
        entityType: 'product',
        entityId: p.id,
        title: empty ? `${p.name} is out of stock` : `${p.name} is running low`,
        message: empty
          ? 'Nothing is left. Order more to keep selling it.'
          : `${stockText(p.quantity, p)} left. You asked to be warned at ${stockText(p.level, p)}.`,
      });
    }

    for (const b of await rows<StockRow & { batch: string; expiry: string; daysLeft: number }>(sql`
      SELECT b.id, p.name, b.quantity_available::text AS quantity, b.batch_number AS batch,
             b.expiry_date::text AS expiry, b.expiry_date - ${today}::date AS "daysLeft", ${unitColumns}
      FROM product_batches b
      INNER JOIN products p ON p.id = b.product_id ${unitJoins}
      WHERE b.organization_id = ${organizationId} AND p.track_batches AND b.quantity_available > 0
        AND b.expiry_date <= (${today}::date + ${EXPIRY_NOTICE_DAYS}::int)
    `)) {
      const expired = b.daysLeft < 0;
      const when =
        b.daysLeft === 0
          ? 'today'
          : `in ${b.daysLeft * 24} hours (${b.daysLeft} ${b.daysLeft === 1 ? 'day' : 'days'})`;
      alerts.push({
        type: expired ? 'expired_batch' : 'near_expiry',
        entityType: 'product_batch',
        entityId: b.id,
        stage: expired ? undefined : String(b.daysLeft),
        title: expired ? `${b.name} has expired` : `${b.name} expires ${when}`,
        message: `${stockText(b.quantity, b)} in batch ${b.batch}, ${expired ? 'expired' : 'expires'} on ${this.day(b.expiry)}`,
      });
    }

    for (const r of await rows<{ id: string; number: string | null; who: string; reason: string | null }>(sql`
      SELECT a.id, a.reference_number AS number, u.full_name AS who, a.reason
      FROM approval_requests a INNER JOIN users u ON u.id = a.requested_by
      WHERE a.organization_id = ${organizationId} AND a.status = 'pending'
    `)) {
      alerts.push({
        type: 'approval_request',
        entityType: 'approval_request',
        entityId: r.id,
        title: `${r.who} asks for your approval${r.number ? `: ${r.number}` : ''}`,
        message: r.reason ?? 'Open Approvals to decide.',
      });
    }

    for (const s of await rows<{ id: string; name: string; due: string }>(sql`
      SELECT rs.id, rs.schedule_name AS name, rs.next_run_date::text AS due
      FROM recurring_schedules rs
      WHERE rs.organization_id = ${organizationId} AND rs.deleted_at IS NULL AND rs.status = 'active'
        AND rs.next_run_date <= ${today} AND (rs.end_date IS NULL OR rs.next_run_date <= rs.end_date)
    `)) {
      alerts.push({
        type: 'recurring_due',
        entityType: 'recurring_schedule',
        entityId: s.id,
        title: `A repeat invoice is due: ${s.name}`,
        message: `It was planned for ${this.day(s.due)}. Open Repeat invoices to make it.`,
      });
    }
    return alerts;
  }
}
