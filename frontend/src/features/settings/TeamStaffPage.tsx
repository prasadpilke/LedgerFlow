import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { AreaTile } from '../../components/layout/AreaTile';
import { Avatar } from '../../components/ui/Avatar';
import { Button, LinkButton } from '../../components/ui/Button';
import { Card, Facts, PageHeader, StatusBadge } from '../../components/ui/Card';
import { SearchBox } from '../../components/ui/DataTable';
import { LoadError } from '../../components/ui/LoadError';
import { ConfirmDialog } from '../../components/ui/Modal';
import { useAuth } from '../../providers/AuthProvider';
import { useToast } from '../../providers/ToastProvider';
import { apiClient, apiErrorMessage } from '../../services/apiClient';
import { formatMobile } from '../../utils/format';
import { areasOpenTo } from './AccessEditor';
import type { StaffRow } from './staffTypes';

/** The list of staff. */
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
      showToast('success', `${removing?.fullName ?? 'The staff member'} was removed`);
      setRemoving(null);
    },
    onError: (err) => {
      showToast('error', 'They were not removed', apiErrorMessage(err));
    },
  });

  const q = search.trim().toLowerCase();
  const rows = (staffQ.data ?? []).filter((m) =>
    [m.fullName, m.mobileNumber, m.email, m.employeeCode, m.designation, ...m.roles.map((r) => r.name)].some((v) =>
      v?.toLowerCase().includes(q),
    ),
  );
  const manageable = (m: StaffRow) => !m.isOwner && m.userId !== data?.user.id;

  const canEdit = (m: StaffRow) => manageable(m) && hasPermission('staff:edit');
  const canRemove = (m: StaffRow) => manageable(m) && hasPermission('staff:delete');

  return (
    <div className="space-y-5">
      <PageHeader
        title="Staff"
        subtitle="Everyone who can log in. They use their own mobile number and an OTP, and see only what you allow."
        actions={
          hasPermission('staff:create') && (
            <Button onClick={() => navigate('/team/staff/new')}>
              <Plus className="h-4 w-4" />
              Add staff
            </Button>
          )
        }
      />
      <SearchBox value={search} onChange={setSearch} placeholder="Search name, mobile or role" />

      {staffQ.isError ? (
        <LoadError onRetry={() => void staffQ.refetch()} />
      ) : staffQ.isLoading ? (
        <p className="py-8 text-center text-sm text-ink-secondary">Loading…</p>
      ) : rows.length === 0 ? (
        <Card className="p-8 text-center">
          <p className="text-base font-semibold">No staff found</p>
          <p className="mt-1 text-sm text-ink-secondary">
            Add somebody with their mobile number, and they can log in with it.
          </p>
        </Card>
      ) : (
        <ul className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {rows.map((m) => (
            <li
              key={m.membershipId}
              className="flex flex-col bg-surface border border-line border-t-2 border-t-brand rounded-b-md"
            >
              <div className="flex-1 p-4 space-y-4">
                <div className="flex items-start gap-3">
                  <Avatar name={m.fullName} size="md" />
                  <div className="flex-1 min-w-0">
                    <h2 className="text-lg leading-snug font-bold break-words">{m.fullName}</h2>
                    <p className="text-sm text-ink-secondary">
                      {[...new Set([m.isOwner ? 'Business Owner' : m.roles[0]?.name, m.designation])].filter(Boolean).join(', ')}
                    </p>
                  </div>
                  <StatusBadge status={m.isActive ? 'active' : 'inactive'} />
                </div>
                <Facts
                  items={[
                    { label: 'Mobile no.', value: formatMobile(m.mobileNumber) || m.email || '-' },
                    { label: 'Works at', value: [m.businessName, m.assignedWarehouseName].filter(Boolean).join(', ') },
                    ...(m.employeeCode ? [{ label: 'Staff code', value: m.employeeCode }] : []),
                  ]}
                />
                <div>
                  <p className="text-sm text-ink-secondary">
                    {m.hasCustomPermissions ? 'Can open, changed by hand' : 'Can open'}
                  </p>
                  <ul className="mt-1.5 flex flex-wrap gap-x-3 gap-y-2">
                    {areasOpenTo(m.permissions).map((a) => (
                      <li key={a.id} className="flex flex-col items-center gap-0.5 text-xs font-semibold">
                        <AreaTile area={a.id} />
                        {a.label}
                      </li>
                    ))}
                  </ul>
                </div>
              </div>
              {(canEdit(m) || canRemove(m)) && (
                <div className="px-2 py-1.5 flex justify-end gap-1 border-t border-line">
                  {canEdit(m) && (
                    <LinkButton
                      to={`/team/staff/${m.membershipId}/edit`}
                      size="sm"
                      variant="ghost"
                      aria-label={`Edit ${m.fullName}`}
                    >
                      Edit
                    </LinkButton>
                  )}
                  {canRemove(m) && (
                    <Button size="sm" variant="ghost" aria-label={`Remove ${m.fullName}`} onClick={() => setRemoving(m)}>
                      Remove
                    </Button>
                  )}
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
      <ConfirmDialog
        open={Boolean(removing)}
        onClose={() => setRemoving(null)}
        onConfirm={() => removing && removeMutation.mutate(removing.membershipId)}
        title={`Remove ${removing?.fullName ?? 'this person'}?`}
        message={`They can no longer open ${activeOrg?.organizationName}, starting now. Bills and entries they made stay.`}
        confirmLabel="Remove"
        isLoading={removeMutation.isPending}
      />
    </div>
  );
}
