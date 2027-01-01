import { sql, type SQL } from 'drizzle-orm';
import type { AppDb, DatabaseProvider } from '../../providers/interfaces.js';
import {
  customerBalance,
  expenseFlow,
  indianDay,
  livePurchase,
  liveSale,
  purchaseFlow,
  salesFlow,
  salesLines,
  stockWorth,
  supplierBalance,
} from '../../utils/ledger.js';
import { dec, isoDaysAfter, round2, todayIsoDate } from '../../utils/money.js';
import { buildPaginatedResult } from '../../utils/pagination.js';

export interface ReportFilter {
  page: number;
  limit: number;
  search?: string;
  fromDate?: string;
  toDate?: string;
  warehouseId?: string;
  days?: number;
  sortBy?: string;
  sortOrder?: 'asc' | 'desc';
  exportAll?: boolean;
}

type Row = Record<string, string | null>;
type Cell = string | number | boolean | null | undefined;

/** A CSV file. Text that a spreadsheet would run as a formula gets a ' in front. */
export function toCsv(headers: string[], rows: Cell[][]): string {
  const escape = (val: Cell) => {
    const text = val === null || val === undefined ? '' : String(val);
    const safe = /^[=+\-@\t]/.test(text) && Number.isNaN(Number(text)) ? `'${text}` : text;
    return /[",\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
  };
  return [headers, ...rows].map((r) => r.map(escape).join(',')).join('\n');
}

const all = async (tx: AppDb, query: SQL) => (await tx.execute(query)).rows as Row[];
const one = async (tx: AppDb, query: SQL) => (await all(tx, query))[0];

const period = (f: { fromDate?: string; toDate?: string }) => ({ from: f.fromDate, to: f.toDate });

const between = (column: SQL, f: ReportFilter) =>
  sql`${f.fromDate ? sql`AND ${column} >= ${f.fromDate}` : sql``} ${f.toDate ? sql`AND ${column} <= ${f.toDate}` : sql``}`;

/** Looks for the text in any of these columns. */
const matches = (f: ReportFilter, ...columns: string[]) =>
  f.search
    ? sql`AND (${sql.join(
        columns.map((c) => sql`${sql.raw(c)} ILIKE ${`%${f.search}%`}`),
        sql` OR `,
      )})`
    : sql``;

const onePage = (f: ReportFilter) =>
  f.exportAll ? sql`` : sql`LIMIT ${f.limit} OFFSET ${(f.page - 1) * f.limit}`;

/** How a quantity of the product p is written: its unit, and the loose piece when it has one. */
const UNIT = sql.raw(`u.short_name AS "unitShortName", lu.short_name AS "looseUnitShortName",
  p.pieces_per_unit AS "piecesPerUnit"`);
const UNIT_JOIN = sql.raw(
  'INNER JOIN units u ON u.id = p.unit_id LEFT JOIN units lu ON lu.id = p.loose_unit_id',
);

/** Both of these reports are about a period, and start with the month that is running. */
const monthOr = (query: { fromDate?: string; toDate?: string }) => {
  const toDate = query.toDate || todayIsoDate();
  return { fromDate: query.fromDate || `${toDate.slice(0, 7)}-01`, toDate };
};

/**
 * What the reports show. Sales, returns, purchases and dues come from utils/ledger.ts, like in the
 * books and on the dashboard, so the same question has the same answer everywhere.
 */
export class ReportsService {
  constructor(private readonly dbProvider: DatabaseProvider) {}

  async salesReport(organizationId: string, f: ReportFilter) {
    return this.dbProvider.withTenant(organizationId, async (tx) => {
      const where = sql`si.organization_id = ${organizationId} AND ${liveSale('si')}
        ${between(sql`si.invoice_date`, f)}
        ${matches(f, 'si.invoice_number', 'si.customer_name_snapshot', 'si.customer_gstin_snapshot')}`;
      const order = sql.raw(
        `${f.sortBy === 'grandTotal' ? 'si.grand_total' : 'si.invoice_date'} ${f.sortOrder === 'asc' ? 'ASC' : 'DESC'}`,
      );

      const totals = await one(
        tx,
        sql`SELECT COUNT(*)::int AS count,
                   COALESCE(SUM(si.grand_total * si.exchange_rate), 0)::numeric(14,2) AS "grossRevenue",
                   COALESCE(SUM((si.grand_total - si.tax_amount) * si.exchange_rate), 0)::numeric(14,2) AS "netRevenueExclTax",
                   COALESCE(SUM(si.tax_amount * si.exchange_rate), 0)::numeric(14,2) AS "taxCollected",
                   COALESCE(SUM(CASE WHEN si.doc_type = 'sales_adjustment' THEN 0 ELSE si.cost_total END), 0)::numeric(14,2) AS "costOfGoodsSold",
                   COALESCE(SUM(si.paid_amount * si.exchange_rate), 0)::numeric(14,2) AS "cashReceived",
                   COALESCE(SUM(si.balance_due * si.exchange_rate), 0)::numeric(14,2) AS outstanding
            FROM sales_invoices si WHERE ${where}`,
      );
      // Bills in dollars are shown in rupees, so that the column can be added up.
      const rows = await all(
        tx,
        sql`SELECT si.id, si.invoice_number AS "invoiceNumber", si.invoice_date::text AS "invoiceDate",
                   COALESCE(si.customer_name_snapshot, 'Walk-in customer') AS "customerNameSnapshot",
                   si.customer_gstin_snapshot AS "customerGstin", si.place_of_supply AS "placeOfSupply", si.status,
                   (si.taxable_amount * si.exchange_rate)::numeric(14,2) AS "taxableAmount",
                   (si.cgst_amount * si.exchange_rate)::numeric(14,2) AS "cgstAmount",
                   (si.sgst_amount * si.exchange_rate)::numeric(14,2) AS "sgstAmount",
                   (si.igst_amount * si.exchange_rate)::numeric(14,2) AS "igstAmount",
                   (si.tax_amount * si.exchange_rate)::numeric(14,2) AS "taxAmount",
                   (si.grand_total * si.exchange_rate)::numeric(14,2) AS "grandTotal",
                   (si.paid_amount * si.exchange_rate)::numeric(14,2) AS "paidAmount",
                   (si.balance_due * si.exchange_rate)::numeric(14,2) AS "balanceDue",
                   ((si.grand_total - si.tax_amount) * si.exchange_rate
                     - CASE WHEN si.doc_type = 'sales_adjustment' THEN 0 ELSE si.cost_total END)::numeric(14,2) AS "estimatedGrossProfit"
            FROM sales_invoices si WHERE ${where}
            ORDER BY ${order}, si.created_at DESC ${onePage(f)}`,
      );
      return {
        ...buildPaginatedResult(rows, Number(totals.count), f.page, f.limit),
        summary: {
          ...totals,
          estimatedGrossProfit: round2(
            dec(totals.netRevenueExclTax ?? 0).minus(dec(totals.costOfGoodsSold ?? 0)),
          ),
        },
      };
    });
  }

  async productSalesReport(organizationId: string, f: ReportFilter) {
    return this.dbProvider.withTenant(organizationId, async (tx) => {
      const rows = await all(
        tx,
        sql`SELECT p.id AS "productId", p.name AS "productName", p.sku, ${UNIT},
                   SUM(l.quantity)::numeric(14,3) AS "quantitySold",
                   SUM(l.taxable)::numeric(14,2) AS "taxableAmount",
                   SUM(l.tax)::numeric(14,2) AS "taxAmount",
                   SUM(l.gross)::numeric(14,2) AS revenue,
                   SUM(l.cost)::numeric(14,2) AS cogs,
                   SUM(l.taxable - l.cost)::numeric(14,2) AS "grossProfit",
                   COUNT(*) OVER ()::int AS count
            FROM ${salesLines(organizationId, period(f))} l
            INNER JOIN products p ON p.id = l.product_id ${UNIT_JOIN}
            WHERE TRUE ${matches(f, 'p.name', 'p.sku')}
            GROUP BY p.id, p.name, p.sku, u.short_name, lu.short_name, p.pieces_per_unit
            ORDER BY SUM(l.gross) DESC, p.name ${onePage(f)}`,
      );
      return buildPaginatedResult(rows, Number(rows[0]?.count ?? 0), f.page, f.limit);
    });
  }

  async customerSalesReport(organizationId: string, f: ReportFilter) {
    return this.dbProvider.withTenant(organizationId, async (tx) => {
      const rows = await all(
        tx,
        sql`SELECT COALESCE(f.customer_id::text, 'walk_in') AS "customerKey",
                   COALESCE(c.name, 'Walk-in customers') AS "customerName",
                   SUM(f.bills)::int AS "invoiceCount",
                   SUM(f.taxable)::numeric(14,2) AS "taxableAmount",
                   SUM(f.tax)::numeric(14,2) AS "taxAmount",
                   SUM(f.gross)::numeric(14,2) AS "totalInvoiced",
                   COALESCE(MAX(b.paid), 0)::numeric(14,2) AS "totalPaid",
                   COALESCE(MAX(b.due), 0)::numeric(14,2) AS "balanceDue",
                   COUNT(*) OVER ()::int AS count
            FROM ${salesFlow(organizationId, period(f))} f
            LEFT JOIN customers c ON c.id = f.customer_id
            LEFT JOIN (
              SELECT si.customer_id, SUM(si.paid_amount * si.exchange_rate) AS paid, SUM(si.balance_due * si.exchange_rate) AS due
              FROM sales_invoices si
              WHERE si.organization_id = ${organizationId} AND ${liveSale('si')} ${between(sql`si.invoice_date`, f)}
              GROUP BY si.customer_id
            ) b ON b.customer_id IS NOT DISTINCT FROM f.customer_id
            WHERE TRUE ${matches(f, "COALESCE(c.name, 'Walk-in customers')")}
            GROUP BY f.customer_id, c.name
            ORDER BY SUM(f.gross) DESC ${onePage(f)}`,
      );
      return buildPaginatedResult(rows, Number(rows[0]?.count ?? 0), f.page, f.limit);
    });
  }

  async purchaseReport(organizationId: string, f: ReportFilter) {
    return this.dbProvider.withTenant(organizationId, async (tx) => {
      const where = sql`p.organization_id = ${organizationId} AND ${livePurchase('p')}
        ${between(sql`p.purchase_date`, f)}
        ${matches(f, 'p.purchase_number', 'p.supplier_name_snapshot', 'p.supplier_invoice_number', 'p.supplier_gstin_snapshot')}`;
      const totals = await one(
        tx,
        sql`SELECT COUNT(*)::int AS count,
                   COALESCE(SUM(p.grand_total), 0)::numeric(14,2) AS "totalPurchases",
                   COALESCE(SUM(p.tax_amount), 0)::numeric(14,2) AS "totalTax",
                   COALESCE(SUM(p.paid_amount), 0)::numeric(14,2) AS "totalPaid",
                   COALESCE(SUM(p.balance_due), 0)::numeric(14,2) AS "totalPayable"
            FROM purchases p WHERE ${where}`,
      );
      const rows = await all(
        tx,
        sql`SELECT p.id, p.purchase_number AS "purchaseNumber", p.purchase_date::text AS "purchaseDate",
                   p.supplier_invoice_number AS "supplierInvoiceNumber",
                   p.supplier_name_snapshot AS "supplierNameSnapshot", p.supplier_gstin_snapshot AS "supplierGstin",
                   p.supplier_state_snapshot AS "supplierState", p.status,
                   (p.subtotal - p.discount_amount)::numeric(14,2) AS "taxableAmount",
                   p.tax_amount AS "taxAmount", p.grand_total AS "grandTotal",
                   p.paid_amount AS "paidAmount", p.balance_due AS "balanceDue"
            FROM purchases p WHERE ${where}
            ORDER BY p.purchase_date ${sql.raw(f.sortOrder === 'asc' ? 'ASC' : 'DESC')}, p.created_at DESC ${onePage(f)}`,
      );
      return {
        ...buildPaginatedResult(rows, Number(totals.count), f.page, f.limit),
        summary: totals,
      };
    });
  }

  async stockReport(organizationId: string, f: ReportFilter, lowStockOnly = false) {
    return this.dbProvider.withTenant(organizationId, async (tx) => {
      const low = sql`(p.min_stock_level > 0 AND COALESCE(s.qty, 0) <= p.min_stock_level)`;
      const from = sql`
        FROM products p
        LEFT JOIN product_categories pc ON pc.id = p.category_id
        LEFT JOIN (
          SELECT sb.product_id, SUM(sb.quantity) AS qty, SUM(sb.in_transit_quantity) AS coming,
                 SUM(${stockWorth('sb', 'x')}) AS worth
          FROM stock_balances sb INNER JOIN products x ON x.id = sb.product_id
          WHERE sb.organization_id = ${organizationId}
            ${f.warehouseId ? sql`AND sb.warehouse_id = ${f.warehouseId}` : sql``}
          GROUP BY sb.product_id
        ) s ON s.product_id = p.id
        ${UNIT_JOIN}
        WHERE p.organization_id = ${organizationId} AND p.deleted_at IS NULL AND NOT p.is_service
          AND (p.status = 'active' OR COALESCE(s.qty, 0) <> 0)
          ${lowStockOnly ? sql`AND ${low}` : sql``}
          ${matches(f, 'p.name', 'p.sku', 'p.hsn_sac')}`;
      const totals = await one(
        tx,
        sql`SELECT COUNT(*)::int AS count,
                   COALESCE(SUM(s.worth), 0)::numeric(14,2) AS "totalStockValue",
                   COALESCE(SUM((COALESCE(s.qty, 0) + COALESCE(s.coming, 0)) * COALESCE(p.selling_price, 0)), 0)::numeric(14,2) AS "totalRetailValue"
            ${from}`,
      );
      const rows = await all(
        tx,
        sql`SELECT p.id, p.name, p.sku, p.hsn_sac AS "hsnSac", pc.name AS "categoryName", ${UNIT},
                   p.purchase_price AS "purchasePrice", p.selling_price AS "sellingPrice", p.tax_rate AS "taxRate",
                   p.min_stock_level AS "minStockLevel",
                   COALESCE(s.qty, 0) AS "currentStock", COALESCE(s.coming, 0) AS "onTheWay",
                   CASE WHEN COALESCE(s.qty, 0) + COALESCE(s.coming, 0) > 0
                        THEN ROUND(s.worth / (s.qty + s.coming), 4) ELSE p.purchase_price END AS "avgCost",
                   COALESCE(s.worth, 0)::numeric(14,2) AS "stockValue",
                   ${low} AS "isLowStock"
            ${from}
            ORDER BY p.name ${onePage(f)}`,
      );
      return {
        ...buildPaginatedResult(rows, Number(totals.count), f.page, f.limit),
        summary: totals,
      };
    });
  }

  async warehouseStockReport(organizationId: string) {
    return this.dbProvider.withTenant(organizationId, async (tx) =>
      all(
        tx,
        sql`SELECT w.id AS warehouse_id, w.name AS warehouse_name, w.code AS warehouse_code,
                   COUNT(DISTINCT sb.product_id) FILTER (WHERE sb.quantity > 0)::int AS sku_count,
                   COUNT(DISTINCT sb.product_id) FILTER (WHERE sb.in_transit_quantity > 0)::int AS in_transit_count,
                   COALESCE(SUM(${stockWorth('sb', 'p')}), 0)::numeric(14,2) AS cost_valuation,
                   COALESCE(SUM((sb.quantity + sb.in_transit_quantity) * COALESCE(p.selling_price, 0)), 0)::numeric(14,2) AS retail_valuation
            FROM warehouses w
            LEFT JOIN stock_balances sb ON sb.warehouse_id = w.id AND sb.organization_id = w.organization_id
            LEFT JOIN products p ON p.id = sb.product_id
            WHERE w.organization_id = ${organizationId}
            GROUP BY w.id, w.name, w.code, w.is_active
            HAVING w.is_active OR COALESCE(SUM(${stockWorth('sb', 'p')}), 0) <> 0
            ORDER BY w.name`,
      ),
    );
  }

  /**
   * Did not sell: in stock for longer than the chosen days, and nothing sold in them.
   * Sold slowly: at this speed the stock lasts more than twice as long as the chosen days.
   */
  async deadAndSlowMovingReport(organizationId: string, days = 60) {
    return this.dbProvider.withTenant(organizationId, async (tx) => {
      const cutoffDate = isoDaysAfter(-days);
      const rows = await all(
        tx,
        sql`SELECT p.id, p.name, p.sku, ${UNIT},
                   s.qty AS current_stock, s.worth::numeric(14,2) AS stock_value,
                   COALESCE(l.sold, 0)::numeric(14,3) AS sold_last_n_days, l.last_sold_date::text AS last_sold_date
            FROM products p
            INNER JOIN (
              SELECT sb.product_id, SUM(sb.quantity) AS qty, SUM(${stockWorth('sb', 'x')}) AS worth
              FROM stock_balances sb INNER JOIN products x ON x.id = sb.product_id
              WHERE sb.organization_id = ${organizationId}
              GROUP BY sb.product_id HAVING SUM(sb.quantity) > 0
            ) s ON s.product_id = p.id
            INNER JOIN (
              SELECT m.product_id, MIN(${indianDay('m.created_at')}) AS first_day
              FROM stock_movements m WHERE m.organization_id = ${organizationId} GROUP BY m.product_id
            ) m ON m.product_id = p.id
            LEFT JOIN (
              SELECT x.product_id, SUM(x.quantity) FILTER (WHERE x.day >= ${cutoffDate}) AS sold,
                     MAX(x.day) FILTER (WHERE x.quantity > 0) AS last_sold_date
              FROM ${salesLines(organizationId)} x GROUP BY x.product_id
            ) l ON l.product_id = p.id
            ${UNIT_JOIN}
            WHERE p.organization_id = ${organizationId} AND p.deleted_at IS NULL AND NOT p.is_service
              AND m.first_day < ${cutoffDate}
            ORDER BY s.worth DESC, p.name`,
      );
      const sold = (r: Row) => Number(r.sold_last_n_days);
      return {
        windowDays: days,
        cutoffDate,
        deadStock: rows.filter((r) => sold(r) <= 0),
        slowMoving: rows
          .filter((r) => sold(r) > 0 && Number(r.current_stock) > 2 * sold(r))
          .sort((a, b) => sold(a) / Number(a.current_stock) - sold(b) / Number(b.current_stock)),
      };
    });
  }

  async nearExpiryReport(organizationId: string, days = 45) {
    return this.dbProvider.withTenant(organizationId, async (tx) =>
      all(
        tx,
        sql`SELECT b.id AS "batchId", b.batch_number AS "batchNumber", b.expiry_date::text AS "expiryDate",
                   b.quantity_available AS "quantityAvailable",
                   (b.quantity_available * b.cost_price)::numeric(14,2) AS "stockValue",
                   p.id AS "productId", p.name AS "productName", p.sku, ${UNIT}, w.name AS "warehouseName",
                   b.expiry_date < ${todayIsoDate()} AS "isExpired"
            FROM product_batches b
            INNER JOIN products p ON p.id = b.product_id
            INNER JOIN warehouses w ON w.id = b.warehouse_id
            ${UNIT_JOIN}
            WHERE b.organization_id = ${organizationId} AND p.track_batches
              AND b.quantity_available > 0 AND b.expiry_date <= ${isoDaysAfter(days)}
            ORDER BY b.expiry_date, p.name`,
      ),
    );
  }

  async taxSummaryReport(organizationId: string, query: { fromDate?: string; toDate?: string }) {
    return this.dbProvider.withTenant(organizationId, async (tx) => {
      const dateRange = monthOr(query);
      const span = period(dateRange);

      const s = await one(
        tx,
        sql`SELECT COALESCE(SUM(f.taxable), 0)::numeric(14,2) AS taxable,
                   COALESCE(SUM(f.cgst), 0)::numeric(14,2) AS cgst,
                   COALESCE(SUM(f.sgst), 0)::numeric(14,2) AS sgst,
                   COALESCE(SUM(f.igst), 0)::numeric(14,2) AS igst,
                   COALESCE(SUM(f.tax), 0)::numeric(14,2) AS tax,
                   COALESCE(-SUM(f.tax) FILTER (WHERE f.bills = 0), 0)::numeric(14,2) AS returned
            FROM ${salesFlow(organizationId, span)} f`,
      );
      const b = await one(
        tx,
        sql`SELECT COALESCE(SUM(f.taxable), 0)::numeric(14,2) AS taxable,
                   COALESCE(SUM(f.claimable), 0)::numeric(14,2) AS claimable,
                   COALESCE(SUM(f.tax - f.claimable), 0)::numeric(14,2) AS lost
            FROM ${purchaseFlow(organizationId, span)} f`,
      );
      const e = await one(
        tx,
        sql`SELECT COALESCE(SUM(f.claimable), 0)::numeric(14,2) AS claimable
            FROM ${expenseFlow(organizationId, span)} f`,
      );
      const sums = sql.raw(
        ['taxable', 'cgst', 'sgst', 'igst', 'tax']
          .map((c) => `SUM(l.${c})::numeric(14,2) AS ${c === 'tax' ? 'total_tax' : `${c}_amount`}`)
          .join(', '),
      );
      const byRate = await all(
        tx,
        sql`SELECT l.tax_rate::numeric(7,2) AS tax_rate, l.is_tax_exempt, ${sums}
            FROM ${salesLines(organizationId, span)} l
            GROUP BY l.tax_rate, l.is_tax_exempt ORDER BY l.tax_rate`,
      );
      const byHsn = await all(
        tx,
        sql`SELECT COALESCE(NULLIF(l.hsn, ''), 'None') AS hsn, l.tax_rate::numeric(7,2) AS tax_rate,
                   u.short_name AS unit, SUM(l.quantity)::numeric(14,3) AS quantity, ${sums}
            FROM ${salesLines(organizationId, span)} l
            INNER JOIN products p ON p.id = l.product_id
            INNER JOIN units u ON u.id = p.unit_id
            GROUP BY 1, l.tax_rate, u.short_name ORDER BY 1, l.tax_rate`,
      );

      const claimable = dec(b.claimable ?? 0).plus(dec(e.claimable ?? 0));
      const exempt = byRate
        .filter((r) => Number(r.tax_rate) === 0)
        .reduce((sum, r) => sum.plus(dec(r.taxable_amount ?? 0)), dec(0));
      return {
        dateRange,
        summary: {
          taxableSales: s.taxable,
          exemptSales: round2(exempt),
          cgstOutput: s.cgst,
          sgstOutput: s.sgst,
          igstOutput: s.igst,
          netOutputTax: s.tax,
          creditNoteTaxReversed: s.returned,
          taxablePurchases: b.taxable,
          netInputTax: round2(claimable),
          expenseInputTax: e.claimable,
          notClaimable: b.lost,
          estimatedNetGstLiability: round2(dec(s.tax ?? 0).minus(claimable)),
        },
        byRate,
        byHsn,
      };
    });
  }

  async profitLossReport(organizationId: string, query: { fromDate?: string; toDate?: string }) {
    return this.dbProvider.withTenant(organizationId, async (tx) => {
      const dateRange = monthOr(query);
      const span = period(dateRange);

      const s = await one(
        tx,
        sql`SELECT COALESCE(SUM(f.gross), 0)::numeric(14,2) AS gross, COALESCE(SUM(f.net), 0)::numeric(14,2) AS net,
                   COALESCE(SUM(f.cost), 0)::numeric(14,2) AS cost,
                   COALESCE(-SUM(f.net) FILTER (WHERE f.bills = 0), 0)::numeric(14,2) AS returned
            FROM ${salesFlow(organizationId, span)} f`,
      );
      const categories = await all(
        tx,
        sql`SELECT ec.name AS "categoryName", SUM(f.net)::numeric(14,2) AS total,
                   COALESCE(SUM(f.net) FILTER (WHERE f.paid_on <= ${dateRange.toDate}), 0)::numeric(14,2) AS paid
            FROM ${expenseFlow(organizationId, span)} f
            INNER JOIN expense_categories ec ON ec.id = f.category_id
            GROUP BY ec.name ORDER BY SUM(f.net) DESC`,
      );
      // Journal vouchers on an income or expense head, such as depreciation or interest.
      const vouchers = await all(
        tx,
        sql`SELECT a.code, a.name, a.account_group, SUM(l.debit_amount - l.credit_amount)::numeric(14,2) AS cost
            FROM journal_voucher_lines l
            INNER JOIN journal_vouchers v ON v.id = l.voucher_id
            INNER JOIN accounts a ON a.id = l.account_id
            WHERE l.organization_id = ${organizationId} AND v.deleted_at IS NULL AND v.status = 'posted'
              AND a.account_group IN ('income', 'expenses')
              AND v.voucher_date BETWEEN ${dateRange.fromDate} AND ${dateRange.toDate}
            GROUP BY a.code, a.name, a.account_group HAVING SUM(l.debit_amount - l.credit_amount) <> 0
            ORDER BY a.code`,
      );
      const cash = await one(
        tx,
        sql`SELECT COALESCE(SUM(CASE WHEN direction = 'incoming' THEN amount ELSE -amount END) FILTER (WHERE party_type = 'customer'), 0)::numeric(14,2) AS received,
                   COALESCE(SUM(CASE WHEN direction = 'outgoing' THEN amount ELSE -amount END) FILTER (WHERE party_type = 'supplier'), 0)::numeric(14,2) AS paid
            FROM payments
            WHERE organization_id = ${organizationId} AND deleted_at IS NULL
              AND payment_date BETWEEN ${dateRange.fromDate} AND ${dateRange.toDate}`,
      );

      const voucher = (code: string) => dec(vouchers.find((v) => v.code === code)?.cost ?? 0);
      const sum = (rows: Row[], key: string) =>
        rows.reduce((total, r) => total.plus(dec(r[key] ?? 0)), dec(0));
      const others = vouchers.filter((v) => v.code !== '4000' && v.code !== '5000');
      const income = others.filter((v) => v.account_group === 'income');
      const costs = others.filter((v) => v.account_group === 'expenses');

      const sales = dec(s.net ?? 0).minus(voucher('4000'));
      const goods = dec(s.cost ?? 0).plus(voucher('5000'));
      const grossProfit = sales.minus(goods);
      const expenses = sum(categories, 'total').plus(sum(costs, 'cost'));
      const otherIncome = sum(income, 'cost').negated();
      return {
        dateRange,
        summary: {
          grossSalesInclTax: s.gross,
          salesReturnsExclTax: s.returned,
          netRevenueAfterReturns: round2(sales),
          costOfGoodsSold: round2(goods),
          grossProfit: round2(grossProfit),
          operatingExpenses: round2(expenses),
          otherIncome: round2(otherIncome),
          estimatedNetOperatingResult: round2(grossProfit.minus(expenses).plus(otherIncome)),
          cashReceived: cash.received,
          cashPaidSuppliers: cash.paid,
          expensesPaid: round2(sum(categories, 'paid')),
        },
        expenseBreakdown: [
          ...categories,
          ...costs.map((v) => ({ categoryName: `${v.name} (journal)`, total: v.cost })),
        ],
      };
    });
  }

  async customerOutstandingReport(organizationId: string, f: ReportFilter) {
    return this.partyReport(organizationId, f, 'customers');
  }

  async supplierOutstandingReport(organizationId: string, f: ReportFilter) {
    return this.partyReport(organizationId, f, 'suppliers');
  }

  private async partyReport(organizationId: string, f: ReportFilter, side: 'customers' | 'suppliers') {
    return this.dbProvider.withTenant(organizationId, async (tx) => {
      const table = sql.raw(side);
      const balance =
        side === 'customers' ? customerBalance(organizationId) : supplierBalance(organizationId);
      const rows = await all(
        tx,
        sql`SELECT * , COUNT(*) OVER ()::int AS count FROM (
              SELECT ${table}.id, ${table}.name, ${table}.phone, ${table}.email,
                     ${table}.opening_balance AS "openingBalance", ${balance} AS "totalOutstanding"
              FROM ${table}
              WHERE ${table}.organization_id = ${organizationId}
                ${matches(f, `${side}.name`, `${side}.phone`)}
            ) t
            WHERE t."totalOutstanding" <> 0
            ORDER BY t."totalOutstanding" DESC, t.name ${onePage(f)}`,
      );
      return buildPaginatedResult(rows, Number(rows[0]?.count ?? 0), f.page, f.limit);
    });
  }

  async paymentReport(organizationId: string, f: ReportFilter) {
    return this.dbProvider.withTenant(organizationId, async (tx) => {
      const from = sql`
        FROM payments pay
        LEFT JOIN customers c ON c.id = pay.customer_id
        LEFT JOIN suppliers s ON s.id = pay.supplier_id
        LEFT JOIN bank_accounts ba ON ba.id = pay.bank_account_id
        WHERE pay.organization_id = ${organizationId} AND pay.deleted_at IS NULL
          ${between(sql`pay.payment_date`, f)}
          ${matches(f, 'pay.payment_number', 'pay.reference_number', 'c.name', 's.name')}`;
      const totals = await one(
        tx,
        sql`SELECT COUNT(*)::int AS count,
                   COALESCE(SUM(pay.amount) FILTER (WHERE pay.direction = 'incoming'), 0)::numeric(14,2) AS "incomingTotal",
                   COALESCE(SUM(pay.amount) FILTER (WHERE pay.direction = 'outgoing'), 0)::numeric(14,2) AS "outgoingTotal"
            ${from}`,
      );
      const rows = await all(
        tx,
        sql`SELECT pay.id, pay.payment_number AS "paymentNumber", pay.payment_date::text AS "paymentDate",
                   pay.direction, pay.party_type AS "partyType",
                   COALESCE(c.name, s.name, 'Walk-in customer') AS "partyName",
                   pay.payment_method AS "paymentMethod", ba.account_name AS "accountName", pay.amount,
                   pay.reference_number AS "referenceNumber", pay.notes
            ${from} ORDER BY pay.payment_date DESC, pay.created_at DESC ${onePage(f)}`,
      );
      return {
        ...buildPaginatedResult(rows, Number(totals.count), f.page, f.limit),
        summary: totals,
      };
    });
  }

  async stockMovementsReport(organizationId: string, f: ReportFilter) {
    return this.dbProvider.withTenant(organizationId, async (tx) => {
      const from = sql`
        FROM stock_movements m
        INNER JOIN products p ON p.id = m.product_id
        INNER JOIN warehouses w ON w.id = m.warehouse_id
        INNER JOIN users who ON who.id = m.created_by
        ${UNIT_JOIN}
        WHERE m.organization_id = ${organizationId}
          ${between(indianDay('m.created_at'), f)}
          ${f.warehouseId ? sql`AND m.warehouse_id = ${f.warehouseId}` : sql``}
          ${matches(f, 'p.name', 'p.sku', 'm.reference_number')}`;
      const { count } = await one(tx, sql`SELECT COUNT(*)::int AS count ${from}`);
      const rows = await all(
        tx,
        sql`SELECT m.id, m.created_at AS "createdAt", ${indianDay('m.created_at')}::text AS day,
                   p.name AS "productName", p.sku, ${UNIT}, w.name AS "warehouseName",
                   m.movement_type AS "movementType", m.quantity_change AS "quantityChange",
                   m.new_balance AS "newBalance", m.reference_number AS "referenceNumber", m.remarks,
                   who.full_name AS "createdByName"
            ${from} ORDER BY m.created_at DESC ${onePage(f)}`,
      );
      return buildPaginatedResult(rows, Number(count), f.page, f.limit);
    });
  }
}
