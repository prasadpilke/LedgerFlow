import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Button } from '../../components/ui/Button';
import { LoadError } from '../../components/ui/LoadError';
import { SlipFooter, SlipSheet } from '../../components/ui/Slip';
import { useAuth } from '../../providers/AuthProvider';
import { useToast } from '../../providers/ToastProvider';
import { apiClient, apiErrorMessage } from '../../services/apiClient';
import { AccessEditor, menuFacts } from './AccessEditor';
import { JobCards } from './JobCards';
import type { RolesResponse } from './staffTypes';

/** What each role may do. */
export function RolesPermissionsPage() {
  const { activeOrg, hasPermission } = useAuth();
  const { showToast } = useToast();
  const qc = useQueryClient();

  const rolesQ = useQuery({
    queryKey: ['roles-perms', activeOrg?.organizationId],
    queryFn: () => apiClient.get<RolesResponse>('/organizations/roles'),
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
      showToast('success', `${activeRole?.name} saved`);
    },
    onError: (err) => {
      showToast('error', 'The role was not saved', apiErrorMessage(err));
    },
  });

  const readOnly = activeRole?.code === 'business_owner' || !hasPermission('staff:edit');

  return (
    <SlipSheet
      title="Roles"
      hint="Ready-made access for common jobs. Staff whose access you changed by hand are not affected."
      width="full"
      facts={activeRole && [{ label: 'Role', value: activeRole.name }, ...menuFacts(currentPerms)]}
    >
      {rolesQ.isError ? (
        <LoadError onRetry={() => void rolesQ.refetch()} />
      ) : !activeRole ? (
        <p className="py-8 text-center text-sm text-ink-secondary">Loading…</p>
      ) : (
        <div className="space-y-8">
          <JobCards
            roles={roles}
            value={activeRole.id}
            onChange={(id) => {
              setSelectedRoleId(id);
              setDraftPerms(null);
            }}
          />
          <section aria-labelledby="role-access">
            <h2 id="role-access" className="text-lg font-bold">
              What may this role do?
            </h2>
            <p className="mt-0.5 mb-4 text-sm text-ink-secondary">
              {activeRole.code === 'business_owner'
                ? 'The owner always has everything.'
                : readOnly
                  ? 'You can look at this, but not change it.'
                  : 'Press a word to allow it or to take it away.'}
            </p>
            <AccessEditor
              features={rolesQ.data?.features ?? []}
              value={currentPerms}
              onChange={setDraftPerms}
              disabled={readOnly}
              canGrant={(code) => hasPermission(code)}
            />
          </section>
          {draftPerms && (
            <SlipFooter>
              <Button type="button" variant="secondary" onClick={() => setDraftPerms(null)}>
                Undo changes
              </Button>
              <Button onClick={() => saveMutation.mutate()} isLoading={saveMutation.isPending}>
                Save role
              </Button>
            </SlipFooter>
          )}
        </div>
      )}
    </SlipSheet>
  );
}
