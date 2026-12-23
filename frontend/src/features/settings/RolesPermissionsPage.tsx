import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Button } from '../../components/ui/Button';
import { Card, PageHeader } from '../../components/ui/Card';
import { useAuth } from '../../providers/AuthProvider';
import { useToast } from '../../providers/ToastProvider';
import { apiClient, apiErrorMessage } from '../../services/apiClient';
import { PermissionMatrix } from './PermissionMatrix';
import type { RolesResponse } from './staffTypes';

export function RolesPermissionsPage() {
  const { activeOrg, hasPermission } = useAuth();
  const { showToast } = useToast();
  const qc = useQueryClient();

  const rolesQ = useQuery({
    queryKey: ['roles-perms', activeOrg?.organizationId],
    queryFn: () =>
      apiClient.get<RolesResponse>('/organizations/roles'),
  });

  const [selectedRoleId, setSelectedRoleId] = useState<string>('');
  const [draftPerms, setDraftPerms] = useState<string[] | null>(null);

  const roles = rolesQ.data?.roles ?? [];
  const activeRole = roles.find((r) => r.id === selectedRoleId) ?? roles[0];
  const currentPerms = draftPerms ?? activeRole?.permissions ?? [];

  const saveMutation = useMutation({
    mutationFn: () =>
      apiClient.put(`/organizations/roles/${activeRole?.id}/permissions`, {
        permissions: currentPerms,
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['roles-perms'] });
      setDraftPerms(null);
      showToast('success', 'Role permissions updated');
    },
    onError: (err) => {
      showToast('error', 'Failed', apiErrorMessage(err));
    },
  });

  const readOnly = activeRole?.code === 'business_owner' || !hasPermission('staff:edit');

  return (
    <div className="space-y-5">
      <PageHeader
        title="Roles &amp; Permissions"
        subtitle="Starting points for new staff. Staff with custom permissions are not affected."
      />

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
        <Card className="p-3 space-y-1 h-fit">
          {roles.map((role) => (
            <button
              key={role.id}
              type="button"
              onClick={() => {
                setSelectedRoleId(role.id);
                setDraftPerms(null);
              }}
              className={`w-full text-left px-3 py-2.5 rounded-md transition-colors ${
                activeRole?.id === role.id
                  ? 'bg-brand text-brand-on'
                  : 'text-ink hover:bg-surface-bg'
              }`}
            >
              <p className="text-sm font-medium">{role.name}</p>
              <p
                className={`text-xs ${
                  activeRole?.id === role.id ? 'text-brand-on/80' : 'text-ink-secondary'
                }`}
              >
                {role.permissions.length} permissions
              </p>
            </button>
          ))}
        </Card>

        {activeRole && (
          <Card className="lg:col-span-2 p-5 space-y-4">
            <div className="flex items-center justify-between border-b border-line pb-3">
              <div>
                <h2 className="text-base font-semibold text-ink">{activeRole.name}</h2>
                <p className="text-xs text-ink-secondary">{activeRole.description}</p>
              </div>
              {!readOnly && (
                <Button
                  size="sm"
                  onClick={() => saveMutation.mutate()}
                  isLoading={saveMutation.isPending}
                >
                  Save Permissions
                </Button>
              )}
            </div>

            <PermissionMatrix
              key={activeRole.id}
              features={rolesQ.data?.features ?? []}
              value={currentPerms}
              onChange={setDraftPerms}
              disabled={readOnly}
              canGrant={(code) => hasPermission(code)}
            />
          </Card>
        )}
      </div>
    </div>
  );
}
