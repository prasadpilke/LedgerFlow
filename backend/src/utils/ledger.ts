import { sql, type SQL } from 'drizzle-orm';

/**
 * The one place that says what a sale, a purchase, a debt and a payment are. Every total in the
 * dashboard, the reports, the GST page, the books and the customer and supplier pages is added up
 * from these, so two pages can never show different amounts for the same thing.
 * `t` is the alias of the table in the query.
 */

/** Finished bills. Drafts, cancelled bills, proformas, challans and the trash are not sales. */
export const liveSale = (t: string): SQL =>
  sql.raw(
    `${t}.deleted_at IS NULL AND ${t}.doc_type IN ('tax_invoice', 'pos_bill', 'export_tax', 'sales_adjustment') AND ${t}.status IN ('finalized', 'partially_paid', 'paid')`,
  );

/** Finished bills with something left to pay. */
export const openSale = (t: string): SQL => sql`${liveSale(t)} AND ${sql.raw(t)}.balance_due > 0`;

export const livePurchase = (t: string): SQL =>
  sql.raw(`${t}.deleted_at IS NULL AND ${t}.status IN ('received', 'partially_paid', 'paid')`);

export const openPurchase = (t: string): SQL =>
  sql`${livePurchase(t)} AND ${sql.raw(t)}.balance_due > 0`;

interface Period {
  from?: string;
  to?: string;
}

function within(column: string, { from, to }: Period): SQL {
  return sql`${from ? sql`AND ${sql.raw(column)} >= ${from}` : sql``} ${to ? sql`AND ${sql.raw(column)} <= ${to}` : sql``}`;
}

/**
 * Sales with a plus and goods that came back with a minus, in rupees.
 * gross: with GST. net: without GST, after every discount. taxable: what GST was charged on.
 * cost: what the goods cost; damaged goods that came back stay a loss.
 */
export function salesFlow(organizationId: string, period: Period = {}): SQL {
  return sql`(
    SELECT si.invoice_date AS day, si.customer_id, si.id AS invoice_id, si.gst_applicable, 1 AS bills,
           si.grand_total * si.exchange_rate AS gross,
           (si.grand_total - si.tax_amount) * si.exchange_rate AS net,
           si.taxable_amount * si.exchange_rate AS taxable,
           si.cgst_amount * si.exchange_rate AS cgst,
           si.sgst_amount * si.exchange_rate AS sgst,
           si.igst_amount * si.exchange_rate AS igst,
           si.tax_amount * si.exchange_rate AS tax,
           CASE WHEN si.doc_type = 'sales_adjustment' THEN 0 ELSE si.cost_total END AS cost
    FROM sales_invoices si
    WHERE si.organization_id = ${organizationId} AND ${liveSale('si')} ${within('si.invoice_date', period)}
    UNION ALL
    SELECT r.return_date, r.customer_id, r.sales_invoice_id, si.gst_applicable, 0,
           -r.total_amount * si.exchange_rate,
           -(r.total_amount - r.tax_amount) * si.exchange_rate,
           -back.taxable * si.exchange_rate,
           -r.cgst_amount * si.exchange_rate,
           -r.sgst_amount * si.exchange_rate,
           -r.igst_amount * si.exchange_rate,
           -r.tax_amount * si.exchange_rate,
           -back.cost
    FROM sales_returns r
    INNER JOIN sales_invoices si ON si.id = r.sales_invoice_id
    CROSS JOIN LATERAL (
      SELECT COALESCE(SUM(ii.taxable_amount * ri.quantity / NULLIF(ii.quantity, 0)), 0) AS taxable,
             COALESCE(SUM(ri.quantity * ii.cost_price_snapshot) FILTER (WHERE ri.condition = 'saleable'), 0) AS cost
      FROM sales_return_items ri
      INNER JOIN sales_invoice_items ii ON ii.id = ri.invoice_item_id
      WHERE ri.sales_return_id = r.id
    ) back
    WHERE r.organization_id = ${organizationId} AND r.status = 'completed' ${within('r.return_date', period)}
  )`;
}

/**
 * The lines of the same sales and returns. quantity: in the main unit of the product. Only what
 * concerns one product is in a line, so delivery charges of a whole bill are not.
 */
export function salesLines(organizationId: string, period: Period = {}): SQL {
  const amounts = (share: string, sign: string) =>
    sql.raw(
      ['taxable_amount', 'cgst_amount', 'sgst_amount', 'igst_amount', 'tax_amount', 'line_total']
        .map((c) => `${sign}ii.${c} * ${share} * si.exchange_rate`)
        .join(', '),
    );
  return sql`(
    SELECT si.invoice_date AS day, si.id AS invoice_id, ii.product_id, ii.hsn_sac_snapshot AS hsn, ii.tax_rate, ii.is_tax_exempt,
           ii.quantity / ii.pieces_per_unit AS quantity,
           ii.taxable_amount * si.exchange_rate AS taxable, ii.cgst_amount * si.exchange_rate AS cgst,
           ii.sgst_amount * si.exchange_rate AS sgst, ii.igst_amount * si.exchange_rate AS igst,
           ii.tax_amount * si.exchange_rate AS tax, ii.line_total * si.exchange_rate AS gross,
           CASE WHEN si.doc_type = 'sales_adjustment' THEN 0 ELSE ii.quantity * ii.cost_price_snapshot END AS cost
    FROM sales_invoice_items ii
    INNER JOIN sales_invoices si ON si.id = ii.invoice_id
    WHERE si.organization_id = ${organizationId} AND ${liveSale('si')} ${within('si.invoice_date', period)}
    UNION ALL
    SELECT r.return_date, si.id, ii.product_id, ii.hsn_sac_snapshot, ii.tax_rate, ii.is_tax_exempt,
           -ri.quantity / ii.pieces_per_unit, ${amounts('ri.quantity / NULLIF(ii.quantity, 0)', '-')},
           CASE WHEN ri.condition = 'saleable' THEN -ri.quantity * ii.cost_price_snapshot ELSE 0 END
    FROM sales_return_items ri
    INNER JOIN sales_returns r ON r.id = ri.sales_return_id
    INNER JOIN sales_invoice_items ii ON ii.id = ri.invoice_item_id
    INNER JOIN sales_invoices si ON si.id = r.sales_invoice_id
    WHERE r.organization_id = ${organizationId} AND r.status = 'completed' ${within('r.return_date', period)}
  )`;
}

/** Purchases with a plus and goods sent back with a minus. claimable: GST that can be claimed back. */
export function purchaseFlow(organizationId: string, period: Period = {}): SQL {
  return sql`(
    SELECT p.purchase_date AS day, p.supplier_id, p.supplier_state_snapshot AS state, 1 AS bills,
           p.grand_total AS gross,
           p.subtotal - p.discount_amount AS taxable,
           p.tax_amount AS tax,
           CASE WHEN p.gst_claimable THEN p.tax_amount ELSE 0 END AS claimable
    FROM purchases p
    WHERE p.organization_id = ${organizationId} AND ${livePurchase('p')} ${within('p.purchase_date', period)}
    UNION ALL
    SELECT r.return_date, r.supplier_id, p.supplier_state_snapshot, 0,
           -r.total_amount, -r.subtotal, -r.tax_amount,
           CASE WHEN p.gst_claimable THEN -r.tax_amount ELSE 0 END
    FROM purchase_returns r
    INNER JOIN purchases p ON p.id = r.purchase_id
    WHERE r.organization_id = ${organizationId} AND r.status = 'completed' ${within('r.return_date', period)}
  )`;
}

/**
 * Everything that changes what a customer owes, after the opening balance: debit makes it more,
 * credit makes it less.
 */
export function customerEntries(organizationId: string): SQL {
  return sql`(
    SELECT si.customer_id AS party_id, si.invoice_date AS day, si.created_at, 'bill' AS kind, si.id AS document_id,
           si.invoice_number AS number, COALESCE('Order no. ' || NULLIF(si.customer_po_number, ''), '') AS note,
           ROUND(si.grand_total * si.exchange_rate, 2) AS debit, 0::numeric AS credit
    FROM sales_invoices si
    WHERE si.organization_id = ${organizationId} AND ${liveSale('si')}
    UNION ALL
    SELECT cn.customer_id, cn.issue_date, cn.created_at, 'note', cn.id, cn.credit_note_number,
           'Goods taken back from ' || si.invoice_number, 0, ROUND(cn.total_amount * si.exchange_rate, 2)
    FROM credit_notes cn
    INNER JOIN sales_invoices si ON si.id = cn.sales_invoice_id
    WHERE cn.organization_id = ${organizationId} AND cn.deleted_at IS NULL AND cn.status <> 'void'
    UNION ALL
    SELECT pay.customer_id, pay.payment_date, pay.created_at,
           CASE WHEN pay.direction = 'incoming' THEN 'payment' ELSE 'refund' END, pay.id, pay.payment_number,
           COALESCE(pay.notes, ''),
           CASE WHEN pay.direction = 'outgoing' THEN pay.amount ELSE 0 END,
           CASE WHEN pay.direction = 'incoming' THEN pay.amount ELSE 0 END
    FROM payments pay
    WHERE pay.organization_id = ${organizationId} AND pay.deleted_at IS NULL AND pay.party_type = 'customer'
    UNION ALL
    SELECT t.customer_id, t.entry_date, t.created_at, 'tds', t.id, t.entry_number,
           'TDS cut by the customer, section ' || t.section_code, 0, t.tds_amount
    FROM tds_entries t
    WHERE t.organization_id = ${organizationId} AND t.deleted_at IS NULL AND t.direction = 'receivable'
    UNION ALL
    SELECT l.customer_id, v.voucher_date, v.created_at, 'journal', v.id, v.voucher_number,
           v.narration, l.debit_amount, l.credit_amount
    FROM journal_voucher_lines l
    INNER JOIN journal_vouchers v ON v.id = l.voucher_id
    WHERE l.organization_id = ${organizationId} AND v.deleted_at IS NULL AND v.status = 'posted'
      AND l.customer_id IS NOT NULL
  )`;
}

/** Everything that changes what we owe a supplier, after the opening balance: credit makes it more. */
export function supplierEntries(organizationId: string): SQL {
  return sql`(
    SELECT p.supplier_id AS party_id, p.purchase_date AS day, p.created_at, 'bill' AS kind, p.id AS document_id,
           p.purchase_number AS number, COALESCE('Their bill ' || NULLIF(p.supplier_invoice_number, ''), '') AS note,
           0::numeric AS debit, p.grand_total AS credit
    FROM purchases p
    WHERE p.organization_id = ${organizationId} AND ${livePurchase('p')}
    UNION ALL
    SELECT dn.supplier_id, dn.issue_date, dn.created_at, 'note', dn.id, dn.debit_note_number,
           'Goods sent back from ' || p.purchase_number, dn.total_amount, 0
    FROM debit_notes dn
    INNER JOIN purchases p ON p.id = dn.purchase_id
    WHERE dn.organization_id = ${organizationId} AND dn.deleted_at IS NULL AND dn.status <> 'void'
    UNION ALL
    SELECT pay.supplier_id, pay.payment_date, pay.created_at,
           CASE WHEN pay.direction = 'outgoing' THEN 'payment' ELSE 'refund' END, pay.id, pay.payment_number,
           COALESCE(pay.notes, ''),
           CASE WHEN pay.direction = 'outgoing' THEN pay.amount ELSE 0 END,
           CASE WHEN pay.direction = 'incoming' THEN pay.amount ELSE 0 END
    FROM payments pay
    WHERE pay.organization_id = ${organizationId} AND pay.deleted_at IS NULL AND pay.party_type = 'supplier'
    UNION ALL
    SELECT t.supplier_id, t.entry_date, t.created_at, 'tds', t.id, t.entry_number,
           'TDS we cut, section ' || t.section_code, t.tds_amount, 0
    FROM tds_entries t
    WHERE t.organization_id = ${organizationId} AND t.deleted_at IS NULL AND t.direction = 'payable'
    UNION ALL
    SELECT l.supplier_id, v.voucher_date, v.created_at, 'journal', v.id, v.voucher_number,
           v.narration, l.debit_amount, l.credit_amount
    FROM journal_voucher_lines l
    INNER JOIN journal_vouchers v ON v.id = l.voucher_id
    WHERE l.organization_id = ${organizationId} AND v.deleted_at IS NULL AND v.status = 'posted'
      AND l.supplier_id IS NOT NULL
  )`;
}

/**
 * What one customer owes (minus: what they have to get). `party` is a customers row in the query,
 * written out as "customers" because Drizzle drops the table name of a column in a select list.
 */
export function customerBalance(organizationId: string): SQL<string> {
  return sql<string>`(customers.opening_balance + COALESCE((
    SELECT SUM(e.debit - e.credit) FROM ${customerEntries(organizationId)} e WHERE e.party_id = customers.id
  ), 0))::numeric(14,2)`;
}

/** What we owe one supplier (minus: what they have to give back). */
export function supplierBalance(organizationId: string): SQL<string> {
  return sql<string>`(suppliers.opening_balance + COALESCE((
    SELECT SUM(e.credit - e.debit) FROM ${supplierEntries(organizationId)} e WHERE e.party_id = suppliers.id
  ), 0))::numeric(14,2)`;
}

/**
 * What everybody owes together. owed: customers to us, or we to suppliers. ahead: paid in advance
 * by the others, which does not make the first sum smaller.
 */
export function duesTotals(organizationId: string, side: 'customers' | 'suppliers', to?: string): SQL {
  const own = side === 'customers';
  return sql`(
    SELECT COALESCE(SUM(GREATEST(b.balance, 0)), 0)::numeric(14,2) AS owed,
           COALESCE(SUM(GREATEST(-b.balance, 0)), 0)::numeric(14,2) AS ahead
    FROM (
      SELECT x.party, SUM(x.amount) AS balance FROM (
        SELECT t.id AS party, t.opening_balance AS amount
        FROM ${sql.raw(side)} t WHERE t.organization_id = ${organizationId}
        UNION ALL
        SELECT e.party_id, ${sql.raw(own ? 'e.debit - e.credit' : 'e.credit - e.debit')}
        FROM ${own ? customerEntries(organizationId) : supplierEntries(organizationId)} e
        WHERE TRUE ${within('e.day', { to })}
      ) x GROUP BY x.party
    ) b
  )`;
}

/** The main account of a kind, used for entries that do not name one. `method` is SQL. */
const mainAccount = (organizationId: string, method: SQL): SQL => sql`(
  SELECT ba.id FROM bank_accounts ba
  WHERE ba.organization_id = ${organizationId} AND ba.deleted_at IS NULL
  ORDER BY
    CASE
      WHEN ${method} = 'cash' THEN CASE ba.account_type WHEN 'cash' THEN 0 ELSE 1 END
      WHEN ${method} = 'upi' THEN CASE ba.account_type WHEN 'upi' THEN 0 WHEN 'bank' THEN 1 ELSE 2 END
      ELSE CASE ba.account_type WHEN 'bank' THEN 0 WHEN 'upi' THEN 1 ELSE 2 END
    END,
    ba.is_default DESC, ba.created_at, ba.id
  LIMIT 1
)`;

/**
 * Money going into and out of the cash, bank and UPI accounts. Older payments were saved without an
 * account; they belong to the main account of their kind, so none is missing and none counts twice.
 */
export function accountEntries(organizationId: string): SQL {
  return sql`(
    SELECT COALESCE(pay.bank_account_id, ${mainAccount(organizationId, sql`pay.payment_method`)}) AS account_id,
           pay.payment_date AS day, pay.created_at, 'payment' AS kind, pay.id AS document_id, pay.payment_number AS number,
           COALESCE(c.name, s.name, 'Walk-in customer') || COALESCE(', ' || NULLIF(pay.notes, ''), '') AS note,
           pay.payment_method AS method,
           CASE WHEN pay.direction = 'incoming' THEN pay.amount ELSE 0 END AS money_in,
           CASE WHEN pay.direction = 'outgoing' THEN pay.amount ELSE 0 END AS money_out
    FROM payments pay
    LEFT JOIN customers c ON c.id = pay.customer_id
    LEFT JOIN suppliers s ON s.id = pay.supplier_id
    WHERE pay.organization_id = ${organizationId} AND pay.deleted_at IS NULL
    UNION ALL
    SELECT COALESCE(e.bank_account_id, ${mainAccount(organizationId, sql`e.payment_method`)}),
           COALESCE(e.paid_date, e.expense_date), e.created_at, 'expense', e.id, e.expense_number,
           COALESCE(NULLIF(e.vendor_payee, '') || ', ', '') || COALESCE(e.description, 'Expense'),
           e.payment_method, 0, e.amount
    FROM expenses e
    WHERE e.organization_id = ${organizationId} AND e.deleted_at IS NULL AND e.status = 'paid'
    UNION ALL
    SELECT COALESCE(l.bank_account_id, ${mainAccount(organizationId, sql`CASE a.code WHEN '1001' THEN 'cash' ELSE 'bank' END`)}),
           v.voucher_date, v.created_at, 'journal', v.id, v.voucher_number, v.narration, 'journal',
           l.debit_amount, l.credit_amount
    FROM journal_voucher_lines l
    INNER JOIN journal_vouchers v ON v.id = l.voucher_id
    INNER JOIN accounts a ON a.id = l.account_id
    WHERE l.organization_id = ${organizationId} AND v.deleted_at IS NULL AND v.status = 'posted'
      AND a.code IN ('1001', '1010')
  )`;
}

/**
 * Expenses that count as a cost. Drafts and those that still wait for a yes do not.
 * net: without the GST that is claimed back.
 */
export function expenseFlow(organizationId: string, period: Period = {}): SQL {
  return sql`(
    SELECT e.id, e.expense_date AS day, e.category_id, e.amount AS gross, e.amount - e.gst_amount AS net,
           e.gst_amount AS claimable,
           CASE WHEN e.status = 'paid' THEN COALESCE(e.paid_date, e.expense_date) END AS paid_on
    FROM expenses e
    WHERE e.organization_id = ${organizationId} AND e.deleted_at IS NULL AND e.status IN ('approved', 'paid')
      ${within('e.expense_date', period)}
  )`;
}

/** What one unit in stock is worth. `sb` and `p` are the aliases of stock_balances and products. */
export const stockCost = (sb: string, p: string): SQL =>
  sql.raw(`(CASE WHEN ${sb}.avg_cost > 0 THEN ${sb}.avg_cost ELSE ${p}.purchase_price END)`);

/** Value of one stock row, with the goods that are on the way to that place. */
export const stockWorth = (sb: string, p: string): SQL =>
  sql`((${sql.raw(sb)}.quantity + ${sql.raw(sb)}.in_transit_quantity) * ${stockCost(sb, p)})`;

/** The day something was saved, in India. */
export const indianDay = (column: string): SQL =>
  sql.raw(`(${column} AT TIME ZONE 'Asia/Kolkata')::date`);
