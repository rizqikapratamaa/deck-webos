/** Header every state-changing request must carry (CSRF, ADR-0005). */
export const CSRF_HEADER = 'x-deck';
export const CSRF_HEADER_VALUE = '1';

/** Header Caddy injects with `header_up`; proves the request came through the proxy (ADR-0004). */
export const PROXY_SECRET_HEADER = 'x-deck-proxy-secret';
export const PROXY_IDENTITY_HEADERS = ['remote-user', 'remote-email', 'remote-groups'] as const;

/** Session cookie names. `__Host-` requires Secure, so plain-HTTP development uses the other name. */
export const SESSION_COOKIE_SECURE = '__Host-deck_sid';
export const SESSION_COOKIE_INSECURE = 'deck_sid';

/** Prefix of tmux sessions owned by Deck, and the dedicated tmux server socket (ADR-0008). */
export const TMUX_SESSION_PREFIX = 'deck-';
export const TMUX_SOCKET_NAME = 'deck';

/** Max WebSocket frame size accepted from the browser. */
export const WS_MAX_PAYLOAD = 64 * 1024;

export const TRASH_SIDECAR_SUFFIX = '.json';
export const UPLOAD_PART_MARKER = '.deck-part-';

export const LIST_MAX_ENTRIES = 10_000;
export const SEARCH_MAX_RESULTS = 500;
export const THUMB_MAX_SOURCE_BYTES = 40 * 1024 * 1024;
export const THUMB_SIZES = [128, 256, 512] as const;
