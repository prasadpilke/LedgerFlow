/**
 * Every call to the server goes through here. It adds the business, renews the login once, and puts errors in
 * plain words.
 */

import type { ApiResponse, PaginatedData } from '../types/api';

const API_BASE = import.meta.env.VITE_API_BASE_URL || '/api/v1';

export class ApiClientError extends Error {
  public readonly status: number;
  public readonly code: string;
  public readonly requestId?: string;
  public readonly details?: Record<string, string[]>;
  public readonly isNetworkError: boolean;

  constructor(
    status: number,
    code: string,
    message: string,
    details?: Record<string, string[]>,
    isNetworkError = false,
    requestId?: string,
  ) {
    super(message);
    this.name = 'ApiClientError';
    this.status = status;
    this.code = code;
    this.details = details;
    this.isNetworkError = isNetworkError;
    this.requestId = requestId;
  }
}

/** A problem found in a form before anything is sent to the server. */
export class FormError extends Error {}

/** Fields that people know by another word than the program does. */
const FIELD_WORDS: Record<string, string> = {
  salesInvoice: 'Bill',
  invoice: 'Bill',
  purchase: 'Purchase bill',
  unitPrice: 'Rate',
  taxRate: 'GST rate',
  hsnSac: 'HSN/SAC',
  gstin: 'GSTIN',
  sku: 'SKU',
  phone: 'Phone number',
  items: 'List of items',
};

/** Names a field the way a person would: "items.0.supplierId" -> "Line 1, supplier". */
function fieldLabel(path: string): string {
  const parts = path.split('.');
  const line = parts.find((part) => /^\d+$/.test(part));
  const name = (parts.filter((part) => !/^\d+$/.test(part)).pop() ?? '').replace(/Id$/, '');
  const words = FIELD_WORDS[name] ?? name.replace(/[A-Z]/g, ' $&').toLowerCase();
  const label = line === undefined ? words : `line ${Number(line) + 1}, ${words}`;
  return label.charAt(0).toUpperCase() + label.slice(1);
}

/** The built-in messages of the server say what is wrong in program words. These say it plainly. */
const PLAIN_REASONS: Array<[RegExp, (label: string, n: string) => string]> = [
  [/^(?:Required|Invalid uuid|String must contain at least 1 )/, (label) => `${label} is missing`],
  [/^Array must contain at least/, () => 'Add at least one line'],
  [/^Number must be greater than 0/, (label) => `${label} must be more than 0`],
  [/^Number must be greater than (?:or equal to )?(-?[\d.]+)/, (label, n) => `${label} must be ${n} or more`],
  [/^Number must be less than (?:or equal to )?(-?[\d.]+)/, (label, n) => `${label} must be ${n} or less`],
  [/^String must contain at least (\d+)/, (label, n) => `${label} needs at least ${n} characters`],
  [/^String must contain at most (\d+)/, (label, n) => `${label} is too long. Use at most ${n} characters`],
  [/^(?:Expected number|Number)/, (label) => `${label} must be a number`],
  [/^Invalid email/, () => 'This email address is not correct'],
  [/^(?:Invalid|Expected|String|Array)/, (label) => `${label} is not correct`],
];

/** The explanation of the server or the form, or undefined for unexpected failures. */
export function apiErrorMessage(err: unknown): string | undefined {
  if (err instanceof FormError) return err.message;
  if (!(err instanceof ApiClientError)) return undefined;
  if (/^Insufficient permissions/.test(err.message)) {
    return 'Your access does not include this. The owner can switch it on under Setup, Staff';
  }
  const [path = '', messages = []] = Object.entries(err.details ?? {})[0] ?? [];
  const reason = messages[0];
  if (err.message !== 'Validation failed' || !reason) return err.message;
  for (const [pattern, say] of PLAIN_REASONS) {
    const match = pattern.exec(reason);
    if (match) return say(fieldLabel(path), match[1]);
  }
  // Our own messages already say what to do.
  return reason;
}

let activeOrganizationId: string | null = null;

export function setApiOrganizationId(orgId: string | null): void {
  activeOrganizationId = orgId;
}

export function getApiBaseUrl(): string {
  return API_BASE;
}

let renewal: Promise<boolean> | null = null;

/** A login lasts a day and is renewed quietly for 30 days. Requests that wait share one renewal. */
function renewLogin(): Promise<boolean> {
  renewal ??= fetch(`${API_BASE}/auth/refresh`, { method: 'POST', credentials: 'include' })
    .then(
      (r) => r.ok,
      () => false,
    )
    .finally(() => {
      renewal = null;
    });
  return renewal;
}

/** Sent to the window when the login has ended and could not be renewed. */
export const LOGIN_ENDED = 'ledgerflow:login-ended';

async function request<T>(path: string, options: RequestInit = {}, isSecondTry = false): Promise<T> {
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    throw new ApiClientError(0, 'OFFLINE', 'You are offline', undefined, true);
  }

  const headers = new Headers(options.headers);
  if (!(options.body instanceof FormData) && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  if (activeOrganizationId && !headers.has('X-Organization-Id')) {
    headers.set('X-Organization-Id', activeOrganizationId);
  }
  if (activeOrganizationId && !headers.has('X-Business-Id')) {
    headers.set('X-Business-Id', activeOrganizationId);
  }

  let res: Response;
  try {
    res = await fetch(`${API_BASE}${path}`, {
      ...options,
      headers,
      credentials: 'include',
    });
  } catch {
    throw new ApiClientError(
      0,
      'NETWORK_ERROR',
      'LedgerFlow did not answer. Check your internet connection.',
      undefined,
      true,
    );
  }

  if (res.status === 401 && (path === '/auth/me' || !path.startsWith('/auth/'))) {
    if (!isSecondTry && (await renewLogin())) return request<T>(path, options, true);
    window.dispatchEvent(new Event(LOGIN_ENDED));
  }

  const contentType = res.headers.get('content-type') || '';
  if (!contentType.includes('application/json')) {
    if (!res.ok) {
      throw new ApiClientError(res.status, 'HTTP_ERROR', `Request failed (${res.status})`);
    }
    return (await res.text()) as unknown as T;
  }

  const json = (await res.json()) as ApiResponse<T> & {
    error?: { requestId?: string };
  };
  if (!res.ok || !json.success) {
    throw new ApiClientError(
      res.status,
      json.error?.code || 'API_ERROR',
      json.error?.message || `Request failed (${res.status})`,
      json.error?.details,
      false,
      json.error?.requestId,
    );
  }

  return json.data;
}

/** Every row of a list, for pickers. The server sends at most 100 at a time. */
async function getAll<T>(path: string): Promise<PaginatedData<T>> {
  const page = (n: number) =>
    request<PaginatedData<T>>(`${path}${path.includes('?') ? '&' : '?'}limit=100&page=${n}`, { method: 'GET' });
  const first = await page(1);
  const rest = await Promise.all(
    Array.from({ length: Math.max(first.pagination.totalPages - 1, 0) }, (_, i) => page(i + 2)),
  );
  return { ...first, items: [first, ...rest].flatMap((p) => p.items) };
}

export const apiClient = {
  get: <T>(path: string, options?: RequestInit) => request<T>(path, { ...options, method: 'GET' }),
  getAll,
  post: <T>(path: string, body?: unknown, options?: RequestInit) =>
    request<T>(path, {
      ...options,
      method: 'POST',
      body: body instanceof FormData ? body : body !== undefined ? JSON.stringify(body) : undefined,
    }),
  put: <T>(path: string, body?: unknown, options?: RequestInit) =>
    request<T>(path, {
      ...options,
      method: 'PUT',
      body: body instanceof FormData ? body : body !== undefined ? JSON.stringify(body) : undefined,
    }),
  patch: <T>(path: string, body?: unknown, options?: RequestInit) =>
    request<T>(path, {
      ...options,
      method: 'PATCH',
      body: body instanceof FormData ? body : body !== undefined ? JSON.stringify(body) : undefined,
    }),
  delete: <T>(path: string, options?: RequestInit) =>
    request<T>(path, { ...options, method: 'DELETE' }),
};
