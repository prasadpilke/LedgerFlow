import { useQuery } from '@tanstack/react-query';
import {
  ArrowLeftRight,
  Banknote,
  ClipboardCheck,
  FilePlus2,
  FileSpreadsheet,
  HandCoins,
  Package,
  PackageCheck,
  PlusCircle,
  Receipt,
  ShoppingCart,
  Store,
  type LucideIcon,
} from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { BarList, CHART_COLORS } from '../../components/charts/ChartCard';
import { PeriodBars, type BarPoint, type BarSeries } from '../../components/charts/PeriodBars';
import { AreaTile } from '../../components/layout/AreaTile';
import { PageHeader, Sheet, StatusBadge, Totals, type Total } from '../../components/ui/Card';
import { DateRange } from '../../components/ui/DateRange';
import { LoadError } from '../../components/ui/LoadError';
import { Select } from '../../components/ui/Select';
import { Tabs } from '../../components/ui/Tabs';
import type { AreaId } from '../../config/appNavigation';
import { salesDocStatus } from '../../lib/salesDocs';
import { useAuth } from '../../providers/AuthProvider';
import { apiClient } from '../../services/apiClient';
import type { SalesInvoice } from '../../types/api';
import { codeLabel, daysUntil, formatCurrency, formatDate, formatNumber, todayIso } from '../../utils/format';
import { stockText, type StockUnits } from '../../utils/stockUnits';

type DatePreset =
  | 'today'
  | 'yesterday'
  | 'last_7_days'
  | 'last_30_days'
  | 'this_month'
  | 'prev_month'
  | 'current_fy'
  | 'custom';

interface DashboardSummary {
  todaySales: string;
  monthlySales: string;
  monthlyCollected: string;
  rangeNetRevenue: string;
  rangeCogs: string;
  grossProfit: string;
  rangeExpenses: string;
  estimatedOperatingProfit: string;
  todayPurchases: string;
  rangePurchases: string;
  totalProducts: number;
  totalCustomers: number;
  totalSuppliers: number;
  currentStockValue: string;
  lowStockProducts: number;
  outOfStockCount: number;
  nearExpiryCount: number;
  pendingApprovalsCount: number;
  overdueReceivablesCount: number;
  outstandingReceivables: string;
  outstandingPayables: string;
  dateRange: { fromDate: string; toDate: string };
}

interface RecentActivityData {
  recentSales: Array<{
    id: string;
    invoice_number: string;
    customer_name_snapshot: string;
    invoice_date: string;
    grand_total: string;
    balance_due: string;
    status: SalesInvoice['status'];
  }>;
  recentPurchases: Array<{
    id: string;
    purchase_number: string;
    supplier_name_snapshot: string;
    purchase_date: string;
    grand_total: string;
    status: string;
  }>;
  lowStockList: Array<{
    id: string;
    name: string;
    sku: string;
    unit_short_name: string;
    loose_unit_short_name: string | null;
    pieces_per_unit: number | null;
    current_stock: string;
    min_stock_level: string;
  }>;
  topSellingProducts: Array<{
    product_id: string;
    product_name: string;
    sku: string;
    total_quantity: string;
    total_revenue: string;
  }>;
  pendingApprovals: Array<{
    id: string;
    entity_type: string;
    entity_id: string;
    reference_number: string | null;
    reason: string | null;
    requested_by_name: string;
  }>;
  nearExpiryBatches: Array<{
    id: string;
    batch_number: string;
    expiry_date: string;
    quantity_available: string;
    unit_short_name: string;
    loose_unit_short_name: string | null;
    pieces_per_unit: number | null;
    product_name: string;
    warehouse_name: string;
  }>;
  overdueInvoices: Array<{
    id: string;
    invoice_number: string;
    customer_name_snapshot: string;
    due_date: string;
    balance_due: string;
  }>;
}

type TrendRow = { date: string; total: string };

interface ChartsResponse {
  fromDate: string;
  toDate: string;
  salesTrend: TrendRow[];
  purchaseTrend: TrendRow[];
  expenseTrend: TrendRow[];
  categoryBreakdown: Array<{ category_name: string; revenue: string }>;
  paymentCollection: Array<{ payment_method: string; total: string; count: number }>;
}

const PRESETS: Array<{ value: DatePreset; label: string }> = [
  { value: 'today', label: 'Today' },
  { value: 'yesterday', label: 'Yesterday' },
  { value: 'last_7_days', label: 'Last 7 days' },
  { value: 'last_30_days', label: 'Last 30 days' },
  { value: 'this_month', label: 'This month' },
  { value: 'prev_month', label: 'Last month' },
  { value: 'current_fy', label: 'This financial year' },
  { value: 'custom', label: 'Choose dates' },
];

/** The jobs people open the app for, under their module. The first job someone may do becomes the big button. */
const STARTS: Array<{
  area: AreaId;
  heading: string;
  jobs: Array<{ label: string; to: string; permission: string; icon: LucideIcon }>;
}> = [
  {
    area: 'sell',
    heading: 'Sell',
    jobs: [
      { label: 'New invoice', to: '/sales/new', permission: 'invoices:create', icon: FilePlus2 },
      { label: 'Counter sale', to: '/sales/pos', permission: 'pos:create', icon: Store },
      { label: 'New quotation', to: '/sales/quotations?new=1', permission: 'quotations:create', icon: FileSpreadsheet },
    ],
  },
  {
    area: 'buy',
    heading: 'Buy',
    jobs: [
      { label: 'New purchase', to: '/purchases/new', permission: 'purchase_bills:create', icon: PlusCircle },
      { label: 'Order goods', to: '/purchases/orders?new=1', permission: 'purchase_orders:create', icon: ShoppingCart },
      { label: 'Receive goods', to: '/purchases/receipts?new=1', permission: 'goods_receipts:create', icon: PackageCheck },
    ],
  },
  {
    area: 'stock',
    heading: 'Stock',
    jobs: [
      { label: 'Add a product', to: '/inventory/products?new=1', permission: 'products:create', icon: Package },
      { label: 'Move stock', to: '/inventory/transfers?new=1', permission: 'warehouse_transfers:create', icon: ArrowLeftRight },
      { label: 'Count stock', to: '/inventory/stock-counts?new=1', permission: 'stock_adjustments:create', icon: ClipboardCheck },
    ],
  },
  {
    area: 'money',
    heading: 'Money',
    jobs: [
      { label: 'Take a payment', to: '/sales/receipts-refunds?new=1', permission: 'payment_receipts:create', icon: HandCoins },
      { label: 'Pay a supplier', to: '/purchases/payouts?new=1', permission: 'payments_made:create', icon: Banknote },
      { label: 'Add an expense', to: '/finance/expenses?new=1', permission: 'expenses:create', icon: Receipt },
    ],
  },
];

const DAY_MS = 86_400_000;

function daysLate(dueDate: string): string {
  const days = Math.max(1, -daysUntil(dueDate));
  return days === 1 ? '1 day late' : `${days} days late`;
}

/** One group of bars for each day, or for each month when the period is longer than a month. */
function toBarPoints(charts: ChartsResponse, trends: TrendRow[][]): BarPoint[] {
  const from = Date.parse(charts.fromDate);
  const to = Date.parse(charts.toDate);
  const monthly = (to - from) / DAY_MS > 31;
  const keyOf = (date: string) => date.slice(0, monthly ? 7 : 10);
  const show = (date: Date, format: Intl.DateTimeFormatOptions) =>
    date.toLocaleDateString('en-IN', { ...format, timeZone: 'UTC' });

  const points = new Map<string, BarPoint>();
  for (let time = from; time <= to; time += DAY_MS) {
    const date = new Date(time);
    const key = keyOf(date.toISOString());
    if (points.has(key)) continue;
    points.set(key, {
      label: show(date, monthly ? { month: 'short' } : { day: 'numeric' }),
      title: show(date, monthly ? { month: 'long', year: 'numeric' } : { weekday: 'short', day: 'numeric', month: 'short' }),
      values: trends.map(() => 0),
    });
  }
  trends.forEach((rows, i) => {
    for (const row of rows) {
      const point = points.get(keyOf(row.date));
      if (point) point.values[i] += Number(row.total);
    }
  });
  return [...points.values()];
}

const stripLink = 'shrink-0 text-sm font-semibold text-brand underline underline-offset-4 hover:no-underline';
const rowLink = 'flex items-baseline justify-between gap-3 px-4 py-2.5 hover:bg-surface-subtle transition-colors';

function EmptyRow({ children }: { children: ReactNode }) {
  return <p className="px-4 py-6 text-sm text-ink-secondary">{children}</p>;
}

/** One line of an account: what it is on the left, the amount on the right. */
function AccountLine({ label, note, value }: { label: string; note?: string; value: string }) {
  return (
    <div className="flex items-baseline justify-between gap-3 px-4 py-2.5">
      <dt className="min-w-0 text-sm text-ink">
        {label}
        {note && <span className="block text-xs text-ink-secondary">{note}</span>}
      </dt>
      <dd className="shrink-0 text-base font-semibold text-ink">{value}</dd>
    </div>
  );
}

interface AttentionRow {
  key: string;
  to: string;
  title: string;
  note: string;
  value?: string;
}

function AttentionSheet({
  title,
  count,
  allTo,
  rows,
  tone = 'text-ink',
}: {
  title: string;
  count: number;
  allTo: string;
  rows: AttentionRow[];
  tone?: string;
}) {
  return (
    <Sheet title={`${title} (${count})`} action={<Link to={allTo} className={stripLink}>See all</Link>}>
      <ul className="divide-y divide-line">
        {rows.slice(0, 4).map((row) => (
          <li key={row.key}>
            <Link to={row.to} className={rowLink}>
              <span className="min-w-0">
                <span className="block text-sm font-semibold text-ink">{row.title}</span>
                <span className="block text-sm text-ink-secondary">{row.note}</span>
              </span>
              {row.value && <span className={`shrink-0 text-sm font-semibold ${tone}`}>{row.value}</span>}
            </Link>
          </li>
        ))}
      </ul>
    </Sheet>
  );
}

/** What someone can start in one module, in the module's colour. */
function StartPanel({ area, heading, jobs }: (typeof STARTS)[number]) {
  const [first, ...others] = jobs;
  if (!first) return null;
  return (
    <section data-area={area} aria-label={heading} className="p-4 sm:p-5 bg-surface border border-line rounded-lg shadow-card">
      <h2 className="mb-3.5 flex items-center gap-2.5 text-lg font-bold">
        <AreaTile area={area} />
        {heading}
      </h2>
      <Link
        to={first.to}
        className="min-h-12 px-3 sm:px-4 py-2 flex items-center gap-2.5 rounded-md bg-accent text-accent-on font-semibold shadow-button hover:bg-accent-hover transition-colors"
      >
        <first.icon className="h-5 w-5 shrink-0 max-sm:hidden" strokeWidth={1.75} />
        {first.label}
      </Link>
      {others.length > 0 && (
        <ul className="mt-1.5 -mb-1.5">
          {others.map((job) => (
            <li key={job.to}>
              <Link
                to={job.to}
                className="min-h-11 sm:px-4 flex items-center gap-2.5 text-sm font-medium text-ink hover:text-brand hover:underline underline-offset-4"
              >
                <job.icon className="h-5 w-5 shrink-0 text-accent-ink" strokeWidth={1.75} />
                {job.label}
              </Link>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/** How a product of the dashboard answer is counted. */
const unitsOf = (row: {
  unit_short_name: string;
  loose_unit_short_name: string | null;
  pieces_per_unit: number | null;
}): StockUnits => ({
  unitShortName: row.unit_short_name,
  looseUnitShortName: row.loose_unit_short_name,
  piecesPerUnit: row.pieces_per_unit,
});

export function DashboardPage() {
  const { activeOrg, hasPermission } = useAuth();
  const currency = activeOrg?.currency || 'INR';

  const [preset, setPreset] = useState<DatePreset>('this_month');
  const today = todayIso();
  const [fromDate, setFromDate] = useState(`${today.slice(0, 7)}-01`);
  const [toDate, setToDate] = useState(today);
  const [billTab, setBillTab] = useState<'sales' | 'purchases'>('sales');

  const queryParams =
    preset === 'custom'
      ? `fromDate=${fromDate}&toDate=${toDate}`
      : `preset=${preset}`;

  const summaryQ = useQuery({
    queryKey: ['dashboard-summary', activeOrg?.organizationId, preset, fromDate, toDate],
    queryFn: () => apiClient.get<DashboardSummary>(`/dashboard/summary?${queryParams}`),
  });

  const activityQ = useQuery({
    queryKey: ['dashboard-activity', activeOrg?.organizationId, preset, fromDate, toDate],
    queryFn: () => apiClient.get<RecentActivityData>(`/dashboard/recent-activity?${queryParams}`),
  });

  const chartsQ = useQuery({
    queryKey: ['dashboard-charts', activeOrg?.organizationId, preset, fromDate, toDate],
    queryFn: () => apiClient.get<ChartsResponse>(`/dashboard/sales-chart?${queryParams}`),
  });

  // Same rules as dashboard.routes.ts. An owner passes every check.
  const canViewFinancials = hasPermission('reports:view');
  const canViewSales = hasPermission('invoices:view', 'reports:view');
  const canViewPurchases = hasPermission('purchase_bills:view', 'reports:view');
  const canViewExpenses = hasPermission('expenses:view', 'reports:view');
  const canViewApprovals = hasPermission('approvals:view');
  const canViewMoney = canViewSales || canViewPurchases || canViewExpenses;

  const s = summaryQ.data;
  const act = activityQ.data;
  const charts = chartsQ.data;
  // Dots while a number is on its way, so nobody reads a zero that is not true.
  const money = (amount: string | number | null | undefined) =>
    amount === undefined ? '…' : formatCurrency(amount, currency);

  const starts = STARTS.map((g) => ({ ...g, jobs: g.jobs.filter((j) => hasPermission(j.permission)) })).filter(
    (g) => g.jobs.length > 0,
  );

  const headline: Total[] = [
    ...(canViewSales
      ? [
          { label: 'Sold today', value: money(s?.todaySales) },
          {
            label: 'Customers owe you',
            value: money(s?.outstandingReceivables),
            note: s?.overdueReceivablesCount ? (
              <span className="font-semibold text-status-errorText">
                {s.overdueReceivablesCount === 1 ? '1 bill is late' : `${s.overdueReceivablesCount} bills are late`}
              </span>
            ) : undefined,
          },
        ]
      : []),
    ...(canViewPurchases ? [{ label: 'You owe suppliers', value: money(s?.outstandingPayables) }] : []),
    canViewFinancials
      ? { label: 'Your stock is worth', value: money(s?.currentStockValue) }
      : { label: 'Products you keep', value: s ? formatNumber(s.totalProducts) : '…' },
  ];

  const approvals = canViewApprovals ? (act?.pendingApprovals ?? []) : [];
  const lateBills = canViewSales ? (act?.overdueInvoices ?? []) : [];
  const lowStock = act?.lowStockList ?? [];
  const expiring = act?.nearExpiryBatches ?? [];
  const allClear =
    act !== undefined && approvals.length + lateBills.length + lowStock.length + expiring.length === 0;

  const trends: Array<BarSeries & { rows: TrendRow[] }> = [
    ...(canViewSales ? [{ label: 'Sales', color: CHART_COLORS.sales, rows: charts?.salesTrend ?? [] }] : []),
    ...(canViewPurchases ? [{ label: 'Purchases', color: CHART_COLORS.purchases, rows: charts?.purchaseTrend ?? [] }] : []),
    ...(canViewExpenses ? [{ label: 'Expenses', color: CHART_COLORS.expenses, rows: charts?.expenseTrend ?? [] }] : []),
  ];
  const nothingInPeriod = trends.every((t) => t.rows.length === 0);
  const periodDates = charts ? `${formatDate(charts.fromDate)} to ${formatDate(charts.toDate)}` : '';

  const categories = charts?.categoryBreakdown ?? [];
  const collections = charts?.paymentCollection ?? [];

  const shownBills = canViewSales && (billTab === 'sales' || !canViewPurchases) ? 'sales' : 'purchases';
  const bills =
    shownBills === 'sales'
      ? (act?.recentSales ?? []).map((b) => ({
          id: b.id,
          to: `/sales/invoices/${b.id}`,
          party: b.customer_name_snapshot,
          number: b.invoice_number,
          date: b.invoice_date,
          total: b.grand_total,
          status: salesDocStatus({ status: b.status, balanceDue: b.balance_due }),
        }))
      : (act?.recentPurchases ?? []).map((b) => ({
          id: b.id,
          to: `/purchases/${b.id}`,
          party: b.supplier_name_snapshot,
          number: b.purchase_number,
          date: b.purchase_date,
          total: b.grand_total,
          status: b.status,
        }));

  return (
    <div className="space-y-8">
      <div>
        <PageHeader
          title="Today"
          subtitle={new Date().toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}
        />
        <Totals large items={headline} />
        {starts.length > 0 && (
          <nav aria-label="Start something" className="mt-5 grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
            {starts.map((g) => (
              <StartPanel key={g.area} {...g} />
            ))}
          </nav>
        )}
      </div>

      {(summaryQ.isError || activityQ.isError || chartsQ.isError) && (
        <LoadError
          onRetry={() => {
            void summaryQ.refetch();
            void activityQ.refetch();
            void chartsQ.refetch();
          }}
        />
      )}

      <section aria-labelledby="attention">
        <h2 id="attention" className="text-xl font-bold mb-3">
          Needs attention
        </h2>
        {!act && !activityQ.isError && <p className="text-sm text-ink-secondary">Loading…</p>}
        {allClear && (
          <p className="text-sm font-semibold text-status-successText">Nothing is late, running low or waiting for you.</p>
        )}
        <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,300px),1fr))] gap-4 items-start [&>:only-child]:max-w-2xl">
          {approvals.length > 0 && (
            <AttentionSheet
              title="Waiting for a yes or no"
              count={s?.pendingApprovalsCount ?? approvals.length}
              allTo="/approvals"
              rows={approvals.map((a) => ({
                key: a.id,
                to: '/approvals',
                title: `${codeLabel(a.entity_type)} ${a.reference_number ?? ''}`,
                note: `${a.requested_by_name}: ${a.reason ?? 'needs your approval'}`,
              }))}
            />
          )}
          {lateBills.length > 0 && (
            <AttentionSheet
              title="Late payments"
              tone="text-status-errorText"
              count={s?.overdueReceivablesCount ?? lateBills.length}
              allTo={canViewFinancials ? '/finance/ageing' : '/sales/invoices'}
              rows={lateBills.map((b) => ({
                key: b.id,
                to: `/sales/invoices/${b.id}`,
                title: b.customer_name_snapshot,
                note: `${b.invoice_number}, ${daysLate(b.due_date)}`,
                value: money(b.balance_due),
              }))}
            />
          )}
          {lowStock.length > 0 && (
            <AttentionSheet
              title="Running low"
              tone="text-status-warningText"
              count={s?.lowStockProducts ?? lowStock.length}
              allTo="/inventory/stock"
              rows={lowStock.map((p) => ({
                key: p.id,
                to: `/inventory/products/${p.id}`,
                title: p.name,
                note:
                  Number(p.min_stock_level) > 0
                    ? `Keep at least ${stockText(p.min_stock_level, unitsOf(p))}`
                    : p.sku,
                value: `${stockText(p.current_stock, unitsOf(p))} left`,
              }))}
            />
          )}
          {expiring.length > 0 && (
            <AttentionSheet
              title="Expiring soon"
              tone="text-status-warningText"
              count={s?.nearExpiryCount ?? expiring.length}
              allTo="/inventory/batches"
              rows={expiring.map((b) => ({
                key: b.id,
                to: '/inventory/batches',
                title: b.product_name,
                note: `${stockText(b.quantity_available, unitsOf(b))}, batch ${b.batch_number}, ${b.warehouse_name}`,
                value: formatDate(b.expiry_date),
              }))}
            />
          )}
        </div>
      </section>

      {canViewMoney && (
        <section aria-labelledby="period">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
            <h2 id="period" className="text-xl font-bold">
              How it is going
            </h2>
            <div className="flex flex-wrap items-center gap-2">
              <div className="w-48">
                <Select
                  searchable={false}
                  aria-label="Period"
                  value={preset}
                  onChange={(e) => setPreset(e.target.value as DatePreset)}
                >
                  {PRESETS.map((p) => (
                    <option key={p.value} value={p.value}>
                      {p.label}
                    </option>
                  ))}
                </Select>
              </div>
              {preset === 'custom' && (
                <DateRange
                  from={fromDate}
                  to={toDate}
                  onChange={(from, to) => {
                    setFromDate(from);
                    setToDate(to);
                  }}
                />
              )}
            </div>
          </div>

          <div className="grid lg:grid-cols-[minmax(0,4fr)_minmax(0,8fr)] gap-4 items-start">
            <Sheet title="Money">
              <dl className="divide-y divide-line">
                {canViewSales && (
                  <>
                    <AccountLine label="Sales" value={money(s?.monthlySales)} />
                    <AccountLine label="Already paid by customers" note="For these sales" value={money(s?.monthlyCollected)} />
                  </>
                )}
                {canViewPurchases && <AccountLine label="Purchases" value={money(s?.rangePurchases)} />}
                {canViewExpenses && <AccountLine label="Expenses" value={money(s?.rangeExpenses)} />}
                {canViewFinancials && (
                  <>
                    <AccountLine label="Gross profit" note="Sales before GST, less the cost of goods" value={money(s?.grossProfit)} />
                    <AccountLine label="Left after expenses" note="An estimate" value={money(s?.estimatedOperatingProfit)} />
                  </>
                )}
              </dl>
            </Sheet>

            <Sheet title="Day by day">
              {!charts || nothingInPeriod ? (
                <EmptyRow>{charts ? 'Nothing was recorded in this period.' : 'Loading…'}</EmptyRow>
              ) : (
                <PeriodBars
                  caption={periodDates}
                  series={trends}
                  points={toBarPoints(charts, trends.map((t) => t.rows))}
                  currency={currency}
                />
              )}
            </Sheet>
          </div>

          <div className="mt-4 grid lg:grid-cols-2 gap-4 items-start">
            {(canViewSales || canViewPurchases) && (
              <Sheet
                title="Latest bills"
                action={
                  <Link to={shownBills === 'sales' ? '/sales/invoices' : '/purchases'} className={stripLink}>
                    See all
                  </Link>
                }
              >
                {canViewSales && canViewPurchases && (
                  <Tabs
                    label="Latest bills"
                    tabs={[
                      { id: 'sales', label: 'Invoices' },
                      { id: 'purchases', label: 'Purchases' },
                    ]}
                    value={billTab}
                    onChange={setBillTab}
                    className="px-2"
                  />
                )}
                {bills.length === 0 ? (
                  <EmptyRow>
                    {shownBills === 'sales' ? 'No invoices in this period.' : 'No purchases in this period.'}
                  </EmptyRow>
                ) : (
                  <ul className="divide-y divide-line">
                    {bills.map((b) => (
                      <li key={b.id}>
                        <Link to={b.to} className={rowLink}>
                          <span className="min-w-0">
                            <span className="block text-sm font-semibold text-ink truncate">{b.party}</span>
                            <span className="block text-sm text-ink-secondary truncate">
                              {b.number}, {formatDate(b.date)}
                            </span>
                          </span>
                          <span className="shrink-0 text-right">
                            <span className="block text-sm font-semibold text-ink">{money(b.total)}</span>
                            <StatusBadge status={b.status} />
                          </span>
                        </Link>
                      </li>
                    ))}
                  </ul>
                )}
              </Sheet>
            )}

            {canViewFinancials && (
              <Sheet
                title="Best sellers"
                action={
                  <Link to="/reports/sales" className={stripLink}>
                    See the report
                  </Link>
                }
              >
                {(act?.topSellingProducts ?? []).length === 0 ? (
                  <EmptyRow>Nothing was sold in this period.</EmptyRow>
                ) : (
                  <ul className="divide-y divide-line">
                    {act?.topSellingProducts.map((p) => (
                      <li key={p.product_id}>
                        <Link to={`/inventory/products/${p.product_id}`} className={rowLink}>
                          <span className="min-w-0">
                            <span className="block text-sm font-semibold text-ink truncate">{p.product_name}</span>
                            <span className="block text-sm text-ink-secondary truncate">
                              {formatNumber(p.total_quantity)} sold, {p.sku}
                            </span>
                          </span>
                          <span className="shrink-0 text-sm font-semibold text-ink">{money(p.total_revenue)}</span>
                        </Link>
                      </li>
                    ))}
                  </ul>
                )}
              </Sheet>
            )}

            {canViewFinancials && (
              <Sheet title="Sales by category">
                {categories.length === 0 ? (
                  <EmptyRow>Nothing was sold in this period.</EmptyRow>
                ) : (
                  <BarList
                    items={categories.slice(0, 5).map((c) => ({ label: c.category_name, value: Number(c.revenue) }))}
                    color={CHART_COLORS.sales}
                    format={money}
                  />
                )}
              </Sheet>
            )}

            {canViewSales && (
              <Sheet title="How customers paid">
                {collections.length === 0 ? (
                  <EmptyRow>No money came in during this period.</EmptyRow>
                ) : (
                  <dl className="divide-y divide-line">
                    {collections.map((c) => (
                      <AccountLine
                        key={c.payment_method}
                        label={codeLabel(c.payment_method)}
                        note={c.count === 1 ? '1 payment' : `${c.count} payments`}
                        value={money(c.total)}
                      />
                    ))}
                  </dl>
                )}
              </Sheet>
            )}
          </div>
        </section>
      )}
    </div>
  );
}
