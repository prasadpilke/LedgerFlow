import { useQuery } from '@tanstack/react-query';
import { Plus, Printer } from 'lucide-react';
import { useState } from 'react';
import { Button } from '../../components/ui/Button';
import { PageHeader } from '../../components/ui/Card';
import { DataTable } from '../../components/ui/DataTable';
import { Tabs } from '../../components/ui/Tabs';
import { useCreateParam } from '../../hooks/useCreateParam';
import { useAuth } from '../../providers/AuthProvider';
import { apiClient, apiErrorMessage } from '../../services/apiClient';
import type { PaginatedData, PaymentRecord } from '../../types/api';
import { MoneyForm, type MoneySide } from './MoneyForm';
import { paymentColumns } from './paymentColumns';
import { TdsForm, TdsList } from './Tds';

const WORDS = {
  customer: {
    title: 'Receipts and refunds',
    subtitle: 'Money received from customers, money given back, and TDS they have deducted.',
    paid: 'Receipts',
    newPaid: 'New receipt',
    nonePaid: 'No receipts yet',
    aboutPaid: 'Money customers pay you shows up here.',
    aboutRefund: 'Money you give back shows up here.',
  },
  supplier: {
    title: 'Supplier payments',
    subtitle: 'Money you paid to suppliers, money they gave back, and TDS you have deducted.',
    paid: 'Payments',
    newPaid: 'New payment',
    nonePaid: 'No supplier payments yet',
    aboutPaid: 'Money you pay suppliers shows up here.',
    aboutRefund: 'Money suppliers give back for returned goods shows up here.',
  },
};

/** The money of one side: what was paid, what was given back, and the tax that was kept back. */
export function MoneyPage({ side, startWithRefunds = false }: { side: MoneySide; startWithRefunds?: boolean }) {
  const { activeOrg, hasPermission } = useAuth();
  const currency = activeOrg?.currency || 'INR';
  const words = WORDS[side];
  const isCustomer = side === 'customer';
  const canCreate = hasPermission(isCustomer ? 'payment_receipts:create' : 'payments_made:create');
  const canRefund = canCreate && hasPermission(isCustomer ? 'credit_notes:create' : 'debit_notes:create');

  const [tab, setTab] = useState<'paid' | 'refunds' | 'tds'>(startWithRefunds ? 'refunds' : 'paid');
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState('');
  const [formOpen, setFormOpen] = useState(false);
  const isRefund = tab === 'refunds';

  const paymentsQ = useQuery({
    queryKey: ['payments', side, activeOrg?.organizationId, tab, page, search],
    queryFn: () => {
      const params = new URLSearchParams({
        page: String(page),
        limit: '20',
        partyType: side,
        direction: isCustomer === isRefund ? 'outgoing' : 'incoming',
      });
      if (search) params.set('search', search);
      return apiClient.get<PaginatedData<PaymentRecord>>(`/payments?${params.toString()}`);
    },
    enabled: tab !== 'tds',
  });

  useCreateParam(() => setFormOpen(true));

  const { party, date, method, purpose, amount, actions } = paymentColumns(currency);

  return (
    <div className="space-y-5">
      <PageHeader
        title={words.title}
        subtitle={words.subtitle}
        actions={
          <>
            <Button variant="secondary" onClick={() => window.print()}>
              <Printer className="h-4 w-4" strokeWidth={1.75} />
              Print this list
            </Button>
            {(isRefund ? canRefund : canCreate) && (
              <Button onClick={() => setFormOpen(true)}>
                <Plus className="h-4 w-4" />
                {isRefund ? 'New refund' : tab === 'tds' ? 'New TDS entry' : words.newPaid}
              </Button>
            )}
          </>
        }
      />

      <Tabs
        label={isCustomer ? 'Money from customers' : 'Money to and from suppliers'}
        value={tab}
        onChange={(next) => {
          setTab(next);
          setPage(1);
          setSearch('');
        }}
        tabs={[
          { id: 'paid', label: words.paid },
          { id: 'refunds', label: 'Refunds' },
          { id: 'tds', label: 'TDS' },
        ]}
      />

      {tab === 'tds' ? (
        <TdsList side={side} />
      ) : (
        <DataTable
          columns={[{ ...party, header: isCustomer ? 'Customer' : 'Supplier' }, date, method, purpose, amount, actions]}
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
          emptyTitle={search ? 'Nothing found' : isRefund ? 'No refunds yet' : words.nonePaid}
          emptyMessage={search ? 'Try another search.' : isRefund ? words.aboutRefund : words.aboutPaid}
          pagination={paymentsQ.data?.pagination}
          onPageChange={setPage}
        />
      )}

      <MoneyForm
        open={formOpen && tab !== 'tds'}
        onClose={() => setFormOpen(false)}
        side={side}
        isRefund={isRefund}
      />
      <TdsForm open={formOpen && tab === 'tds'} onClose={() => setFormOpen(false)} side={side} />
    </div>
  );
}
