/** The saved pictures of a business, and uploading a new one. */

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { syncEntity } from '../lib/syncCache';
import { useAuth } from '../providers/AuthProvider';
import { useToast } from '../providers/ToastProvider';
import { apiClient, apiErrorMessage, FormError } from '../services/apiClient';
import type { BusinessImage } from '../types/api';

export const IMAGE_ACCEPT = 'image/png,image/jpeg,image/webp';
export const MAX_IMAGE_BYTES = 1024 * 1024;

/** Uploads a signature, stamp or buyer company logo for the active business. */
export async function uploadBusinessImage(
  kind: BusinessImage['kind'] | 'company_logo',
  file: Blob,
  name: string,
): Promise<BusinessImage> {
  if (!IMAGE_ACCEPT.split(',').includes(file.type)) throw new FormError('Choose a PNG, JPG or WebP image');
  if (file.size > MAX_IMAGE_BYTES) throw new FormError('The image must be 1 MB or smaller');
  const body = new FormData();
  body.append('kind', kind);
  body.append('name', name.slice(0, 120));
  body.append('image', file, name);
  return apiClient.post<BusinessImage>('/business-images', body);
}

/** The saved signatures and stamps of the active business. */
export function useBusinessImages() {
  const { activeOrg } = useAuth();
  const { showToast } = useToast();
  const qc = useQueryClient();
  const businessId = activeOrg?.organizationId;

  const imagesQ = useQuery({
    queryKey: ['business-images', businessId],
    queryFn: () => apiClient.get<{ items: BusinessImage[]; autoPlace: boolean }>('/business-images'),
  });

  const uploadMutation = useMutation({
    mutationFn: ({ kind, file, name }: { kind: BusinessImage['kind']; file: Blob; name: string }) =>
      uploadBusinessImage(kind, file, name),
    onSuccess: (saved) => {
      syncEntity(qc, 'settings', { businessId });
      showToast('success', saved.kind === 'stamp' ? 'Stamp saved' : 'Signature saved');
    },
    onError: (err) => showToast('error', 'Upload failed', apiErrorMessage(err)),
  });

  return {
    images: imagesQ.data?.items ?? [],
    /** Whether new documents start with the default signature and stamp on them. */
    autoPlace: imagesQ.data?.autoPlace ?? true,
    isLoading: imagesQ.isLoading,
    uploadMutation,
  };
}
