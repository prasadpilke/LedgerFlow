import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Badge } from '../../components/ui/Badge';
import { PageHeader, Totals } from '../../components/ui/Card';
import { DataTable, type ColumnDef } from '../../components/ui/DataTable';
import { Tabs } from '../../components/ui/Tabs';
import { useAuth } from '../../providers/AuthProvider';
import { apiClient, apiErrorMessage } from '../../services/apiClient';
import { formatCurrency, formatDate } from '../../utils/format';

interface AgeingSummary {
  current: string;
  days1To30: string;
  days31To60: string;
  days61To90: string;
  days90Plus: string;
  total: string;
  overdueCount: number;
  /** Opening balances and vouchers, less money paid ahead and open credit. */
  notOnBills: string;
  due: string;
}

interface ReceivableRow {
  invoiceId: string;
  invoiceNumber: string;
  invoiceDate: string;
  dueDate: string | null;
  customerId: string | null;
  customerName: string;
  grandTotal: string;
  balanceDue: string;
  daysOverdue: number;
  isPastDue: boolean;
}

interface PayableRow {
  purchaseId: string;
  purchaseNumber: string;
  purchaseDate: string;
  dueDate: string | null;
  supplierId: string;
  supplierName: string;
  grandTotal: string;
  balanceDue: string;
  daysOverdue: number;
  isPastDue: boolean;
}

const daysLate = (days: number) => (days === 1 ? '1 day' : `${days} days`);

export function AgeingPage() {
  const { activeOrg } = useAuth();
  const currency = activeOrg?.currency || 'INR';
  const [tab, setTab] = useState<'receivables' | 'payables'>('receivables');

  const arQ = useQuery({
    queryKey: ['ageing-receivables'],
    enabled: tab === 'receivables',
    queryFn: () => apiClient.get<{ summary: AgeingSummary; invoices: ReceivableRow[] }>('/customers/ageing'),
  });

  const apQ = useQuery({
    queryKey: ['ageing-payables'],
    enabled: tab === 'payables',
    queryFn: () => apiClient.get<{ summary: AgeingSummary; purchases: PayableRow[] }>('/suppliers/ageing'),
  });

  const summary = tab === 'receivables' ? arQ.data?.summary : apQ.data?.summary;

  const arCols: ColumnDef<ReceivableRow>[] = [
    {
      key: 'invoiceNumber',
      header: 'Invoice no.',
      render: (r) => (
        <Link to={`/sales/invoices/${r.invoiceId}`} className="font-medium text-brand hover:underline">
          {r.invoiceNumber}
        </Link>
      ),
    },
    { key: 'customerName', header: 'Customer', render: (r) => r.customerName },
    { key: 'dueDate', header: 'Due on', render: (r) => (r.dueDate ? formatDate(r.dueDate) : 'No due date') },
    {
      key: 'daysOverdue',
      header: 'How late',
      render: (r) =>
        r.isPastDue && r.daysOverdue > 0 ? (
          <Badge variant="danger">{daysLate(r.daysOverdue)}</Badge>
        ) : (
          <Badge variant="success">Not late</Badge>
        ),
    },
    { key: 'grandTotal', header: 'Total', align: 'right', render: (r) => formatCurrency(r.grandTotal, currency) },
    { key: 'balanceDue', header: 'Still to pay', align: 'right', render: (r) => <span className="font-semibold">{formatCurrency(r.balanceDue, currency)}</span> },
  ];

  const apCols: ColumnDef<PayableRow>[] = [
    {
      key: 'purchaseNumber',
      header: 'Bill no.',
      render: (p) => (
        <Link to={`/purchases/${p.purchaseId}`} className="font-medium text-brand hover:underline">
          {p.purchaseNumber}
        </Link>
      ),
    },
    { key: 'supplierName', header: 'Supplier', render: (p) => p.supplierName },
    { key: 'dueDate', header: 'Due on', render: (p) => (p.dueDate ? formatDate(p.dueDate) : 'No due date') },
    {
      key: 'daysOverdue',
      header: 'How late',
      render: (p) =>
        p.isPastDue && p.daysOverdue > 0 ? (
          <Badge variant="danger">{daysLate(p.daysOverdue)}</Badge>
        ) : (
          <Badge variant="success">Not late</Badge>
        ),
    },
    { key: 'grandTotal', header: 'Total', align: 'right', render: (p) => formatCurrency(p.grandTotal, currency) },
    { key: 'balanceDue', header: 'Still to pay', align: 'right', render: (p) => <span className="font-semibold">{formatCurrency(p.balanceDue, currency)}</span> },
  ];

  return (
    <div className="space-y-5">
      <PageHeader
        title="Dues"
        subtitle="Unpaid customer invoices and supplier bills, by how late they are."
      />

      <Tabs
        label="Dues"
        value={tab}
        onChange={setTab}
        tabs={[
          { id: 'receivables', label: 'Customers owe you' },
          { id: 'payables', label: 'You owe suppliers' },
        ]}
      />

      {summary && (
        <Totals
          items={[
            {
              label: 'On unpaid bills',
              value: formatCurrency(summary.total, currency),
              note: summary.overdueCount === 1 ? '1 bill is late' : `${summary.overdueCount} bills are late`,
            },
            { label: 'Not late', value: formatCurrency(summary.current, currency) },
            { label: '1 to 30 days late', value: formatCurrency(summary.days1To30, currency) },
            { label: '31 to 60 days late', value: formatCurrency(summary.days31To60, currency) },
            { label: '61 to 90 days late', value: formatCurrency(summary.days61To90, currency) },
            {
              label: 'More than 90 days late',
              value: formatCurrency(summary.days90Plus, currency),
              tone: Number(summary.days90Plus) > 0 ? 'error' : undefined,
            },
          ]}
        />
      )}
      {summary && Number(summary.notOnBills) !== 0 && (
        <p className="text-sm text-ink-secondary">
          {Number(summary.notOnBills) > 0
            ? `${formatCurrency(summary.notOnBills, currency)} more is open from opening balances.`
            : `${formatCurrency(Math.abs(Number(summary.notOnBills)), currency)} is paid ahead or open as credit.`}{' '}
          In all {formatCurrency(summary.due, currency)} is {tab === 'receivables' ? 'to come in' : 'to be paid'}.
        </p>
      )}

      {tab === 'receivables' ? (
        <DataTable
          columns={arCols}
          data={arQ.data?.invoices ?? []}
          rowKey={(r) => r.invoiceId}
          isLoading={arQ.isLoading}
          error={arQ.isError ? apiErrorMessage(arQ.error) : null}
          emptyTitle="No customer owes you anything"
          emptyMessage="Bills that are not fully paid show up here."
        />
      ) : (
        <DataTable
          columns={apCols}
          data={apQ.data?.purchases ?? []}
          rowKey={(p) => p.purchaseId}
          isLoading={apQ.isLoading}
          error={apQ.isError ? apiErrorMessage(apQ.error) : null}
          emptyTitle="You do not owe any supplier"
          emptyMessage="Purchase bills that are not fully paid show up here."
        />
      )}
    </div>
  );
}
