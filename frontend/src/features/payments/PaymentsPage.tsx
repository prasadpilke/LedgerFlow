import { useQuery } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import { useState } from 'react';
import { Button } from '../../components/ui/Button';
import { PageHeader } from '../../components/ui/Card';
import { DataTable, type ColumnDef } from '../../components/ui/DataTable';
import { Select } from '../../components/ui/Select';
import { useAuth } from '../../providers/AuthProvider';
import { apiClient, apiErrorMessage } from '../../services/apiClient';
import type { PaginatedData, PaymentRecord } from '../../types/api';
import { formatCurrency } from '../../utils/format';
import { MoneyForm, type MoneySide } from './MoneyForm';
import { paymentColumns } from './paymentColumns';

/** All money in and out in one list. */
export function PaymentsPage() {
  const { activeOrg, hasPermission } = useAuth();
  const currency = activeOrg?.currency || 'INR';

  const [page, setPage] = useState(1);
  const [search, setSearch] = useState('');
  const [direction, setDirection] = useState('');
  const [form, setForm] = useState<MoneySide | null>(null);

  const paymentsQ = useQuery({
    queryKey: ['payments', activeOrg?.organizationId, page, search, direction],
    queryFn: () => {
      const params = new URLSearchParams({ page: String(page), limit: '20' });
      if (search) params.set('search', search);
      if (direction) params.set('direction', direction);
      return apiClient.get<PaginatedData<PaymentRecord>>(`/payments?${params.toString()}`);
    },
  });

  const { party, date, method, purpose, actions } = paymentColumns(currency);
  const columns: ColumnDef<PaymentRecord>[] = [
    { ...party, header: 'Customer or supplier' },
    date,
    method,
    purpose,
    {
      key: 'received',
      header: 'Money in',
      align: 'right',
      render: (p) => (p.direction === 'incoming' ? formatCurrency(p.amount, currency) : '-'),
    },
    {
      key: 'paid',
      header: 'Money out',
      align: 'right',
      render: (p) => (p.direction === 'outgoing' ? formatCurrency(p.amount, currency) : '-'),
    },
    actions,
  ];

  return (
    <div>
      <PageHeader
        title="Payments"
        subtitle="All money received from customers and paid to suppliers."
        actions={
          <>
            {hasPermission('payments_made:create') && (
              <Button variant="secondary" onClick={() => setForm('supplier')}>
                Pay a supplier
              </Button>
            )}
            {hasPermission('payment_receipts:create') && (
              <Button onClick={() => setForm('customer')}>
                <Plus className="h-4 w-4" />
                Take a payment
              </Button>
            )}
          </>
        }
      />

      <DataTable
        columns={columns}
        data={paymentsQ.data?.items ?? []}
        rowKey={(p) => p.id}
        isLoading={paymentsQ.isLoading}
        error={paymentsQ.isError ? apiErrorMessage(paymentsQ.error) : null}
        search={search}
        onSearchChange={(v) => {
          setSearch(v);
          setPage(1);
        }}
        searchPlaceholder="Search number, name or reference"
        emptyTitle="No payments here"
        emptyMessage="Money you receive or pay shows up here."
        pagination={paymentsQ.data?.pagination}
        onPageChange={setPage}
        filters={
          <div className="w-48">
            <Select
              size="sm"
              searchable={false}
              aria-label="Money in or out"
              value={direction}
              onChange={(e) => {
                setDirection(e.target.value);
                setPage(1);
              }}
            >
              <option value="">Money in and out</option>
              <option value="incoming">Money in</option>
              <option value="outgoing">Money out</option>
            </Select>
          </div>
        }
      />

      <MoneyForm open={form !== null} onClose={() => setForm(null)} side={form ?? 'customer'} />
    </div>
  );
}
