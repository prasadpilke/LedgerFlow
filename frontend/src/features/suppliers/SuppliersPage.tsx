import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { QuickAddSupplierModal } from '../../components/quick-add';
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
import type { PaginatedData, Supplier } from '../../types/api';
import { formatDues } from '../../utils/format';

/** The list of suppliers. */
export function SuppliersPage() {
  const { activeOrg, hasPermission } = useAuth();
  const { showToast } = useToast();
  const qc = useQueryClient();
  const currency = activeOrg?.currency || 'INR';

  const [page, setPage] = useState(1);
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('active');
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<Supplier | null>(null);
  const [archiving, setArchiving] = useState<Supplier | null>(null);

  const suppliersQ = useQuery({
    queryKey: ['suppliers', activeOrg?.organizationId, page, search, status],
    queryFn: () => {
      const params = new URLSearchParams({ page: String(page), limit: '15', status });
      if (search) params.set('search', search);
      return apiClient.get<PaginatedData<Supplier>>(`/suppliers?${params.toString()}`);
    },
  });

  const openCreate = () => {
    setEditing(null);
    setModalOpen(true);
  };

  useCreateParam(openCreate);

  const openEdit = (s: Supplier) => {
    setEditing(s);
    setModalOpen(true);
  };

  const archiveMutation = useMutation({
    mutationFn: (id: string) => apiClient.delete(`/suppliers/${id}`),
    onSuccess: () => {
      syncEntity(qc, 'suppliers', { businessId: activeOrg?.organizationId });
      showToast('success', 'Supplier archived');
      setArchiving(null);
    },
    onError: (err) => {
      setArchiving(null);
      showToast('error', 'The supplier was not archived', apiErrorMessage(err));
    },
  });

  const restoreMutation = useMutation({
    mutationFn: (id: string) => apiClient.post(`/suppliers/${id}/restore`),
    onSuccess: () => {
      syncEntity(qc, 'suppliers', { businessId: activeOrg?.organizationId });
      showToast('success', 'Supplier brought back');
    },
    onError: (err) => showToast('error', 'The supplier was not brought back', apiErrorMessage(err)),
  });

  const columns: ColumnDef<Supplier>[] = [
    {
      key: 'name',
      header: 'Supplier',
      render: (s) => (
        <>
          <Link to={`/contacts/suppliers/${s.id}`} className="font-semibold text-brand hover:underline">
            {s.name}
          </Link>
          {s.contactPerson && <span className="block text-ink-secondary">{s.contactPerson}</span>}
        </>
      ),
    },
    {
      key: 'phone',
      header: 'Contact',
      render: (s) => (
        <>
          {s.phone || '-'}
          {s.email && <span className="block [overflow-wrap:anywhere] text-ink-secondary">{s.email}</span>}
        </>
      ),
    },
    { key: 'state', header: 'State', render: (s) => s.state || '-' },
    { key: 'gstin', header: 'GSTIN', render: (s) => s.gstin || '-' },
    {
      key: 'outstandingAmount',
      header: 'You owe',
      align: 'right',
      render: (s) => (
        <span className={Number(s.outstandingAmount ?? 0) > 0 ? 'font-semibold text-status-warningText' : ''}>
          {formatDues(s.outstandingAmount ?? s.openingBalance, currency)}
        </span>
      ),
    },
    { key: 'status', header: 'Status', render: (s) => <StatusBadge status={s.status} /> },
    {
      key: 'actions',
      header: '',
      align: 'right',
      render: (s) => (
        <RowActions>
          {hasPermission('vendors:edit') && (
            <Button size="sm" variant="ghost" onClick={() => openEdit(s)}>
              Edit
            </Button>
          )}
          {s.status === 'active' && hasPermission('vendors:delete') && (
            <Button size="sm" variant="ghost" onClick={() => setArchiving(s)}>
              Archive
            </Button>
          )}
          {s.status === 'archived' && hasPermission('vendors:edit') && (
            <Button size="sm" variant="secondary" onClick={() => restoreMutation.mutate(s.id)}>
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
        title="Suppliers"
        subtitle="Everyone you buy from, and what you owe them."
        actions={
          hasPermission('vendors:create') && (
            <Button onClick={openCreate}>
              <Plus className="h-4 w-4" />
              New supplier
            </Button>
          )
        }
      />

      <DataTable
        columns={columns}
        data={suppliersQ.data?.items ?? []}
        rowKey={(s) => s.id}
        isLoading={suppliersQ.isLoading}
        error={suppliersQ.isError ? apiErrorMessage(suppliersQ.error) : null}
        search={search}
        onSearchChange={(v) => {
          setSearch(v);
          setPage(1);
        }}
        searchPlaceholder="Search name, contact or GSTIN"
        emptyTitle="No suppliers here"
        emptyMessage="Add one with New supplier, or try another search."
        pagination={suppliersQ.data?.pagination}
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

      <QuickAddSupplierModal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        editing={editing}
      />

      <ConfirmDialog
        open={Boolean(archiving)}
        onClose={() => setArchiving(null)}
        onConfirm={() => archiving && archiveMutation.mutate(archiving.id)}
        title="Archive this supplier?"
        message={`${archiving?.name} will no longer be offered on new bills. Old bills stay as they are.`}
        confirmLabel="Archive"
        isLoading={archiveMutation.isPending}
      />
    </div>
  );
}
