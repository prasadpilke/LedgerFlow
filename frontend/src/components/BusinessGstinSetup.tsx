import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { syncEntity } from '../lib/syncCache';
import { useAuth } from '../providers/AuthProvider';
import { useToast } from '../providers/ToastProvider';
import { apiClient, apiErrorMessage } from '../services/apiClient';
import { Button } from './ui/Button';
import { Input } from './ui/Input';

/** Lets the owner save the GSTIN of the business while billing, which switches GST on. */
export function BusinessGstinSetup() {
  const { activeOrg, hasPermission, refreshSession } = useAuth();
  const { showToast } = useToast();
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const [gstin, setGstin] = useState('');

  const saveMutation = useMutation({
    mutationFn: async () => {
      await apiClient.put('/organizations/current', { gstRegistered: true, gstin });
      await refreshSession({ silent: true });
    },
    onSuccess: () => {
      syncEntity(qc, 'settings', { businessId: activeOrg?.organizationId });
      showToast('success', 'Business GSTIN saved', 'GST is now calculated on this bill.');
    },
    onError: (err) => showToast('error', 'Could not save GSTIN', apiErrorMessage(err)),
  });

  return (
    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-3 rounded-md border border-line bg-surface-bg">
      <p className="text-xs text-ink-secondary">
        This business has no GSTIN, so the bill is made without GST.
      </p>
      {hasPermission('settings:edit') &&
        (open ? (
          <form
            className="flex items-start gap-2 w-full sm:w-auto"
            onSubmit={(e) => {
              e.preventDefault();
              saveMutation.mutate();
            }}
          >
            <div className="flex-1 sm:w-56">
              <Input
                aria-label="Business GSTIN"
                placeholder="15-character GSTIN"
                maxLength={15}
                autoFocus
                value={gstin}
                onChange={(e) => setGstin(e.target.value.toUpperCase().replace(/\s/g, ''))}
              />
            </div>
            <Button type="submit" disabled={gstin.length !== 15} isLoading={saveMutation.isPending}>
              Save GSTIN
            </Button>
            <Button type="button" variant="secondary" onClick={() => setOpen(false)}>
              Cancel
            </Button>
          </form>
        ) : (
          <Button type="button" size="sm" variant="secondary" onClick={() => setOpen(true)}>
            Add Business GSTIN
          </Button>
        ))}
    </div>
  );
}
