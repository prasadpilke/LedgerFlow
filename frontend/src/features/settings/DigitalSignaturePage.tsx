import { useMutation, useQueryClient } from '@tanstack/react-query';
import { PenTool, Stamp, Trash2, Upload } from 'lucide-react';
import { useState } from 'react';
import { Badge } from '../../components/ui/Badge';
import { Card, PageHeader } from '../../components/ui/Card';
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
  { kind: 'signature', title: 'Signature', icon: PenTool, empty: 'No signature saved yet.' },
  { kind: 'stamp', title: 'Company Stamp', icon: Stamp, empty: 'No company stamp saved yet.' },
] as const;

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
    onSuccess: () => onSaved('Default updated'),
    onError: (err) => showToast('error', 'Could not set the default', apiErrorMessage(err)),
  });

  const deleteMutation = useMutation({
    mutationFn: (id: string) => apiClient.delete(`/business-images/${id}`),
    onSuccess: () => {
      onSaved('Image deleted');
      setDeleting(null);
    },
    onError: (err) => showToast('error', 'Could not delete the image', apiErrorMessage(err)),
  });

  return (
    <div className="space-y-5">
      <PageHeader
        title="Digital Signature"
        subtitle={`Signature and stamp images of ${activeOrg?.organizationName ?? 'your business'}, used on invoices and quotations`}
      />
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        {SECTIONS.map(({ kind, title, icon: Icon, empty }) => {
          const saved = images.filter((i) => i.kind === kind);
          return (
            <Card key={kind} className="p-5 space-y-4">
              <div className="flex items-center justify-between gap-3">
                <h2 className="text-base font-semibold text-ink flex items-center gap-2">
                  <Icon className="h-4 w-4 text-brand" />
                  {title}
                </h2>
                {canEdit && (
                  <label className="inline-flex items-center gap-2 h-9 px-3.5 rounded-md border border-line-strong bg-surface text-sm font-medium text-ink cursor-pointer hover:bg-surface-subtle focus-within:ring-2 focus-within:ring-brand/30">
                    <Upload className="h-4 w-4" />
                    Upload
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
                )}
              </div>
              <p className="text-xs text-ink-secondary">
                PNG, JPG or WebP, up to 1 MB. A PNG with a transparent background prints best.
              </p>
              {saved.length === 0 ? (
                <p className="py-8 text-center text-sm text-ink-secondary border border-dashed border-line rounded-md">
                  {isLoading ? 'Loading...' : empty}
                </p>
              ) : (
                <ul className="space-y-3">
                  {saved.map((image) => (
                    <li key={image.id} className="flex items-center gap-4 p-3 border border-line rounded-md">
                      <div className="h-20 w-36 shrink-0 flex items-center justify-center bg-white border border-line rounded p-1">
                        <img
                          src={resolveImageUrl(image.url)}
                          alt={image.name}
                          className="max-h-full max-w-full object-contain"
                        />
                      </div>
                      <div className="flex-1 min-w-0 space-y-1.5">
                        <p className="text-sm font-medium text-ink truncate">{image.name}</p>
                        <p className="text-xs text-ink-secondary">Added {formatDate(image.createdAt)}</p>
                        <div className="flex items-center gap-2">
                          {image.isDefault ? (
                            <Badge variant="success">Default</Badge>
                          ) : (
                            canEdit && (
                              <button
                                type="button"
                                onClick={() => defaultMutation.mutate(image.id)}
                                disabled={defaultMutation.isPending}
                                className="text-xs font-medium text-brand hover:underline"
                              >
                                Set as default
                              </button>
                            )
                          )}
                        </div>
                      </div>
                      {canEdit && (
                        <button
                          type="button"
                          onClick={() => setDeleting(image)}
                          aria-label={`Delete ${image.name}`}
                          className="p-2 rounded text-ink-secondary hover:bg-status-errorBg hover:text-status-errorText"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </Card>
          );
        })}
      </div>

      <ConfirmDialog
        open={Boolean(deleting)}
        onClose={() => setDeleting(null)}
        onConfirm={() => deleting && deleteMutation.mutate(deleting.id)}
        title="Delete Image"
        message={`Delete "${deleting?.name}"? Bills that already use it keep showing it.`}
        confirmLabel="Delete"
        isLoading={deleteMutation.isPending}
      />
    </div>
  );
}
