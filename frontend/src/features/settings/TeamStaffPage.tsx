import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Edit2, Plus, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Button } from '../../components/ui/Button';
import { PageHeader, StatusBadge } from '../../components/ui/Card';
import { DataTable, type ColumnDef } from '../../components/ui/DataTable';
import { ConfirmDialog } from '../../components/ui/Modal';
import { useAuth } from '../../providers/AuthProvider';
import { useToast } from '../../providers/ToastProvider';
import { apiClient, apiErrorMessage } from '../../services/apiClient';
import { formatMobile } from '../../utils/format';
import type { StaffRow } from './staffTypes';

export function TeamStaffPage() {
  const { activeOrg, data, hasPermission } = useAuth();
  const { showToast } = useToast();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const [search, setSearch] = useState('');
  const [removing, setRemoving] = useState<StaffRow | null>(null);

  const staffQ = useQuery({
    queryKey: ['staff', activeOrg?.organizationId],
    queryFn: () => apiClient.get<StaffRow[]>('/organizations/staff'),
  });

  const removeMutation = useMutation({
    mutationFn: (membershipId: string) => apiClient.delete(`/organizations/staff/${membershipId}`),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['staff'] });
      showToast('success', 'Staff member removed');
      setRemoving(null);
    },
    onError: (err) => {
      showToast('error', 'Could not remove', apiErrorMessage(err));
    },
  });

  const q = search.trim().toLowerCase();
  const rows = (staffQ.data ?? []).filter((m) =>
    [m.fullName, m.mobileNumber, m.email, m.employeeCode, m.designation, ...m.roles.map((r) => r.name)].some((v) =>
      v?.toLowerCase().includes(q),
    ),
  );
  const manageable = (m: StaffRow) => !m.isOwner && m.userId !== data?.user.id;

  const columns: ColumnDef<StaffRow>[] = [
    {
      key: 'fullName',
      header: 'Staff Name',
      render: (m) => (
        <div>
          <p className="font-medium text-ink">{m.fullName}</p>
          {m.employeeCode && <p className="text-xs text-ink-secondary">{m.employeeCode}</p>}
        </div>
      ),
    },
    {
      key: 'mobileNumber',
      header: 'Mobile Number',
      render: (m) => formatMobile(m.mobileNumber) || m.email || '-',
    },
    {
      key: 'role',
      header: 'Role',
      render: (m) => (
        <div>
          <p>{m.isOwner ? 'Business Owner' : m.roles[0]?.name || '-'}</p>
          {!m.isOwner && (m.designation || m.hasCustomPermissions) && (
            <p className="text-xs text-ink-secondary">
              {[m.designation, m.hasCustomPermissions && 'Custom permissions'].filter(Boolean).join(' · ')}
            </p>
          )}
        </div>
      ),
    },
    {
      key: 'business',
      header: 'Assigned Business',
      render: (m) => (
        <div>
          <p>{m.businessName}</p>
          {m.assignedWarehouseName && <p className="text-xs text-ink-secondary">{m.assignedWarehouseName}</p>}
        </div>
      ),
    },
    { key: 'status', header: 'Status', render: (m) => <StatusBadge status={m.isActive ? 'active' : 'inactive'} /> },
    {
      key: 'actions',
      header: 'Actions',
      align: 'right',
      render: (m) =>
        manageable(m) ? (
          <div className="flex items-center justify-end gap-1">
            {hasPermission('staff:edit') && (
              <Link
                to={`/team/staff/${m.membershipId}/edit`}
                aria-label={`Edit ${m.fullName}`}
                className="p-1.5 rounded text-ink-secondary hover:bg-surface-subtle hover:text-ink"
              >
                <Edit2 className="h-4 w-4" />
              </Link>
            )}
            {hasPermission('staff:delete') && (
              <button
                type="button"
                aria-label={`Remove ${m.fullName}`}
                onClick={() => setRemoving(m)}
                className="p-1.5 rounded text-ink-secondary hover:bg-status-errorBg hover:text-status-errorText"
              >
                <Trash2 className="h-4 w-4" />
              </button>
            )}
          </div>
        ) : null,
    },
  ];

  return (
    <div>
      <PageHeader
        title="Staff"
        subtitle="Staff sign in with their mobile number and an OTP, and see only what you allow"
        actions={
          hasPermission('staff:create') && (
            <Button onClick={() => navigate('/team/staff/new')}>
              <Plus className="h-4 w-4" />
              Add Staff
            </Button>
          )
        }
      />
      <DataTable
        columns={columns}
        data={rows}
        rowKey={(m) => m.membershipId}
        isLoading={staffQ.isLoading}
        error={staffQ.isError ? 'Unable to load staff. Please refresh the page.' : null}
        search={search}
        onSearchChange={setSearch}
        searchPlaceholder="Search by name, mobile or role..."
        emptyTitle="No staff found"
        emptyMessage="Add a staff member with their mobile number to give them access."
      />
      <ConfirmDialog
        open={Boolean(removing)}
        onClose={() => setRemoving(null)}
        onConfirm={() => removing && removeMutation.mutate(removing.membershipId)}
        title="Remove staff member"
        message={`${removing?.fullName} will immediately lose access to ${activeOrg?.organizationName}. Records they created are kept.`}
        confirmLabel="Remove"
        isLoading={removeMutation.isPending}
      />
    </div>
  );
}
