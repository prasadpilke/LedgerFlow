import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import {
  CartesianGrid,
  Legend,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  BarList,
  CHART_COLORS,
  ChartCard,
  ChartTooltip,
  legendText,
} from '../../../components/charts/ChartCard';
import { Totals } from '../../../components/ui/Card';
import { DateRange } from '../../../components/ui/DateRange';
import { LoadError } from '../../../components/ui/LoadError';
import { Select } from '../../../components/ui/Select';
import { useAuth } from '../../../providers/AuthProvider';
import { apiClient } from '../../../services/apiClient';
import { formatCurrency, formatDate, formatNumber, formatShortAmount, todayIso } from '../../../utils/format';

export type AnalyticsRange = '7d' | '30d' | '90d' | 'fy' | 'custom';

interface AnalyticsPayload {
  dateRange: { range: AnalyticsRange; fromDate: string; toDate: string };
  kpis: {
    totalRevenue: string;
    grossRevenue: string;
    totalPurchases: string;
    totalExpenses: string;
    netProfit: string;
    profitMarginPct: number;
    receivables: string;
    inventoryValuation: string;
    revenueChangePct: number | null;
    purchasesChangePct: number | null;
    expensesChangePct: number | null;
    netProfitChangePct: number | null;
    profitMarginDeltaPct: number;
  };
  trend: Array<{
    period: string;
    revenue: number;
    expenses: number;
    netProfit: number;
    collections: number;
  }>;
  topProducts: Array<{
    productId: string;
    name: string;
    sku: string;
    unitsSold: number;
    revenue: number;
  }>;
  slowMovingProducts: Array<{
    productId: string;
    name: string;
    sku: string;
    stock: number;
    stockValue: number;
    unitsSold: number;
  }>;
  expenseByCategory: Array<{ category: string; amount: number; percentage: number }>;
  gstSplit: {
    gstSales: number;
    nonGstSales: number;
    cgst: number;
    sgst: number;
    igst: number;
  };
  receivablesAgeing: {
    current: number;
    days30: number;
    days60: number;
    days90Plus: number;
  };
  stockByCategory: Array<{ category: string; stockValue: number; skuCount: number }>;
  decisions: Array<{
    id: string;
    severity: 'high' | 'medium' | 'positive';
    category: string;
    title: string;
    insight: string;
    suggestedAction: string;
    actionRoute: string;
  }>;
}

const RANGES: Array<{ id: AnalyticsRange; label: string }> = [
  { id: '7d', label: 'Last 7 days' },
  { id: '30d', label: 'Last 30 days' },
  { id: '90d', label: 'Last 90 days' },
  { id: 'fy', label: 'This financial year' },
  { id: 'custom', label: 'Choose dates' },
];

/** The server picks the suggestions. Their titles and links are worded here. */
const SUGGESTIONS: Record<string, { title: string; action: string }> = {
  'low-stock-reorder': { title: 'Order more stock', action: 'Open purchase orders' },
  'overdue-receivables': { title: 'Collect late payments', action: 'Open dues' },
  'dead-stock-clearance': { title: 'Clear what is not selling', action: 'Open products' },
  'expense-margin-watch': { title: 'Look at your expenses', action: 'Open expenses' },
  'top-performer-opportunity': { title: 'Keep your best seller ready', action: 'Open invoices' },
};

function changeNote(pct: number | null): string {
  if (pct === null) return 'Nothing in the period before';
  if (pct === 0) return 'Same as the period before';
  return `${formatNumber(Math.abs(pct), 1)}% ${pct > 0 ? 'more' : 'less'} than the period before`;
}

/** "2026-12-15" -> "15 Dec", "2026-12" -> "Dec 2026" */
function periodLabel(period: string): string {
  const isDay = period.length > 7;
  return new Date(isDay ? period : `${period}-01`).toLocaleDateString('en-IN', {
    timeZone: 'UTC',
    ...(isDay ? { day: 'numeric', month: 'short' } : { month: 'short', year: 'numeric' }),
  });
}

/** The server sends only the days (or months) with an entry. The others are zero, and the lines must show that. */
function everyPeriod({ trend, dateRange }: AnalyticsPayload): AnalyticsPayload['trend'] {
  const length = trend[0]?.period.length ?? 10;
  const byPeriod = new Map(trend.map((t) => [t.period, t]));
  const all: AnalyticsPayload['trend'] = [];
  for (const day = new Date(dateRange.fromDate); day <= new Date(dateRange.toDate); day.setUTCDate(day.getUTCDate() + 1)) {
    const period = day.toISOString().slice(0, length);
    if (all.at(-1)?.period !== period) {
      all.push(byPeriod.get(period) ?? { period, revenue: 0, expenses: 0, netProfit: 0, collections: 0 });
    }
  }
  return all;
}

/** The report with charts and advice. */
export function VisualAnalyticsTab() {
  const { activeOrg } = useAuth();
  const currency = activeOrg?.currency || 'INR';
  const money = (amount: string | number | undefined) =>
    amount === undefined ? '…' : formatCurrency(amount, currency);

  const [range, setRange] = useState<AnalyticsRange>('30d');
  const [customStart, setCustomStart] = useState(`${todayIso().slice(0, 7)}-01`);
  const [customEnd, setCustomEnd] = useState(todayIso());

  const analyticsQ = useQuery({
    queryKey: ['business-analytics', activeOrg?.organizationId, range, customStart, customEnd],
    queryFn: () => {
      const params = new URLSearchParams({ range });
      if (range === 'custom') {
        params.set('startDate', customStart);
        params.set('endDate', customEnd);
      }
      return apiClient.get<AnalyticsPayload>(`/reports/analytics?${params.toString()}`);
    },
  });

  const d = analyticsQ.data;
  const isLoading = analyticsQ.isLoading;
  const tick = { fontSize: 13, fill: CHART_COLORS.axis };

  const dues = d
    ? [
        { label: 'Not due yet, or up to 30 days late', value: d.receivablesAgeing.current },
        { label: '31 to 60 days late', value: d.receivablesAgeing.days30 },
        { label: '61 to 90 days late', value: d.receivablesAgeing.days60 },
        { label: 'More than 90 days late', value: d.receivablesAgeing.days90Plus },
      ]
    : [];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-3 no-print">
        <div className="w-52">
          <Select
            searchable={false}
            aria-label="Period"
            value={range}
            onChange={(e) => setRange(e.target.value as AnalyticsRange)}
          >
            {RANGES.map((r) => (
              <option key={r.id} value={r.id}>
                {r.label}
              </option>
            ))}
          </Select>
        </div>
        {range === 'custom' ? (
          <DateRange
            from={customStart}
            to={customEnd}
            onChange={(from, to) => {
              setCustomStart(from);
              setCustomEnd(to);
            }}
          />
        ) : (
          d && (
            <span className="text-sm text-ink-secondary">
              {formatDate(d.dateRange.fromDate)} to {formatDate(d.dateRange.toDate)}
            </span>
          )
        )}
      </div>

      {analyticsQ.isError && <LoadError onRetry={() => void analyticsQ.refetch()} />}

      <Totals
        items={[
          { label: 'Sales before GST', value: money(d?.kpis.totalRevenue), note: d && changeNote(d.kpis.revenueChangePct) },
          { label: 'Expenses', value: money(d?.kpis.totalExpenses), note: d && changeNote(d.kpis.expensesChangePct) },
          {
            label: 'Net profit',
            value: money(d?.kpis.netProfit),
            note:
              d &&
              (Number(d.kpis.netProfit) < 0
                ? 'Your costs were more than your sales'
                : `${d.kpis.profitMarginPct}% of sales. ${changeNote(d.kpis.netProfitChangePct)}`),
            tone: Number(d?.kpis.netProfit ?? 0) < 0 ? 'error' : undefined,
          },
          { label: 'Customers owe you', value: money(d?.kpis.receivables), note: 'On bills not fully paid' },
          { label: 'Your stock is worth', value: money(d?.kpis.inventoryValuation), note: 'At what it cost you' },
        ]}
      />

      <section>
        <h2 className="text-xl font-bold mb-3">What to do next</h2>
        {!d || d.decisions.length === 0 ? (
          <p className="text-sm text-ink-secondary">
            Nothing to suggest for this period. A suggestion appears when stock runs low, a payment is more than 30 days
            late, or costs go up.
          </p>
        ) : (
          <ul className="grid sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {d.decisions.map((dec) => {
              const words = SUGGESTIONS[dec.id];
              return (
                <li key={dec.id} className="p-4 flex flex-col items-start gap-2 border border-line border-t-2 border-t-brand rounded-b-md">
                  <h3 className="text-base font-semibold text-ink">{words?.title ?? dec.title}</h3>
                  <p className="text-sm">{dec.insight}</p>
                  <Link to={dec.actionRoute} className="mt-auto pt-1 text-sm font-semibold text-brand underline underline-offset-4 hover:no-underline">
                    {words?.action ?? dec.suggestedAction}
                  </Link>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 items-start">
        <ChartCard
          title="Sales, expenses and profit"
          isLoading={isLoading}
          isEmpty={!d || d.trend.length === 0}
          className="lg:col-span-2"
        >
          <div className="h-80 pl-1 pr-3 py-4">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart
                data={d ? everyPeriod(d).map((t) => ({ ...t, label: periodLabel(t.period) })) : []}
                margin={{ top: 4, right: 8, left: 0, bottom: 0 }}
              >
                <CartesianGrid stroke={CHART_COLORS.grid} vertical={false} />
                <XAxis dataKey="label" tick={tick} tickLine={false} axisLine={{ stroke: CHART_COLORS.grid }} minTickGap={16} />
                <YAxis
                  tickFormatter={(v) => formatShortAmount(Number(v), currency)}
                  tick={tick}
                  tickLine={false}
                  axisLine={false}
                  width={64}
                />
                <Tooltip content={<ChartTooltip />} />
                <Legend verticalAlign="top" align="left" height={32} formatter={legendText} itemSorter={null} />
                <Line dataKey="revenue" name="Sales" stroke={CHART_COLORS.sales} strokeWidth={2} dot={false} />
                <Line dataKey="expenses" name="Expenses" stroke={CHART_COLORS.expenses} strokeWidth={2} dot={false} />
                <Line
                  dataKey="netProfit"
                  name="Net profit"
                  stroke={CHART_COLORS.profit}
                  strokeWidth={2}
                  strokeDasharray="6 4"
                  dot={false}
                />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </ChartCard>

        <ChartCard
          title="Best sellers"
          isLoading={isLoading}
          isEmpty={!d || d.topProducts.length === 0}
          emptyMessage="Nothing was sold in this period."
        >
          <BarList
            items={(d?.topProducts ?? []).map((p) => ({
              label: p.name,
              value: p.revenue,
              note: `${formatNumber(p.unitsSold)} sold`,
            }))}
            color={CHART_COLORS.sales}
            format={money}
          />
        </ChartCard>

        <ChartCard
          title="Where the money went"
          isLoading={isLoading}
          isEmpty={!d || d.expenseByCategory.length === 0}
          emptyMessage="No expenses in this period."
        >
          <BarList
            items={(d?.expenseByCategory ?? []).map((e) => ({
              label: e.category,
              value: e.amount,
              note: `${formatNumber(e.percentage, 1)}%`,
            }))}
            color={CHART_COLORS.expenses}
            format={money}
          />
        </ChartCard>

        <ChartCard
          title="What customers owe you"
          isLoading={isLoading}
          isEmpty={!dues.some((b) => b.value > 0)}
          emptyMessage="No customer owes you anything."
          action={
            <Link to="/finance/ageing" className="shrink-0 text-sm font-semibold underline underline-offset-4 hover:no-underline">
              Open dues
            </Link>
          }
        >
          <BarList items={dues} color={CHART_COLORS.dues} format={money} />
        </ChartCard>

        <ChartCard
          title="Your stock by category"
          note="What it cost you, as of now"
          isLoading={isLoading}
          isEmpty={!d || d.stockByCategory.length === 0}
          emptyMessage="You have no stock yet."
        >
          <BarList
            items={(d?.stockByCategory ?? []).map((c) => ({
              label: c.category,
              value: c.stockValue,
              note: c.skuCount === 1 ? '1 product' : `${c.skuCount} products`,
            }))}
            color={CHART_COLORS.stock}
            format={money}
          />
        </ChartCard>

        <ChartCard
          title="Sales with and without GST"
          note={
            d &&
            `CGST ${money(d.gstSplit.cgst)}, SGST ${money(d.gstSplit.sgst)}, IGST ${money(d.gstSplit.igst)}`
          }
          isLoading={isLoading}
          isEmpty={!d || d.gstSplit.gstSales + d.gstSplit.nonGstSales <= 0}
          emptyMessage="Nothing was sold in this period."
        >
          <BarList
            items={[
              { label: 'With GST', value: d?.gstSplit.gstSales ?? 0 },
              { label: 'Without GST', value: d?.gstSplit.nonGstSales ?? 0 },
            ]}
            color={CHART_COLORS.sales}
            format={money}
          />
        </ChartCard>
      </div>
    </div>
  );
}
