import { useQuery } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { LinkButton } from '../../components/ui/Button';
import { PageHeader, StatusBadge } from '../../components/ui/Card';
import { DataTable, type ColumnDef } from '../../components/ui/DataTable';
import { Select } from '../../components/ui/Select';
import { useAuth } from '../../providers/AuthProvider';
import { apiClient, apiErrorMessage } from '../../services/apiClient';
import type { PaginatedData, Purchase } from '../../types/api';
import { formatCurrency, formatDate } from '../../utils/format';

/** The list of purchase bills. */
export function PurchasesListPage() {
  const { activeOrg, hasPermission } = useAuth();
  const currency = activeOrg?.currency || 'INR';

  const [page, setPage] = useState(1);
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('all');

  const purchasesQ = useQuery({
    queryKey: ['purchases', activeOrg?.organizationId, page, search, status],
    queryFn: () => {
      const params = new URLSearchParams({ page: String(page), limit: '15', status });
      if (search) params.set('search', search);
      return apiClient.get<PaginatedData<Purchase>>(`/purchases?${params.toString()}`);
    },
  });

  const columns: ColumnDef<Purchase>[] = [
    {
      key: 'supplierNameSnapshot',
      header: 'Supplier',
      render: (p) => (
        <>
          <Link to={`/purchases/${p.id}`} className="font-semibold text-brand hover:underline">
            {p.supplierNameSnapshot}
          </Link>
          <span className="block text-ink-secondary">
            {p.purchaseNumber}
            {p.supplierInvoiceNumber && `, their bill ${p.supplierInvoiceNumber}`}
          </span>
        </>
      ),
    },
    { key: 'purchaseDate', header: 'Date', render: (p) => formatDate(p.purchaseDate) },
    { key: 'grandTotal', header: 'Total', align: 'right', render: (p) => formatCurrency(p.grandTotal, currency) },
    {
      key: 'balanceDue',
      header: 'Still to pay',
      align: 'right',
      render: (p) => (
        <span className={
            Number(p.balanceDue) > 0 && p.status !== 'draft' ? 'font-semibold text-status-warningText' : ''
          }>
          {p.status === 'draft' || p.status === 'cancelled' ? '-' : formatCurrency(p.balanceDue, currency)}
        </span>
      ),
    },
    { key: 'status', header: 'Status', render: (p) => <StatusBadge status={p.status} /> },
  ];

  return (
    <div>
      <PageHeader
        title="Purchase bills"
        subtitle="Every bill from your suppliers, and what you still have to pay."
        actions={
          hasPermission('purchase_bills:create') && (
            <LinkButton to="/purchases/new">
              <Plus className="h-4 w-4" />
              New purchase
            </LinkButton>
          )
        }
      />

      <DataTable
        columns={columns}
        data={purchasesQ.data?.items ?? []}
        rowKey={(p) => p.id}
        isLoading={purchasesQ.isLoading}
        error={purchasesQ.isError ? apiErrorMessage(purchasesQ.error) : null}
        emptyTitle="No purchase bills here"
        emptyMessage="Enter a supplier's bill with New purchase, or try another search."
        search={search}
        onSearchChange={(v) => {
          setSearch(v);
          setPage(1);
        }}
        searchPlaceholder="Search supplier or bill no."
        pagination={purchasesQ.data?.pagination}
        onPageChange={setPage}
        filters={
          <div className="w-40">
            <Select
              size="sm"
              searchable={false}
              aria-label="Status"
              value={status}
              onChange={(e) => {
                setStatus(e.target.value);
                setPage(1);
              }}
            >
              <option value="all">Any status</option>
              <option value="draft">Draft</option>
              <option value="unpaid">Not paid</option>
              <option value="received">Received</option>
              <option value="partially_paid">Partly paid</option>
              <option value="paid">Paid</option>
              <option value="cancelled">Cancelled</option>
            </Select>
          </div>
        }
      />
    </div>
  );
}
