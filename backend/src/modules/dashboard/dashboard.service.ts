import { sql, type SQL } from 'drizzle-orm';
import {
  duesTotals,
  expenseFlow,
  livePurchase,
  liveSale,
  openSale,
  purchaseFlow,
  salesFlow,
  salesLines,
  stockWorth,
} from '../../utils/ledger.js';
import type { DatabaseProvider } from '../../providers/interfaces.js';
import { dec, round2, isoDaysAfter, todayIsoDate } from '../../utils/money.js';
import type { PermissionCode } from '../organizations/constants.js';
import { SALES_DOC_TYPES, salesDocPermission } from '../sales/docTypeAccess.js';

export type DatePreset =
  | 'today'
  | 'yesterday'
  | 'last_7_days'
  | 'last_30_days'
  | 'this_month'
  | 'prev_month'
  | 'current_fy'
  | 'custom';

export function resolveDateRange(params?: {
  preset?: DatePreset;
  fromDate?: string;
  toDate?: string;
  fyStartMonth?: number;
}): { fromDate: string; toDate: string } {
  const today = todayIsoDate();
  if (params?.fromDate && params?.toDate) {
    return { fromDate: params.fromDate, toDate: params.toDate };
  }

  const now = new Date(`${today}T00:00:00Z`);
  const fmt = (d: Date) => d.toISOString().slice(0, 10);

  switch (params?.preset) {
    case 'today':
      return { fromDate: today, toDate: today };
    case 'yesterday':
      return { fromDate: isoDaysAfter(-1), toDate: isoDaysAfter(-1) };
    case 'last_7_days':
      return { fromDate: isoDaysAfter(-6), toDate: today };
    case 'last_30_days':
      return { fromDate: isoDaysAfter(-29), toDate: today };
    case 'prev_month': {
      const firstThisMonth = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
      const lastPrevMonth = new Date(firstThisMonth.getTime() - 86400000);
      const firstPrevMonth = new Date(
        Date.UTC(lastPrevMonth.getUTCFullYear(), lastPrevMonth.getUTCMonth(), 1),
      );
      return { fromDate: fmt(firstPrevMonth), toDate: fmt(lastPrevMonth) };
    }
    case 'current_fy': {
      const fyMonth = params?.fyStartMonth ?? 4;
      const year = now.getUTCMonth() + 1 >= fyMonth ? now.getUTCFullYear() : now.getUTCFullYear() - 1;
      const fyStart = new Date(Date.UTC(year, fyMonth - 1, 1));
      return { fromDate: fmt(fyStart), toDate: today };
    }
    case 'this_month':
    default:
      return {
        fromDate: params?.fromDate || `${today.slice(0, 7)}-01`,
        toDate: params?.toDate || today,
      };
  }
}

export interface DashboardScope {
  canViewFinancials: boolean;
  canViewSales: boolean;
  canViewPurchases: boolean;
  canViewExpenses: boolean;
  canViewApprovals: boolean;
  canViewCustomers: boolean;
  canViewSuppliers: boolean;
}

const FULL_SCOPE: DashboardScope = {
  canViewFinancials: true,
  canViewSales: true,
  canViewPurchases: true,
  canViewExpenses: true,
  canViewApprovals: true,
  canViewCustomers: true,
  canViewSuppliers: true,
};

/**
 * The numbers and charts of the Today page, and the search over everything. Each person only gets what they may
 * see.
 */
export class DashboardService {
  constructor(private readonly dbProvider: DatabaseProvider) {}

  async getSummary(
    organizationId: string,
    params?: { preset?: DatePreset; fromDate?: string; toDate?: string },
    scope: DashboardScope = FULL_SCOPE,
  ) {
    return this.dbProvider.withTenant(organizationId, async (tx) => {
      const today = todayIsoDate();
      const orgRes = await tx.execute(sql`
        SELECT financial_year_start_month FROM organizations WHERE id = ${organizationId} LIMIT 1
      `);
      const fyStartMonth = Number(
        (orgRes.rows[0] as { financial_year_start_month?: number } | undefined)
          ?.financial_year_start_month ?? 4,
      );
      const { fromDate: rangeFrom, toDate: rangeTo } = resolveDateRange({
        ...params,
        fyStartMonth,
      });

      const period = { from: rangeFrom, to: rangeTo };
      const metricsRes = await tx.execute(sql`
        SELECT
          (SELECT COALESCE(SUM(f.gross), 0) FROM ${salesFlow(organizationId, { from: today, to: today })} f)::numeric(14,2) AS today_sales,
          s.gross AS range_sales, s.net AS net_revenue, s.cost AS cogs,
          (SELECT COALESCE(SUM(CASE WHEN direction = 'incoming' THEN amount ELSE -amount END), 0) FROM payments
            WHERE organization_id = ${organizationId} AND deleted_at IS NULL AND party_type = 'customer'
              AND payment_date >= ${rangeFrom} AND payment_date <= ${rangeTo})::numeric(14,2) AS collected,
          (SELECT COALESCE(SUM(f.gross), 0) FROM ${purchaseFlow(organizationId, { from: today, to: today })} f)::numeric(14,2) AS today_purchases,
          (SELECT COALESCE(SUM(f.gross), 0) FROM ${purchaseFlow(organizationId, period)} f)::numeric(14,2) AS range_purchases,
          (SELECT COALESCE(SUM(f.net), 0) FROM ${expenseFlow(organizationId, period)} f)::numeric(14,2) AS range_expenses,
          (SELECT COUNT(*)::int FROM products WHERE organization_id = ${organizationId} AND deleted_at IS NULL AND status = 'active') AS total_products,
          (SELECT COUNT(*)::int FROM customers WHERE organization_id = ${organizationId} AND deleted_at IS NULL AND status = 'active') AS total_customers,
          (SELECT COUNT(*)::int FROM suppliers WHERE organization_id = ${organizationId} AND deleted_at IS NULL AND status = 'active') AS total_suppliers,
          (SELECT COUNT(*)::int FROM approval_requests WHERE organization_id = ${organizationId} AND status = 'pending') AS pending_approvals,
          (SELECT COUNT(*)::int FROM sales_invoices si WHERE si.organization_id = ${organizationId} AND ${openSale('si')} AND si.due_date < ${today}) AS overdue_receivables,
          (SELECT COUNT(*)::int FROM product_batches WHERE organization_id = ${organizationId} AND product_id IN (SELECT id FROM products WHERE track_batches) AND quantity_available > 0 AND expiry_date IS NOT NULL AND expiry_date <= (${today}::date + INTERVAL '30 days')::date) AS near_expiry_count,
          (SELECT d.owed FROM ${duesTotals(organizationId, 'customers')} d) AS outstanding_receivables,
          (SELECT d.owed FROM ${duesTotals(organizationId, 'suppliers')} d) AS outstanding_payables
        FROM (
          SELECT COALESCE(SUM(f.gross), 0)::numeric(14,2) AS gross, COALESCE(SUM(f.net), 0)::numeric(14,2) AS net,
                 COALESCE(SUM(f.cost), 0)::numeric(14,2) AS cost
          FROM ${salesFlow(organizationId, period)} f
        ) s
      `);

      // A reorder level of 0 means: do not warn.
      const stockRes = await tx.execute(sql`
        SELECT COALESCE(SUM(s.worth), 0)::numeric(14,2) AS stock_value,
               COUNT(*) FILTER (WHERE s.active AND s.level > 0 AND s.qty <= s.level)::int AS low_stock_count,
               COUNT(*) FILTER (WHERE s.active AND s.qty <= 0)::int AS out_of_stock_count
        FROM (
          SELECT p.min_stock_level AS level, p.status = 'active' AND p.deleted_at IS NULL AND NOT p.is_service AS active,
                 COALESCE(SUM(sb.quantity), 0) AS qty, COALESCE(SUM(${stockWorth('sb', 'p')}), 0) AS worth
          FROM products p
          LEFT JOIN stock_balances sb ON sb.product_id = p.id AND sb.organization_id = p.organization_id
          WHERE p.organization_id = ${organizationId}
          GROUP BY p.id
        ) s
      `);

      const metrics = metricsRes.rows[0] as Record<string, string | number>;
      const stock = stockRes.rows[0] as {
        stock_value: string;
        low_stock_count: number;
        out_of_stock_count: number;
      };
      const rangeExpenses = String(metrics.range_expenses);
      const grossProfit = dec(metrics.net_revenue).minus(dec(metrics.cogs));
      const estimatedOperatingProfit = grossProfit.minus(dec(rangeExpenses));

      return {
        todaySales: scope.canViewSales ? String(metrics.today_sales) : null,
        monthlySales: scope.canViewSales ? String(metrics.range_sales) : null,
        monthlyCollected: scope.canViewSales ? String(metrics.collected) : null,
        rangeNetRevenue: scope.canViewFinancials ? String(metrics.net_revenue) : null,
        rangeCogs: scope.canViewFinancials ? String(metrics.cogs) : null,
        grossProfit: scope.canViewFinancials ? round2(grossProfit) : null,
        rangeExpenses: scope.canViewExpenses ? rangeExpenses : null,
        estimatedOperatingProfit: scope.canViewFinancials ? round2(estimatedOperatingProfit) : null,
        todayPurchases: scope.canViewPurchases ? String(metrics.today_purchases) : null,
        rangePurchases: scope.canViewPurchases ? String(metrics.range_purchases) : null,
        totalProducts: Number(metrics.total_products),
        totalCustomers: scope.canViewCustomers ? Number(metrics.total_customers) : 0,
        totalSuppliers: scope.canViewSuppliers ? Number(metrics.total_suppliers) : 0,
        currentStockValue: scope.canViewFinancials ? String(stock.stock_value) : null,
        lowStockProducts: Number(stock.low_stock_count),
        outOfStockCount: Number(stock.out_of_stock_count),
        nearExpiryCount: Number(metrics.near_expiry_count),
        pendingApprovalsCount: scope.canViewApprovals ? Number(metrics.pending_approvals) : 0,
        overdueReceivablesCount: scope.canViewSales ? Number(metrics.overdue_receivables) : 0,
        outstandingReceivables: scope.canViewSales ? String(metrics.outstanding_receivables) : null,
        outstandingPayables: scope.canViewPurchases ? String(metrics.outstanding_payables) : null,
        dateRange: { fromDate: rangeFrom, toDate: rangeTo },
        scope,
      };
    });
  }

  async getRecentActivity(
    organizationId: string,
    params?: { preset?: DatePreset; fromDate?: string; toDate?: string },
    scope: DashboardScope = FULL_SCOPE,
  ) {
    return this.dbProvider.withTenant(organizationId, async (tx) => {
      const today = todayIsoDate();
      const { fromDate: rangeFrom, toDate: rangeTo } = resolveDateRange(params);

      const recentSales = await tx.execute(sql`
        SELECT id, invoice_number, customer_name_snapshot, invoice_date, grand_total, paid_amount, balance_due, status
        FROM sales_invoices si
        WHERE organization_id = ${organizationId}
          AND ${liveSale('si')}
          AND invoice_date >= ${rangeFrom}
          AND invoice_date <= ${rangeTo}
        ORDER BY invoice_date DESC, created_at DESC
        LIMIT 6
      `);

      const recentPurchases = await tx.execute(sql`
        SELECT id, purchase_number, supplier_name_snapshot, purchase_date, grand_total, paid_amount, balance_due, status
        FROM purchases p
        WHERE organization_id = ${organizationId}
          AND ${livePurchase('p')}
          AND purchase_date >= ${rangeFrom}
          AND purchase_date <= ${rangeTo}
        ORDER BY purchase_date DESC, created_at DESC
        LIMIT 6
      `);

      const lowStockList = await tx.execute(sql`
        WITH sb_agg AS (
          SELECT product_id, COALESCE(SUM(quantity), 0) AS qty
          FROM stock_balances
          WHERE organization_id = ${organizationId}
          GROUP BY product_id
        )
        SELECT p.id, p.name, p.sku, u.short_name AS unit_short_name,
               lu.short_name AS loose_unit_short_name, p.pieces_per_unit,
               COALESCE(sb_agg.qty, 0) AS current_stock,
               p.min_stock_level
        FROM products p
        INNER JOIN units u ON u.id = p.unit_id
        LEFT JOIN units lu ON lu.id = p.loose_unit_id
        LEFT JOIN sb_agg ON sb_agg.product_id = p.id
        WHERE p.organization_id = ${organizationId}
          AND p.deleted_at IS NULL
          AND p.status = 'active'
          AND NOT p.is_service
          AND p.min_stock_level > 0
          AND COALESCE(sb_agg.qty, 0) <= p.min_stock_level
        ORDER BY COALESCE(sb_agg.qty, 0) ASC, p.name ASC
        LIMIT 8
      `);

      const topSellingProducts = await tx.execute(sql`
        SELECT f.product_id, p.name AS product_name, p.sku,
               SUM(f.quantity)::numeric(14,2) AS total_quantity,
               SUM(f.gross)::numeric(14,2) AS total_revenue
        FROM ${salesLines(organizationId, { from: rangeFrom, to: rangeTo })} f
        INNER JOIN products p ON p.id = f.product_id
        GROUP BY f.product_id, p.name, p.sku
        HAVING SUM(f.quantity) > 0
        ORDER BY SUM(f.gross) DESC
        LIMIT 6
      `);

      const pendingApprovals = await tx.execute(sql`
        SELECT ar.id, ar.entity_type, ar.entity_id, ar.reference_number, ar.requested_action,
               ar.reason, ar.submitted_at, u.full_name AS requested_by_name
        FROM approval_requests ar
        INNER JOIN users u ON u.id = ar.requested_by
        WHERE ar.organization_id = ${organizationId}
          AND ar.status = 'pending'
        ORDER BY ar.submitted_at DESC
        LIMIT 6
      `);

      const nearExpiryBatches = await tx.execute(sql`
        SELECT pb.id, pb.batch_number, pb.expiry_date, pb.quantity_available,
               p.name AS product_name, p.sku, w.name AS warehouse_name,
               u.short_name AS unit_short_name, lu.short_name AS loose_unit_short_name, p.pieces_per_unit
        FROM product_batches pb
        INNER JOIN products p ON p.id = pb.product_id
        INNER JOIN units u ON u.id = p.unit_id
        LEFT JOIN units lu ON lu.id = p.loose_unit_id
        INNER JOIN warehouses w ON w.id = pb.warehouse_id
        WHERE pb.organization_id = ${organizationId}
          AND p.track_batches
          AND pb.quantity_available > 0
          AND pb.expiry_date IS NOT NULL
          AND pb.expiry_date <= (${today}::date + INTERVAL '30 days')::date
        ORDER BY pb.expiry_date ASC
        LIMIT 6
      `);

      const overdueInvoices = await tx.execute(sql`
        SELECT id, invoice_number, customer_name_snapshot, due_date, balance_due
        FROM sales_invoices si
        WHERE organization_id = ${organizationId}
          AND ${openSale('si')}
          AND due_date < ${today}
        ORDER BY due_date ASC
        LIMIT 6
      `);

      const recentActivities = await tx.execute(sql`
        SELECT al.id, al.action, al.entity_type, al.entity_id, al.metadata, al.created_at,
               u.full_name AS actor_name
        FROM audit_logs al
        LEFT JOIN users u ON u.id = al.user_id
        WHERE al.organization_id = ${organizationId}
        ORDER BY al.created_at DESC
        LIMIT 10
      `);

      return {
        recentSales: scope.canViewSales ? recentSales.rows : [],
        recentPurchases: scope.canViewPurchases ? recentPurchases.rows : [],
        lowStockList: lowStockList.rows,
        topSellingProducts: scope.canViewFinancials ? topSellingProducts.rows : [],
        pendingApprovals: scope.canViewApprovals ? pendingApprovals.rows : [],
        nearExpiryBatches: nearExpiryBatches.rows,
        overdueInvoices: scope.canViewSales ? overdueInvoices.rows : [],
        recentActivities: scope.canViewFinancials ? recentActivities.rows : [],
      };
    });
  }

  async getCharts(
    organizationId: string,
    params?: { preset?: DatePreset; fromDate?: string; toDate?: string },
    scope: DashboardScope = FULL_SCOPE,
  ) {
    return this.dbProvider.withTenant(organizationId, async (tx) => {
      const { fromDate, toDate } = params?.preset || (params?.fromDate && params?.toDate)
        ? resolveDateRange(params)
        : { fromDate: params?.fromDate || isoDaysAfter(-13), toDate: params?.toDate || todayIsoDate() };

      const period = { from: fromDate, to: toDate };
      const salesTrend = await tx.execute(sql`
        SELECT f.day::text AS date, SUM(f.gross)::numeric(14,2) AS total,
               SUM(f.net - f.cost)::numeric(14,2) AS profit, SUM(f.bills)::int AS count
        FROM ${salesFlow(organizationId, period)} f GROUP BY f.day ORDER BY f.day
      `);

      const purchaseTrend = await tx.execute(sql`
        SELECT f.day::text AS date, SUM(f.gross)::numeric(14,2) AS total, SUM(f.bills)::int AS count
        FROM ${purchaseFlow(organizationId, period)} f GROUP BY f.day ORDER BY f.day
      `);

      const expenseTrend = await tx.execute(sql`
        SELECT f.day::text AS date, SUM(f.net)::numeric(14,2) AS total
        FROM ${expenseFlow(organizationId, period)} f GROUP BY f.day ORDER BY f.day
      `);

      const categoryBreakdown = await tx.execute(sql`
        SELECT COALESCE(pc.name, 'No category') AS category_name, SUM(f.gross)::numeric(14,2) AS revenue
        FROM ${salesLines(organizationId, period)} f
        INNER JOIN products p ON p.id = f.product_id
        LEFT JOIN product_categories pc ON pc.id = p.category_id
        GROUP BY COALESCE(pc.name, 'No category')
        ORDER BY revenue DESC
        LIMIT 8
      `);

      const paymentCollection = await tx.execute(sql`
        SELECT payment_method,
               COALESCE(SUM(amount), 0)::numeric(14,2) AS total,
               COUNT(*)::int AS count
        FROM payments
        WHERE organization_id = ${organizationId}
          AND deleted_at IS NULL
          AND party_type = 'customer'
          AND direction = 'incoming'
          AND payment_date >= ${fromDate}
          AND payment_date <= ${toDate}
        GROUP BY payment_method
        ORDER BY total DESC
      `);

      const filteredSalesTrend = scope.canViewSales
        ? salesTrend.rows.map((row: Record<string, unknown>) =>
            scope.canViewFinancials ? row : { ...row, profit: null },
          )
        : [];

      return {
        fromDate,
        toDate,
        salesTrend: filteredSalesTrend,
        purchaseTrend: scope.canViewPurchases ? purchaseTrend.rows : [],
        expenseTrend: scope.canViewExpenses ? expenseTrend.rows : [],
        categoryBreakdown: scope.canViewFinancials ? categoryBreakdown.rows : [],
        paymentCollection: scope.canViewSales ? paymentCollection.rows : [],
      };
    });
  }

  /** Looks through everything the person may open. `can` says whether they hold one of the codes. */
  async globalSearch(organizationId: string, q: string, can: (...codes: PermissionCode[]) => boolean) {
    const trimmed = q.trim();
    const pattern = `%${trimmed.replace(/[\\%_]/g, '\\$&')}%`;
    const docTypes = SALES_DOC_TYPES.filter((t) => can(salesDocPermission(t, 'view')));

    return this.dbProvider.withTenant(organizationId, async (tx) => {
      const find = async (allowed: boolean, query: SQL) =>
        allowed && trimmed ? (await tx.execute(query)).rows : [];
      return {
        products: await find(
          can('products:view'),
          sql`
            SELECT id, name, sku, barcode, selling_price
            FROM products
            WHERE organization_id = ${organizationId} AND deleted_at IS NULL
              AND (name ILIKE ${pattern} OR sku ILIKE ${pattern} OR barcode ILIKE ${pattern})
            ORDER BY name LIMIT 5`,
        ),
        customers: await find(
          can('customers:view'),
          sql`
            SELECT id, name, phone, email
            FROM customers
            WHERE organization_id = ${organizationId} AND deleted_at IS NULL
              AND (name ILIKE ${pattern} OR phone ILIKE ${pattern} OR email ILIKE ${pattern} OR gstin ILIKE ${pattern})
            ORDER BY name LIMIT 5`,
        ),
        suppliers: await find(
          can('vendors:view'),
          sql`
            SELECT id, name, phone, email
            FROM suppliers
            WHERE organization_id = ${organizationId} AND deleted_at IS NULL
              AND (name ILIKE ${pattern} OR phone ILIKE ${pattern} OR email ILIKE ${pattern} OR gstin ILIKE ${pattern})
            ORDER BY name LIMIT 5`,
        ),
        invoices: await find(
          docTypes.length > 0,
          sql`
            SELECT id, doc_type, invoice_number, customer_name_snapshot, grand_total, currency_code, status
            FROM sales_invoices
            WHERE organization_id = ${organizationId} AND deleted_at IS NULL
              AND doc_type IN (${sql.join(docTypes.map((t) => sql`${t}`), sql`, `)})
              AND (invoice_number ILIKE ${pattern} OR customer_name_snapshot ILIKE ${pattern})
            ORDER BY created_at DESC LIMIT 5`,
        ),
        quotations: await find(
          can('quotations:view'),
          sql`
            SELECT id, quotation_number, customer_name_snapshot, grand_total, status
            FROM quotations
            WHERE organization_id = ${organizationId} AND deleted_at IS NULL
              AND (quotation_number ILIKE ${pattern} OR customer_name_snapshot ILIKE ${pattern})
            ORDER BY created_at DESC LIMIT 5`,
        ),
        salesOrders: await find(
          can('sales_orders:view'),
          sql`
            SELECT id, order_number, customer_name_snapshot, grand_total, status
            FROM sales_orders
            WHERE organization_id = ${organizationId} AND deleted_at IS NULL
              AND (order_number ILIKE ${pattern} OR customer_name_snapshot ILIKE ${pattern})
            ORDER BY created_at DESC LIMIT 5`,
        ),
        purchases: await find(
          can('purchase_bills:view'),
          sql`
            SELECT id, purchase_number, supplier_name_snapshot, grand_total, status
            FROM purchases
            WHERE organization_id = ${organizationId} AND deleted_at IS NULL
              AND (purchase_number ILIKE ${pattern} OR supplier_invoice_number ILIKE ${pattern}
                OR supplier_name_snapshot ILIKE ${pattern})
            ORDER BY created_at DESC LIMIT 5`,
        ),
        purchaseOrders: await find(
          can('purchase_orders:view'),
          sql`
            SELECT id, po_number, supplier_name_snapshot, grand_total, status
            FROM purchase_orders
            WHERE organization_id = ${organizationId} AND deleted_at IS NULL
              AND (po_number ILIKE ${pattern} OR supplier_name_snapshot ILIKE ${pattern})
            ORDER BY created_at DESC LIMIT 5`,
        ),
      };
    });
  }
}
