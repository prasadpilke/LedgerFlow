import { useQuery } from '@tanstack/react-query';
import { Printer } from 'lucide-react';
import { useState } from 'react';
import { Button } from '../../components/ui/Button';
import { PageHeader, Sheet } from '../../components/ui/Card';
import { DateRange } from '../../components/ui/DateRange';
import { LoadError } from '../../components/ui/LoadError';
import { Tabs } from '../../components/ui/Tabs';
import { useAuth } from '../../providers/AuthProvider';
import { apiClient } from '../../services/apiClient';
import { codeLabel, financialYearStart, formatCurrency, formatDate, todayIso } from '../../utils/format';

interface StatementsResponse {
  dateRange: { fromDate: string; toDate: string };
  trialBalance: {
    rows: Array<{ code: string; name: string; group: string; debit: string; credit: string }>;
    totalDebit: string;
    totalCredit: string;
  };
  profitAndLoss: {
    revenue: string;
    cogs: string;
    grossProfit: string;
    operatingExpenses: string;
    otherIncome: Array<{ label: string; amount: string }>;
    otherExpenses: Array<{ label: string; amount: string }>;
    netProfit: string;
  };
  balanceSheet: {
    assets: Array<{ label: string; amount: string }>;
    totalAssets: string;
    liabilities: Array<{ label: string; amount: string }>;
    totalLiabilities: string;
    equity: Array<{ label: string; amount: string }>;
    totalEquity: string;
    totalLiabilitiesAndEquity: string;
  };
}

/** One line of a statement. Totals are ruled off, as in a ledger. */
function Line({ label, value, total = false }: { label: string; value: string; total?: boolean }) {
  return (
    <div
      className={`px-4 py-2.5 flex justify-between gap-3 text-sm ${
        total ? 'border-t border-t-line-strong border-b-[3px] border-double border-b-ink font-display font-bold text-base' : ''
      }`}
    >
      <dt>{label}</dt>
      <dd className="shrink-0">{value}</dd>
    </div>
  );
}

export function FinancialStatementsPage() {
  const { activeOrg } = useAuth();
  const currency = activeOrg?.currency || 'INR';

  const [tab, setTab] = useState<'tb' | 'pl' | 'bs'>('tb');
  const [fromDate, setFromDate] = useState(financialYearStart());
  const [toDate, setToDate] = useState(todayIso());

  const q = useQuery({
    queryKey: ['financial-statements', fromDate, toDate, activeOrg?.organizationId],
    queryFn: () =>
      apiClient.get<StatementsResponse>(
        `/books/financial-statements?fromDate=${fromDate}&toDate=${toDate}`,
      ),
  });

  const data = q.data;
  const money = (amount: string) => formatCurrency(amount, currency);

  return (
    <div className="space-y-5">
      <PageHeader
        title="Financial statements"
        subtitle="Trial balance, profit and loss, and balance sheet, made from the entries already in your books."
        actions={
          <div className="flex flex-wrap items-center gap-2 no-print">
            <DateRange
              from={fromDate}
              to={toDate}
              onChange={(from, to) => {
                setFromDate(from);
                setToDate(to);
              }}
            />
            <Button variant="secondary" onClick={() => window.print()}>
              <Printer className="h-4 w-4" strokeWidth={1.75} />
              Print
            </Button>
          </div>
        }
      />

      <p className="hidden print:block text-lg font-semibold">
        {activeOrg?.organizationName}, {formatDate(fromDate)} to {formatDate(toDate)}
      </p>

      <Tabs
        label="Statements"
        value={tab}
        onChange={setTab}
        className="no-print"
        tabs={[
          { id: 'tb', label: 'Trial balance' },
          { id: 'pl', label: 'Profit and loss' },
          { id: 'bs', label: 'Balance sheet' },
        ]}
      />

      {q.isError && <LoadError onRetry={() => void q.refetch()} />}

      {data && tab === 'tb' && (
        <Sheet title="Trial balance">
          <div className="overflow-x-auto">
            <table className="lf-table w-full text-sm text-left">
              <thead className="border-b border-line">
                <tr>
                  <th className="px-4 py-2 font-semibold">Account</th>
                  <th className="px-4 py-2 font-semibold">Code</th>
                  <th className="px-4 py-2 font-semibold">Group</th>
                  <th className="px-4 py-2 font-semibold text-right">Debit</th>
                  <th className="px-4 py-2 font-semibold text-right">Credit</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {data.trialBalance.rows.map((r, i) => (
                  <tr key={`${r.code}-${i}`}>
                    <td className="px-4 py-2.5 font-medium">{r.name}</td>
                    <td data-label="Code" className="px-4 py-2.5">
                      {r.code}
                    </td>
                    <td data-label="Group" className="px-4 py-2.5">
                      {codeLabel(r.group)}
                    </td>
                    <td data-label="Debit" className="px-4 py-2.5 text-right">
                      {Number(r.debit) > 0 ? money(r.debit) : '-'}
                    </td>
                    <td data-label="Credit" className="px-4 py-2.5 text-right">
                      {Number(r.credit) > 0 ? money(r.credit) : '-'}
                    </td>
                  </tr>
                ))}
                <tr className="border-t border-t-line-strong font-display text-base font-bold">
                  <td className="px-4 py-3" colSpan={3}>
                    Total
                  </td>
                  <td data-label="Debit" className="px-4 py-3 text-right">
                    {money(data.trialBalance.totalDebit)}
                  </td>
                  <td data-label="Credit" className="px-4 py-3 text-right">
                    {money(data.trialBalance.totalCredit)}
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </Sheet>
      )}

      {data && tab === 'pl' && (
        <Sheet title="Profit and loss" className="max-w-2xl">
          <dl className="divide-y divide-line">
            <Line label="Sales before GST" value={money(data.profitAndLoss.revenue)} />
            <Line label="Less the cost of the goods sold" value={money(data.profitAndLoss.cogs)} />
            <Line total label="Gross profit" value={money(data.profitAndLoss.grossProfit)} />
            <Line label="Less expenses" value={money(data.profitAndLoss.operatingExpenses)} />
            {data.profitAndLoss.otherExpenses.map((e) => (
              <Line key={e.label} label={`Less ${e.label}`} value={money(e.amount)} />
            ))}
            {data.profitAndLoss.otherIncome.map((i) => (
              <Line key={i.label} label={`Plus ${i.label}`} value={money(i.amount)} />
            ))}
            <Line
              total
              label={Number(data.profitAndLoss.netProfit) < 0 ? 'Net loss' : 'Net profit'}
              value={money(data.profitAndLoss.netProfit)}
            />
          </dl>
        </Sheet>
      )}

      {data && tab === 'bs' && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 items-start">
          <Sheet title="What the business owns (assets)">
            <dl className="divide-y divide-line">
              {data.balanceSheet.assets.map((a) => (
                <Line key={a.label} label={a.label} value={money(a.amount)} />
              ))}
              <Line total label="Total" value={money(data.balanceSheet.totalAssets)} />
            </dl>
          </Sheet>

          <Sheet title="What it owes, and the owner's share (liabilities and equity)">
            <dl className="divide-y divide-line">
              {[...data.balanceSheet.liabilities, ...data.balanceSheet.equity].map((l) => (
                <Line key={l.label} label={l.label} value={money(l.amount)} />
              ))}
              <Line total label="Total" value={money(data.balanceSheet.totalLiabilitiesAndEquity)} />
            </dl>
          </Sheet>
        </div>
      )}
    </div>
  );
}
