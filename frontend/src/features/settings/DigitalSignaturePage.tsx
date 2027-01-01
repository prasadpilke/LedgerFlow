import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Upload } from 'lucide-react';
import { useState } from 'react';
import { Badge } from '../../components/ui/Badge';
import { Button, LinkButton } from '../../components/ui/Button';
import { PageHeader, Sheet } from '../../components/ui/Card';
import { ConfirmDialog } from '../../components/ui/Modal';
import { IMAGE_ACCEPT, useBusinessImages } from '../../hooks/useBusinessImages';
import { syncEntity } from '../../lib/syncCache';
import { useAuth } from '../../providers/AuthProvider';
import { useToast } from '../../providers/ToastProvider';
import { apiClient, apiErrorMessage } from '../../services/apiClient';
import type { BusinessImage } from '../../types/api';
import { formatDate } from '../../utils/format';
import { resolveImageUrl } from '../../utils/imageUrl';

const SECTIONS = [
  { kind: 'signature', title: 'Signature', empty: 'No signature saved yet.' },
  { kind: 'stamp', title: 'Company stamp', empty: 'No company stamp saved yet.' },
] as const;

/** The saved signatures and stamps of a business. */
export function DigitalSignaturePage() {
  const { activeOrg, hasPermission } = useAuth();
  const { showToast } = useToast();
  const qc = useQueryClient();
  const canEdit = hasPermission('settings:edit');
  const { images, isLoading, uploadMutation } = useBusinessImages();
  const [deleting, setDeleting] = useState<BusinessImage | null>(null);

  const onSaved = (message: string) => {
    syncEntity(qc, 'settings', { businessId: activeOrg?.organizationId });
    showToast('success', message);
  };

  const defaultMutation = useMutation({
    mutationFn: (id: string) => apiClient.put(`/business-images/${id}/default`),
    onSuccess: () => onSaved('This one is now put on new bills'),
    onError: (err) => showToast('error', 'The default was not changed', apiErrorMessage(err)),
  });

  const deleteMutation = useMutation({
    mutationFn: (id: string) => apiClient.delete(`/business-images/${id}`),
    onSuccess: () => {
      onSaved('Picture deleted');
      setDeleting(null);
    },
    onError: (err) => showToast('error', 'The picture was not deleted', apiErrorMessage(err)),
  });

  return (
    <div className="space-y-5">
      <PageHeader
        title="Digital signature"
        subtitle="Pictures of your signature and company stamp. The default ones are put on new bills."
        actions={
          canEdit && (
            <LinkButton to="/settings/signatory" variant="secondary">
              Draw a signature
            </LinkButton>
          )
        }
      />
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5 items-start">
        {SECTIONS.map(({ kind, title, empty }) => {
          const saved = images.filter((i) => i.kind === kind);
          return (
            <Sheet
              key={kind}
              title={title}
              action={
                canEdit && (
                  <label className="inline-flex items-center gap-2 h-9 px-3 rounded-md border border-line-strong bg-surface text-sm font-semibold text-ink whitespace-nowrap cursor-pointer hover:border-brand hover:text-brand focus-within:ring-2 focus-within:ring-brand/30">
                    <Upload className="h-4 w-4" />
                    Add a picture
                    <input
                      type="file"
                      accept={IMAGE_ACCEPT}
                      aria-label={`Upload ${title.toLowerCase()}`}
                      className="sr-only"
                      disabled={uploadMutation.isPending}
                      onChange={(e) => {
                        const file = e.target.files?.[0];
                        e.target.value = '';
                        if (file) uploadMutation.mutate({ kind, file, name: file.name });
                      }}
                    />
                  </label>
                )
              }
            >
              {saved.length === 0 ? (
                <p className="px-4 py-8 text-center text-sm text-ink-secondary">{isLoading ? 'Loading…' : empty}</p>
              ) : (
                <ul className="divide-y divide-line">
                  {saved.map((image) => (
                    <li key={image.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 p-4">
                      <div className="h-20 w-36 shrink-0 flex items-center justify-center bg-white border border-line rounded-md p-1">
                        <img
                          src={resolveImageUrl(image.url)}
                          alt={image.name}
                          className="max-h-full max-w-full object-contain"
                        />
                      </div>
                      <div className="flex-1 min-w-[8rem] text-sm">
                        <p className="font-semibold text-ink break-words">{image.name}</p>
                        <p className="mb-1 text-ink-secondary">Added on {formatDate(image.createdAt)}</p>
                        {image.isDefault && <Badge variant="success">Default</Badge>}
                      </div>
                      {canEdit && (
                        <div className="flex gap-1">
                          {!image.isDefault && (
                            <Button
                              size="sm"
                              variant="ghost"
                              aria-label={`Use ${image.name} on new bills`}
                              disabled={defaultMutation.isPending}
                              onClick={() => defaultMutation.mutate(image.id)}
                            >
                              Use this one
                            </Button>
                          )}
                          <Button
                            size="sm"
                            variant="ghost"
                            aria-label={`Delete ${image.name}`}
                            onClick={() => setDeleting(image)}
                          >
                            Delete
                          </Button>
                        </div>
                      )}
                    </li>
                  ))}
                </ul>
              )}
              <p className="px-4 py-3 border-t border-line text-sm text-ink-secondary">
                PNG, JPG or WebP, up to 1 MB. A PNG without a background looks best on paper.
              </p>
            </Sheet>
          );
        })}
      </div>

      <ConfirmDialog
        open={Boolean(deleting)}
        onClose={() => setDeleting(null)}
        onConfirm={() => deleting && deleteMutation.mutate(deleting.id)}
        title="Delete this picture?"
        message={`${deleting?.name ?? 'It'} can no longer be put on new bills. Bills that already have it keep it.`}
        confirmLabel="Delete"
        isLoading={deleteMutation.isPending}
      />
    </div>
  );
}
