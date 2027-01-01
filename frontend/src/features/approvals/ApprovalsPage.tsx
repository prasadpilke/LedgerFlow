import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { StatusBadge } from '../../components/ui/Badge';
import { Button } from '../../components/ui/Button';
import { PageHeader } from '../../components/ui/Card';
import { DataTable, RowActions, type ColumnDef } from '../../components/ui/DataTable';
import { Modal } from '../../components/ui/Modal';
import { Select } from '../../components/ui/Select';
import { Textarea } from '../../components/ui/Textarea';
import { useAuth } from '../../providers/AuthProvider';
import { useToast } from '../../providers/ToastProvider';
import { apiClient, apiErrorMessage } from '../../services/apiClient';
import type { ApprovalRequest, PaginatedData } from '../../types/api';
import { codeLabel, formatDate } from '../../utils/format';

/** The kinds of request, and what a yes or a no does to each. */
const KINDS: Record<string, { label: string; approve: string; reject: string }> = {
  purchase_order: {
    label: 'Purchase order',
    approve: 'The order can then be placed with the supplier.',
    reject: 'The order will be cancelled.',
  },
  stock_count: {
    label: 'Stock count',
    approve: 'Your stock will change to the numbers that were counted.',
    reject: 'Your stock stays as it is.',
  },
  expense: {
    label: 'Expense',
    approve: 'The expense can then be paid.',
    reject: 'The expense will be cancelled.',
  },
  sales_invoice: {
    label: 'Discount on a bill',
    approve: 'Your answer is kept with the request. The bill does not change.',
    reject: 'Your answer is kept with the request. The bill does not change.',
  },
};

/** Where the thing that is asked about can be looked at. */
const PLACE: Record<string, { to: (id: string) => string; permission: string }> = {
  purchase_order: { to: () => '/purchases/orders', permission: 'purchase_orders:view' },
  stock_count: { to: () => '/inventory/stock-counts', permission: 'stock_adjustments:view' },
  expense: { to: () => '/finance/expenses', permission: 'expenses:view' },
  sales_invoice: { to: (id) => `/sales/invoices/${id}`, permission: 'invoices:view' },
};

const kindLabel = (r: ApprovalRequest) => KINDS[r.entityType]?.label ?? codeLabel(r.entityType);

export function ApprovalsPage() {
  const { hasPermission } = useAuth();
  const { showToast } = useToast();
  const qc = useQueryClient();
  const canDecide = hasPermission('approvals:edit');

  const [page, setPage] = useState(1);
  const [statusFilter, setStatusFilter] = useState('pending');
  const [typeFilter, setTypeFilter] = useState('');
  const [decisionTarget, setDecisionTarget] = useState<{
    req: ApprovalRequest;
    action: 'approve' | 'reject';
  } | null>(null);
  const [reviewNotes, setReviewNotes] = useState('');

  const listQ = useQuery({
    queryKey: ['approvals', page, statusFilter, typeFilter],
    queryFn: () => {
      const p = new URLSearchParams({ page: String(page), limit: '20' });
      if (statusFilter) p.set('status', statusFilter);
      if (typeFilter) p.set('requestType', typeFilter);
      return apiClient.get<PaginatedData<ApprovalRequest>>(`/approvals?${p.toString()}`);
    },
  });

  const decideMutation = useMutation({
    mutationFn: () =>
      apiClient.post(`/approvals/${decisionTarget!.req.id}/${decisionTarget!.action}`, {
        reviewNotes: reviewNotes || undefined,
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['approvals'] });
      qc.invalidateQueries({ queryKey: ['stock-counts'] });
      qc.invalidateQueries({ queryKey: ['purchase-orders'] });
      qc.invalidateQueries({ queryKey: ['expenses'] });
      qc.invalidateQueries({ queryKey: ['dashboard-summary'] });
      setDecisionTarget(null);
      setReviewNotes('');
      showToast('success', decisionTarget?.action === 'reject' ? 'Request rejected' : 'Request approved');
    },
    onError: (err) => {
      showToast('error', 'Your answer was not saved', apiErrorMessage(err));
    },
  });

  const decide = (req: ApprovalRequest, action: 'approve' | 'reject') => {
    setDecisionTarget({ req, action });
    setReviewNotes('');
  };

  const columns: ColumnDef<ApprovalRequest>[] = [
    {
      key: 'entityType',
      header: 'Request',
      render: (r) => (
        <>
          <span className="font-semibold">{kindLabel(r)}</span>
          <span className="block text-ink-secondary">
            {PLACE[r.entityType] && hasPermission(PLACE[r.entityType].permission) ? (
              <Link to={PLACE[r.entityType].to(r.entityId)} className="text-brand hover:underline">
                {r.entityNumber || 'Open it'}
              </Link>
            ) : (
              r.entityNumber
            )}
          </span>
        </>
      ),
    },
    { key: 'reason', header: 'Why', render: (r) => <span className="whitespace-normal">{r.reason || '-'}</span> },
    { key: 'requestedByName', header: 'Asked by', render: (r) => r.requestedByName },
    { key: 'createdAt', header: 'Date', render: (r) => formatDate(r.createdAt) },
    { key: 'status', header: 'Status', render: (r) => <StatusBadge status={r.status} /> },
    {
      key: 'actions',
      header: '',
      align: 'right',
      render: (r) =>
        r.status === 'pending' && canDecide ? (
          <RowActions>
            <Button size="sm" onClick={() => decide(r, 'approve')}>
              Approve
            </Button>
            <Button size="sm" variant="danger" onClick={() => decide(r, 'reject')}>
              Reject
            </Button>
          </RowActions>
        ) : (
          <span className="whitespace-normal text-ink-secondary">{r.reviewNotes}</span>
        ),
    },
  ];

  return (
    <div className="space-y-5">
      <PageHeader
        title="Approvals"
        subtitle="Purchase orders, discounts, expenses and stock corrections waiting for a yes or no."
      />

      <DataTable
        columns={columns}
        data={listQ.data?.items ?? []}
        rowKey={(r) => r.id}
        isLoading={listQ.isLoading}
        error={listQ.isError ? apiErrorMessage(listQ.error) : null}
        pagination={listQ.data?.pagination}
        onPageChange={setPage}
        emptyTitle="Nothing is waiting"
        emptyMessage="When someone asks for a yes or no, it shows up here."
        filters={
          <>
            <div className="w-40">
              <Select
                searchable={false}
                aria-label="Status"
                value={statusFilter}
                onChange={(e) => {
                  setStatusFilter(e.target.value);
                  setPage(1);
                }}
              >
                <option value="pending">Waiting</option>
                <option value="approved">Approved</option>
                <option value="rejected">Rejected</option>
                <option value="all">Any status</option>
              </Select>
            </div>
            <div className="w-48">
              <Select
                searchable={false}
                aria-label="Kind of request"
                value={typeFilter}
                onChange={(e) => {
                  setTypeFilter(e.target.value);
                  setPage(1);
                }}
              >
                <option value="">All requests</option>
                {Object.entries(KINDS).map(([code, kind]) => (
                  <option key={code} value={code}>
                    {kind.label}
                  </option>
                ))}
              </Select>
            </div>
          </>
        }
      />

      <Modal
        open={Boolean(decisionTarget)}
        onClose={() => setDecisionTarget(null)}
        title={
          decisionTarget
            ? `${codeLabel(decisionTarget.action)} ${kindLabel(decisionTarget.req).toLowerCase()} ${decisionTarget.req.entityNumber ?? ''}?`
            : ''
        }
      >
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            decideMutation.mutate();
          }}
        >
          <p className="text-sm text-ink-secondary">
            {decisionTarget && KINDS[decisionTarget.req.entityType]?.[decisionTarget.action]}{' '}
            {decisionTarget?.req.requestedByName} will be told.
          </p>
          <Textarea
            label="Note for them (optional)"
            rows={2}
            value={reviewNotes}
            onChange={(e) => setReviewNotes(e.target.value)}
          />
          <div className="flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={() => setDecisionTarget(null)}>
              Cancel
            </Button>
            <Button
              type="submit"
              variant={decisionTarget?.action === 'reject' ? 'danger' : 'primary'}
              isLoading={decideMutation.isPending}
            >
              {codeLabel(decisionTarget?.action)}
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
