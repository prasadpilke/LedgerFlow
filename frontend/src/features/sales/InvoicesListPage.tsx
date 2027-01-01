import { useQuery } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { LinkButton } from '../../components/ui/Button';
import { PageHeader, StatusBadge } from '../../components/ui/Card';
import { DataTable, RowActions, type ColumnDef } from '../../components/ui/DataTable';
import { Select } from '../../components/ui/Select';
import { WhatsAppShareButton } from '../../components/WhatsAppShareButton';
import { salesDocPermission } from '../../lib/salesDocAccess';
import { salesDocName, salesDocStatus } from '../../lib/salesDocs';
import { useAuth } from '../../providers/AuthProvider';
import { apiClient, apiErrorMessage } from '../../services/apiClient';
import type { PaginatedData, SalesInvoice } from '../../types/api';
import { formatCurrency, formatDate } from '../../utils/format';

/** The list of invoices. */
export function InvoicesListPage() {
  const { activeOrg, hasPermission } = useAuth();
  const currency = activeOrg?.currency || 'INR';

  const [page, setPage] = useState(1);
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('all');

  const invoicesQ = useQuery({
    queryKey: ['sales-invoices', activeOrg?.organizationId, page, search, status],
    queryFn: () => {
      const params = new URLSearchParams({ page: String(page), limit: '15', status });
      if (search) params.set('search', search);
      return apiClient.get<PaginatedData<SalesInvoice>>(`/sales/invoices?${params.toString()}`);
    },
  });

  const columns: ColumnDef<SalesInvoice>[] = [
    {
      key: 'customerNameSnapshot',
      header: 'Customer',
      render: (inv) => (
        <>
          <Link to={`/sales/invoices/${inv.id}`} className="font-semibold text-brand hover:underline">
            {inv.customerNameSnapshot}
          </Link>
          <span className="block text-ink-secondary">
            {[inv.invoiceNumber, inv.customerPhoneSnapshot].filter(Boolean).join(', ')}
          </span>
        </>
      ),
    },
    { key: 'docType', header: 'Kind', render: (inv) => salesDocName(inv.docType) },
    { key: 'invoiceDate', header: 'Date', render: (inv) => formatDate(inv.invoiceDate) },
    { key: 'grandTotal', header: 'Total', align: 'right', render: (inv) => formatCurrency(inv.grandTotal, inv.currencyCode || currency) },
    {
      key: 'balanceDue',
      header: 'Still to pay',
      align: 'right',
      render: (inv) => (
        <span className={Number(inv.balanceDue) > 0 ? 'font-semibold text-status-warningText' : ''}>
          {formatCurrency(inv.balanceDue, inv.currencyCode || currency)}
        </span>
      ),
    },
    { key: 'status', header: 'Status', render: (inv) => <StatusBadge status={salesDocStatus(inv)} /> },
    {
      key: 'actions',
      header: '',
      align: 'right',
      render: (inv) => (
        <RowActions>
          {inv.status === 'draft' && hasPermission(salesDocPermission(inv.docType, 'edit')) && (
            <LinkButton
              size="sm"
              variant="secondary"
              to={`/sales/invoices/${inv.id}/edit`}
              aria-label={`Edit ${inv.invoiceNumber}`}
            >
              Edit
            </LinkButton>
          )}
          <WhatsAppShareButton
            compact
            variant="ghost"
            documentType="INVOICE"
            documentId={inv.id}
            documentNumber={inv.invoiceNumber}
            documentLabel={salesDocName(inv.docType)}
            customerName={inv.customerNameSnapshot}
            customerPhone={inv.customerPhoneSnapshot}
            totalAmount={inv.grandTotal}
            balanceDue={inv.balanceDue}
            currency={inv.currencyCode || currency}
          />
        </RowActions>
      ),
    },
  ];

  return (
    <div>
      <PageHeader
        title="Invoices"
        subtitle="Every bill you have made, and what is still to be collected."
        actions={
          hasPermission('invoices:create') && (
            <LinkButton to="/sales/new">
              <Plus className="h-4 w-4" />
              New invoice
            </LinkButton>
          )
        }
      />

      <DataTable
        columns={columns}
        data={invoicesQ.data?.items ?? []}
        rowKey={(i) => i.id}
        isLoading={invoicesQ.isLoading}
        error={invoicesQ.isError ? apiErrorMessage(invoicesQ.error) : null}
        emptyTitle={search || status !== 'all' ? 'No bill found' : 'No bills yet'}
        emptyMessage={
          search || status !== 'all'
            ? 'Try another name, number or status.'
            : 'The bills you make are listed here, with the newest first.'
        }
        search={search}
        onSearchChange={(v) => {
          setSearch(v);
          setPage(1);
        }}
        searchPlaceholder="Search customer, bill no. or phone"
        pagination={invoicesQ.data?.pagination}
        onPageChange={setPage}
        filters={
          <div className="w-44">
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
              <option value="late">Late</option>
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
