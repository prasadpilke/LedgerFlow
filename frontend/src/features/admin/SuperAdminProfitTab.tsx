import { useQuery } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import {
  Bar,
  BarChart,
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
} from '../../components/charts/ChartCard';
import { Sheet, Totals } from '../../components/ui/Card';
import { DataTable, type ColumnDef } from '../../components/ui/DataTable';
import { LoadError } from '../../components/ui/LoadError';
import { Select } from '../../components/ui/Select';
import { apiClient } from '../../services/apiClient';
import { formatCurrency, formatShortAmount } from '../../utils/format';

type AdminRange = '30d' | '90d' | 'fy' | 'all';

interface ProfitShareRow {
  organizationId: string;
  organizationName: string;
  ownerName: string;
  ownerEmail: string;
  totalRevenue: number;
  totalExpenses: number;
  netProfit: number;
  profitMarginPct: number;
  profitSharePct: number;
}

interface ProfitSharePayload {
  range: AdminRange;
  platformSummary: {
    totalPlatformRevenue: number;
    totalPlatformExpenses: number;
    totalPlatformNetProfit: number;
    avgProfitMargin: number;
    activeOrganizationsCount: number;
  };
  ownerProfitShare: ProfitShareRow[];
  monthlyPlatformTrend: Array<{
    month: string;
    totalRevenue: number;
    totalNetProfit: number;
    activeBusinesses: number;
  }>;
}

const ADMIN_RANGES: Array<{ id: AdminRange; label: string }> = [
  { id: '30d', label: 'Last 30 days' },
  { id: '90d', label: 'Last 90 days' },
  { id: 'fy', label: 'This financial year' },
  { id: 'all', label: 'All time' },
];

const NO_SALES = 'No business has made a sale in this period.';

const columns: ColumnDef<ProfitShareRow & { rank: number }>[] = [
  {
    key: 'organizationName',
    header: 'Business',
    render: (r) => (
      <span className="font-semibold">
        {r.rank}. {r.organizationName}
      </span>
    ),
  },
  {
    key: 'ownerName',
    header: 'Owner',
    render: (r) => (
      <>
        {r.ownerName}
        <span className="block text-ink-secondary">{r.ownerEmail}</span>
      </>
    ),
  },
  { key: 'totalRevenue', header: 'Sales', align: 'right', render: (r) => formatCurrency(r.totalRevenue) },
  {
    key: 'netProfit',
    header: 'Net profit',
    align: 'right',
    render: (r) => (
      <span className={`font-semibold ${r.netProfit >= 0 ? 'text-status-successText' : 'text-status-errorText'}`}>
        {formatCurrency(r.netProfit)}
      </span>
    ),
  },
  { key: 'profitMarginPct', header: 'Margin', align: 'right', render: (r) => `${r.profitMarginPct}%` },
  { key: 'profitSharePct', header: 'Share of all profit', align: 'right', render: (r) => `${r.profitSharePct}%` },
];

/** Sales and profit of all businesses in a period. The Businesses page uses the same figures for its totals. */
export const profitShareQuery = (range: AdminRange) => ({
  queryKey: ['admin-profit-share', range],
  queryFn: () => apiClient.get<ProfitSharePayload>(`/admin/analytics/profit-share?range=${range}`),
});

/** Income, costs and profit share of every business. */
export function SuperAdminProfitTab() {
  const [range, setRange] = useState<AdminRange>('fy');

  const q = useQuery(profitShareQuery(range));

  const data = q.data;
  const summary = data?.platformSummary;
  const topPerformer = data?.ownerProfitShare[0];
  const tick = { fontSize: 13, fill: CHART_COLORS.axis };

  /** The five that earn the most, with everyone else added up on one last line. */
  const profitShare = useMemo(() => {
    const earning = (data?.ownerProfitShare ?? []).filter((o) => o.netProfit > 0);
    const shown = earning.length > 6 ? earning.slice(0, 5) : earning;
    const others = earning.slice(shown.length);
    const items = shown.map((o) => ({ label: o.organizationName, value: o.netProfit, note: `${o.profitSharePct}%` }));
    if (others.length > 0) {
      items.push({
        label: `${others.length} others`,
        value: others.reduce((sum, o) => sum + o.netProfit, 0),
        note: `${others.reduce((sum, o) => sum + o.profitSharePct, 0).toFixed(1)}%`,
      });
    }
    return items;
  }, [data]);

  const topBusinesses = useMemo(
    () =>
      (data?.ownerProfitShare ?? []).slice(0, 8).map((o) => ({
        name: o.organizationName.length > 18 ? `${o.organizationName.slice(0, 16)}…` : o.organizationName,
        totalRevenue: o.totalRevenue,
        netProfit: o.netProfit,
      })),
    [data],
  );

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-3">
        <div className="w-52">
          <Select
            searchable={false}
            aria-label="Period"
            value={range}
            onChange={(e) => setRange(e.target.value as AdminRange)}
          >
            {ADMIN_RANGES.map((r) => (
              <option key={r.id} value={r.id}>
                {r.label}
              </option>
            ))}
          </Select>
        </div>
        {summary && (
          <span className="text-sm text-ink-secondary">
            {summary.activeOrganizationsCount === 1
              ? '1 active business'
              : `${summary.activeOrganizationsCount} active businesses`}
          </span>
        )}
      </div>

      {q.isError && <LoadError onRetry={() => void q.refetch()} />}

      <Totals
        items={[
          { label: 'Sales before GST', value: summary ? formatCurrency(summary.totalPlatformRevenue) : '…' },
          {
            label: 'Net profit',
            value: summary ? formatCurrency(summary.totalPlatformNetProfit) : '…',
            note: summary && `After costs and expenses of ${formatCurrency(summary.totalPlatformExpenses)}`,
          },
          { label: 'Average margin', value: summary ? `${summary.avgProfitMargin}%` : '…' },
          {
            label: 'Earns the most',
            value: data ? (topPerformer?.organizationName ?? '-') : '…',
            note: topPerformer && `${formatCurrency(topPerformer.netProfit)}, ${topPerformer.profitSharePct}% of all profit`,
          },
        ]}
      />

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 items-start">
        <ChartCard
          title="Month by month"
          isLoading={q.isLoading}
          isEmpty={!data || data.monthlyPlatformTrend.length === 0}
          emptyMessage={NO_SALES}
          className="lg:col-span-2"
        >
          <div className="h-80 pl-1 pr-3 py-4">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={data?.monthlyPlatformTrend ?? []} margin={{ top: 4, right: 8, left: 0, bottom: 0 }}>
                <CartesianGrid stroke={CHART_COLORS.grid} vertical={false} />
                <XAxis dataKey="month" tick={tick} tickLine={false} axisLine={{ stroke: CHART_COLORS.grid }} minTickGap={16} />
                <YAxis
                  tickFormatter={(v) => formatShortAmount(Number(v))}
                  tick={tick}
                  tickLine={false}
                  axisLine={false}
                  width={64}
                />
                <Tooltip content={<ChartTooltip />} />
                <Legend verticalAlign="top" align="left" height={32} formatter={legendText} itemSorter={null} />
                <Line dataKey="totalRevenue" name="Sales" stroke={CHART_COLORS.sales} strokeWidth={2} dot={{ r: 3 }} />
                <Line
                  dataKey="totalNetProfit"
                  name="Net profit"
                  stroke={CHART_COLORS.profit}
                  strokeWidth={2}
                  strokeDasharray="6 4"
                  dot={{ r: 3 }}
                />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </ChartCard>

        <ChartCard
          title="Sales and profit by business"
          isLoading={q.isLoading}
          isEmpty={topBusinesses.length === 0}
          emptyMessage={NO_SALES}
        >
          <div className="h-80 pl-1 pr-3 py-4">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={topBusinesses} layout="vertical" barGap={2} margin={{ top: 4, right: 8, left: 0, bottom: 0 }}>
                <CartesianGrid stroke={CHART_COLORS.grid} horizontal={false} />
                <XAxis
                  type="number"
                  tickFormatter={(v) => formatShortAmount(Number(v))}
                  tick={tick}
                  tickLine={false}
                  axisLine={false}
                />
                <YAxis type="category" dataKey="name" width={130} tick={tick} tickLine={false} axisLine={{ stroke: CHART_COLORS.grid }} />
                <Tooltip content={<ChartTooltip />} />
                <Legend verticalAlign="top" align="left" height={32} formatter={legendText} itemSorter={null} />
                <Bar dataKey="totalRevenue" name="Sales" fill={CHART_COLORS.sales} radius={[0, 3, 3, 0]} maxBarSize={10} />
                <Bar dataKey="netProfit" name="Net profit" fill={CHART_COLORS.profit} radius={[0, 3, 3, 0]} maxBarSize={10} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </ChartCard>

        <ChartCard
          title="Who makes the profit"
          isLoading={q.isLoading}
          isEmpty={profitShare.length === 0}
          emptyMessage="No business has made a profit in this period."
        >
          <BarList items={profitShare} color={CHART_COLORS.profit} format={(n) => formatCurrency(n)} />
        </ChartCard>
      </div>

      <Sheet title="All businesses, highest profit first">
        <DataTable
          bare
          columns={columns}
          data={(data?.ownerProfitShare ?? []).map((o, i) => ({ ...o, rank: i + 1 }))}
          rowKey={(r) => r.organizationId}
          isLoading={q.isLoading}
          emptyTitle={NO_SALES}
          emptyMessage="Pick a longer period to see more."
        />
      </Sheet>
    </div>
  );
}
