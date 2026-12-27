import { getApiBaseUrl } from '../services/apiClient';

/** Saved images are stored as API paths; older ones are complete data URLs. */
export function resolveImageUrl(url: string): string {
  return url.startsWith('/') ? `${getApiBaseUrl()}${url}` : url;
}
