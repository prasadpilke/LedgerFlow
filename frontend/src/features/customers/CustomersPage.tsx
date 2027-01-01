import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { QuickAddCustomerModal } from '../../components/quick-add';
import { Button } from '../../components/ui/Button';
import { PageHeader, StatusBadge } from '../../components/ui/Card';
import { DataTable, RowActions, type ColumnDef } from '../../components/ui/DataTable';
import { ConfirmDialog } from '../../components/ui/Modal';
import { Select } from '../../components/ui/Select';
import { useCreateParam } from '../../hooks/useCreateParam';
import { syncEntity } from '../../lib/syncCache';
import { useAuth } from '../../providers/AuthProvider';
import { useToast } from '../../providers/ToastProvider';
import { apiClient, apiErrorMessage } from '../../services/apiClient';
import type { Customer, PaginatedData } from '../../types/api';
import { codeLabel, formatDues } from '../../utils/format';

/** The list of customers. */
export function CustomersPage() {
  const { activeOrg, hasPermission } = useAuth();
  const { showToast } = useToast();
  const qc = useQueryClient();
  const currency = activeOrg?.currency || 'INR';

  const [page, setPage] = useState(1);
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('active');
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<Customer | null>(null);
  const [archiving, setArchiving] = useState<Customer | null>(null);

  const customersQ = useQuery({
    queryKey: ['customers', activeOrg?.organizationId, page, search, status],
    queryFn: () => {
      const params = new URLSearchParams({ page: String(page), limit: '15', status });
      if (search) params.set('search', search);
      return apiClient.get<PaginatedData<Customer>>(`/customers?${params.toString()}`);
    },
  });

  const openCreate = () => {
    setEditing(null);
    setModalOpen(true);
  };

  useCreateParam(openCreate);

  const openEdit = (c: Customer) => {
    setEditing(c);
    setModalOpen(true);
  };

  const archiveMutation = useMutation({
    mutationFn: (id: string) => apiClient.delete(`/customers/${id}`),
    onSuccess: () => {
      syncEntity(qc, 'customers', { businessId: activeOrg?.organizationId });
      showToast('success', 'Customer archived');
      setArchiving(null);
    },
    onError: (err) => {
      setArchiving(null);
      showToast('error', 'The customer was not archived', apiErrorMessage(err));
    },
  });

  const restoreMutation = useMutation({
    mutationFn: (id: string) => apiClient.post(`/customers/${id}/restore`),
    onSuccess: () => {
      syncEntity(qc, 'customers', { businessId: activeOrg?.organizationId });
      showToast('success', 'Customer brought back');
    },
    onError: (err) => showToast('error', 'The customer was not brought back', apiErrorMessage(err)),
  });

  const columns: ColumnDef<Customer>[] = [
    {
      key: 'name',
      header: 'Customer',
      render: (c) => (
        <>
          <Link to={`/contacts/customers/${c.id}`} className="font-semibold text-brand hover:underline">
            {c.name}
          </Link>
          <span className="block text-ink-secondary">{codeLabel(c.customerType)}</span>
        </>
      ),
    },
    {
      key: 'phone',
      header: 'Contact',
      render: (c) => (
        <>
          {c.phone || '-'}
          {c.email && <span className="block [overflow-wrap:anywhere] text-ink-secondary">{c.email}</span>}
        </>
      ),
    },
    { key: 'state', header: 'State', render: (c) => c.state || '-' },
    { key: 'gstin', header: 'GSTIN', render: (c) => c.gstin || '-' },
    {
      key: 'outstandingAmount',
      header: 'Owes you',
      align: 'right',
      render: (c) => (
        <span className={Number(c.outstandingAmount ?? 0) > 0 ? 'font-semibold text-status-warningText' : ''}>
          {formatDues(c.outstandingAmount ?? c.openingBalance, currency)}
        </span>
      ),
    },
    { key: 'status', header: 'Status', render: (c) => <StatusBadge status={c.status} /> },
    {
      key: 'actions',
      header: '',
      align: 'right',
      render: (c) => (
        <RowActions>
          {hasPermission('customers:edit') && (
            <Button size="sm" variant="ghost" onClick={() => openEdit(c)}>
              Edit
            </Button>
          )}
          {c.status === 'active' && hasPermission('customers:delete') && (
            <Button size="sm" variant="ghost" onClick={() => setArchiving(c)}>
              Archive
            </Button>
          )}
          {c.status === 'archived' && hasPermission('customers:edit') && (
            <Button size="sm" variant="secondary" onClick={() => restoreMutation.mutate(c.id)}>
              Bring back
            </Button>
          )}
        </RowActions>
      ),
    },
  ];

  return (
    <div>
      <PageHeader
        title="Customers"
        subtitle="Everyone who buys from you, and what they owe."
        actions={
          hasPermission('customers:create') && (
            <Button onClick={openCreate}>
              <Plus className="h-4 w-4" />
              New customer
            </Button>
          )
        }
      />

      <DataTable
        columns={columns}
        data={customersQ.data?.items ?? []}
        rowKey={(c) => c.id}
        isLoading={customersQ.isLoading}
        error={customersQ.isError ? apiErrorMessage(customersQ.error) : null}
        search={search}
        onSearchChange={(v) => {
          setSearch(v);
          setPage(1);
        }}
        searchPlaceholder="Search name, phone, email or GSTIN"
        emptyTitle="No customers here"
        emptyMessage="Add one with New customer, or try another search."
        pagination={customersQ.data?.pagination}
        onPageChange={setPage}
        filters={
          <div className="w-36">
            <Select
              size="sm"
              searchable={false}
              aria-label="Filter by status"
              value={status}
              onChange={(e) => {
                setStatus(e.target.value);
                setPage(1);
              }}
            >
              <option value="active">Active</option>
              <option value="archived">Archived</option>
              <option value="all">Everyone</option>
            </Select>
          </div>
        }
      />

      <QuickAddCustomerModal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        editing={editing}
      />

      <ConfirmDialog
        open={Boolean(archiving)}
        onClose={() => setArchiving(null)}
        onConfirm={() => archiving && archiveMutation.mutate(archiving.id)}
        title="Archive this customer?"
        message={`${archiving?.name} will no longer be offered on new bills. Old bills stay as they are.`}
        confirmLabel="Archive"
        isLoading={archiveMutation.isPending}
      />
    </div>
  );
}
