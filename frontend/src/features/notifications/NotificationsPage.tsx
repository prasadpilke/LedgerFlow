import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Badge } from '../../components/ui/Badge';
import { Button, LinkButton } from '../../components/ui/Button';
import { PageHeader } from '../../components/ui/Card';
import { DataTable, RowActions, type ColumnDef } from '../../components/ui/DataTable';
import { Select } from '../../components/ui/Select';
import { alertLink } from '../../lib/alertLinks';
import { useToast } from '../../providers/ToastProvider';
import { apiClient, apiErrorMessage } from '../../services/apiClient';
import type { PaginatedData } from '../../types/api';
import { codeLabel, formatDate } from '../../utils/format';

interface NotificationRow {
  id: string;
  eventType: string;
  title: string;
  message: string;
  entityType: string | null;
  entityId: string | null;
  isRead: boolean;
  createdAt: string;
}

/** The alert codes the server writes, in plain words. */
const ALERTS: Record<string, string> = {
  low_stock: 'Low stock',
  out_of_stock: 'Out of stock',
  near_expiry: 'Close to expiry',
  expired_batch: 'Expired',
  overdue_receivable: 'Late customer payment',
  overdue_payable: 'Late supplier bill',
  approval_request: 'Asks for approval',
  approval_decision: 'Answer to a request',
  recurring_due: 'Repeat invoice due',
};

export function NotificationsPage() {
  const { showToast } = useToast();
  const qc = useQueryClient();

  const [page, setPage] = useState(1);
  const [unreadOnly, setUnreadOnly] = useState(false);
  const [typeFilter, setTypeFilter] = useState('');

  const listQ = useQuery({
    queryKey: ['notifications-page', page, unreadOnly, typeFilter],
    queryFn: () => {
      const p = new URLSearchParams({
        page: String(page),
        limit: '20',
        unreadOnly: String(unreadOnly),
      });
      if (typeFilter) p.set('type', typeFilter);
      return apiClient.get<PaginatedData<NotificationRow> & { unreadCount: number }>(
        `/notifications?${p.toString()}`,
      );
    },
  });

  const refreshMutation = useMutation({
    mutationFn: () => apiClient.post('/notifications/refresh'),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['notifications-page'] });
      qc.invalidateQueries({ queryKey: ['notifications-bell'] });
      showToast('success', 'Alerts are up to date');
    },
    onError: (err) => {
      showToast('error', 'Alerts could not be checked', apiErrorMessage(err));
    },
  });

  const markReadMutation = useMutation({
    mutationFn: (id: string) => apiClient.post(`/notifications/${id}/read`),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['notifications-page'] });
      qc.invalidateQueries({ queryKey: ['notifications-bell'] });
    },
  });

  const markAllMutation = useMutation({
    mutationFn: () => apiClient.post('/notifications/mark-all-read'),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['notifications-page'] });
      qc.invalidateQueries({ queryKey: ['notifications-bell'] });
      showToast('success', 'All marked as read');
    },
  });

  const columns: ColumnDef<NotificationRow>[] = [
    {
      key: 'title',
      header: 'Alert',
      render: (n) => (
        <>
          <span className={n.isRead ? 'text-ink-secondary' : 'font-semibold'}>{n.title}</span>
          <span className="block whitespace-normal text-ink-secondary">{n.message}</span>
        </>
      ),
    },
    {
      key: 'eventType',
      header: 'About',
      render: (n) => (
        <Badge variant={['out_of_stock', 'expired_batch'].includes(n.eventType) ? 'danger' : 'warning'}>
          {ALERTS[n.eventType] ?? codeLabel(n.eventType)}
        </Badge>
      ),
    },
    { key: 'createdAt', header: 'Date', render: (n) => formatDate(n.createdAt) },
    {
      key: 'actions',
      header: '',
      align: 'right',
      render: (n) =>
        (!n.isRead || alertLink(n)) && (
          <RowActions>
            {alertLink(n) && (
              <LinkButton size="sm" variant="secondary" to={alertLink(n)!}>
                Open
              </LinkButton>
            )}
            {!n.isRead && (
              <Button size="sm" variant="ghost" onClick={() => markReadMutation.mutate(n.id)}>
                Mark as read
              </Button>
            )}
          </RowActions>
        ),
    },
  ];

  return (
    <div className="space-y-5">
      <PageHeader
        title="Notifications"
        subtitle={`${listQ.data?.unreadCount ?? 0} not read yet`}
        actions={
          <>
            <Button variant="secondary" onClick={() => refreshMutation.mutate()} isLoading={refreshMutation.isPending}>
              Check for new alerts
            </Button>
            <Button onClick={() => markAllMutation.mutate()} isLoading={markAllMutation.isPending}>
              Mark all as read
            </Button>
          </>
        }
      />

      <DataTable
        columns={columns}
        data={listQ.data?.items ?? []}
        rowKey={(n) => n.id}
        isLoading={listQ.isLoading}
        error={listQ.isError ? apiErrorMessage(listQ.error) : null}
        pagination={listQ.data?.pagination}
        onPageChange={setPage}
        emptyTitle="Nothing to tell you"
        emptyMessage="Low stock, late bills and goods close to expiry show up here by themselves."
        filters={
          <div className="flex flex-wrap items-center gap-3">
            <div className="w-52">
              <Select
                searchable={false}
                aria-label="About"
                value={typeFilter}
                onChange={(e) => {
                  setTypeFilter(e.target.value);
                  setPage(1);
                }}
              >
                <option value="">All alerts</option>
                {Object.entries(ALERTS).map(([code, label]) => (
                  <option key={code} value={code}>
                    {label}
                  </option>
                ))}
              </Select>
            </div>
            <label className="h-11 flex items-center gap-2 text-sm text-ink cursor-pointer">
              <input
                type="checkbox"
                checked={unreadOnly}
                onChange={(e) => {
                  setUnreadOnly(e.target.checked);
                  setPage(1);
                }}
              />
              Not read yet
            </label>
          </div>
        }
      />
    </div>
  );
}
