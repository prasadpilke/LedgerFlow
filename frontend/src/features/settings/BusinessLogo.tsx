import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Button } from '../../components/ui/Button';
import { Sheet } from '../../components/ui/Card';
import { IMAGE_ACCEPT, MAX_IMAGE_BYTES } from '../../hooks/useBusinessImages';
import { useAuth } from '../../providers/AuthProvider';
import { useToast } from '../../providers/ToastProvider';
import { apiClient, apiErrorMessage, FormError } from '../../services/apiClient';
import { resolveImageUrl } from '../../utils/imageUrl';

/** The logo above the business name on every bill. It is saved at once. */
export function BusinessLogo({ name, logoUrl }: { name: string; logoUrl: string | null }) {
  const { showToast } = useToast();
  const qc = useQueryClient();
  const canEdit = useAuth().hasPermission('settings:edit');

  const mutation = useMutation({
    mutationFn: async (file: File | null) => {
      if (!file) return apiClient.put('/organizations/current', { logoUrl: null });
      if (!IMAGE_ACCEPT.split(',').includes(file.type)) throw new FormError('Choose a PNG, JPG or WebP image');
      if (file.size > MAX_IMAGE_BYTES) throw new FormError('The image must be 1 MB or smaller');
      const body = new FormData();
      body.append('logo', file);
      return apiClient.post('/organizations/current/logo', body);
    },
    onSuccess: (_saved, file) => {
      void qc.invalidateQueries({ queryKey: ['org-current'] });
      void qc.invalidateQueries({ queryKey: ['invoice-detail'] });
      showToast('success', file ? 'Logo saved' : 'Logo removed');
    },
    onError: (err) => showToast('error', 'The logo was not changed', apiErrorMessage(err)),
  });

  return (
    <Sheet title="Logo on your bills">
      <div className="p-4 flex flex-wrap items-center gap-4">
        {logoUrl ? (
          <img
            src={resolveImageUrl(logoUrl)}
            alt={`${name} logo`}
            className="h-16 max-w-[200px] object-contain border border-line rounded-md bg-white p-1"
          />
        ) : (
          <p className="text-sm text-ink-secondary">No logo yet. Your bills show the name only.</p>
        )}
        {canEdit && (
          <div className="space-y-1">
            <input
              type="file"
              accept={IMAGE_ACCEPT}
              aria-label="Choose a logo"
              className="text-sm text-ink max-w-full"
              disabled={mutation.isPending}
              onChange={(e) => {
                const file = e.target.files?.[0];
                e.target.value = '';
                if (file) mutation.mutate(file);
              }}
            />
            <p className="text-xs text-ink-secondary">PNG, JPG or WebP, up to 1 MB</p>
          </div>
        )}
        {canEdit && logoUrl && (
          <Button variant="ghost" size="sm" isLoading={mutation.isPending} onClick={() => mutation.mutate(null)}>
            Remove logo
          </Button>
        )}
      </div>
    </Sheet>
  );
}
