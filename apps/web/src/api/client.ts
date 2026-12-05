import { CSRF_HEADER, CSRF_HEADER_VALUE, type ApiErrorBody } from '@deck/shared';

/**
 * Thin typed client over fetch (ADR-0012). Always sends X-Deck: 1. 401 locks the UI
 * (Deck's own lock screen, never Authelia's), `sudo_required` opens the sudo prompt and
 * retries once, and every other error becomes an ApiError with a friendly message.
 */

export class ApiError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
    public readonly body: Partial<ApiErrorBody> = {},
  ) {
    super(message);
  }
}

type Hooks = {
  onLocked: (message: string) => void;
  requestSudo: () => Promise<boolean>;
};
let hooks: Hooks = { onLocked: () => undefined, requestSudo: async () => false };

/** Wired by the auth store at startup (avoids an import cycle). */
export function setApiHooks(h: Hooks): void {
  hooks = h;
}

export interface ApiOptions {
  method?: 'GET' | 'POST' | 'PUT' | 'DELETE';
  json?: unknown;
  body?: BodyInit;
  headers?: Record<string, string>;
  signal?: AbortSignal;
  /** Do not prompt for sudo on `sudo_required` (the caller handles it). */
  noSudoRetry?: boolean;
  /** Do not lock the UI on 401 (login/sudo calls). */
  noLock?: boolean;
}

export function friendlyMessage(status: number, body: Partial<ApiErrorBody>): string {
  if (body.message) return body.message;
  switch (status) {
    case 401:
      return 'Deck is locked. Sign in to continue.';
    case 403:
      return 'You are not allowed to do that.';
    case 404:
      return 'Not found.';
    case 409:
      return 'That name is already taken.';
    case 412:
      return 'The file changed on the server.';
    case 413:
      return 'That is too large.';
    case 429:
      return 'Too many requests. Wait a moment and try again.';
    case 503:
      return 'The server connection is not available right now.';
    default:
      return `Request failed (${status}).`;
  }
}

export async function apiFetch(path: string, o: ApiOptions = {}): Promise<Response> {
  const headers: Record<string, string> = { [CSRF_HEADER]: CSRF_HEADER_VALUE, ...o.headers };
  let body = o.body;
  if (o.json !== undefined) {
    headers['content-type'] = 'application/json';
    body = JSON.stringify(o.json);
  }
  let res: Response;
  try {
    res = await fetch(path, {
      method: o.method ?? 'GET',
      headers,
      body,
      signal: o.signal,
      credentials: 'same-origin',
      cache: 'no-store',
    });
  } catch (err) {
    if ((err as Error).name === 'AbortError') throw err;
    throw new ApiError(0, 'network', 'Cannot reach Deck. Check your connection.');
  }
  if (res.ok || res.status === 304 || res.status === 206) return res;

  let data: Partial<ApiErrorBody> = {};
  try {
    data = (await res.clone().json()) as Partial<ApiErrorBody>;
  } catch {
    /* not JSON */
  }
  if (res.status === 401 && !o.noLock) hooks.onLocked(data.message ?? 'Deck is locked.');
  if (res.status === 403 && data.sudoRequired && !o.noSudoRetry) {
    if (await hooks.requestSudo()) return apiFetch(path, { ...o, noSudoRetry: true });
    throw new ApiError(403, 'sudo_cancelled', 'Sudo mode is needed for this action.', data);
  }
  let message = friendlyMessage(res.status, data);
  if (res.status === 429 && data.retryAfter)
    message = `Too many attempts. Try again in ${data.retryAfter} s.`;
  throw new ApiError(res.status, data.error ?? 'error', message, data);
}

export async function api<T>(path: string, o: ApiOptions = {}): Promise<T> {
  const res = await apiFetch(path, o);
  if (res.status === 204) return undefined as T;
  return (await res.json()) as T;
}

export const enc = encodeURIComponent;

/** URL for a file's raw bytes (images, media, downloads). */
export function rawUrl(path: string, download = false): string {
  return `/api/fs/raw?path=${enc(path)}${download ? '&download=1' : ''}`;
}

export function wsUrl(path: string): string {
  const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${proto}//${location.host}${path}`;
}

/** Triggers a browser download without leaving the page. */
export function download(url: string): void {
  const a = document.createElement('a');
  a.href = url;
  a.rel = 'noopener';
  a.download = '';
  document.body.appendChild(a);
  a.click();
  a.remove();
}
