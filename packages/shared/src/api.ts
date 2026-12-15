import { z } from 'zod';

// No runtime code generation: zod's JIT probes `Function('')`, which the browser CSP
// (script-src 'self', no 'unsafe-eval') reports as a violation (ADR-0013).
z.config({ jitless: true });

/* ----------------------------------------------------------------------------
 * Request schemas (validated on the server with zod, typed on the client).
 * Paths are absolute POSIX strings; the server resolves and authorizes them.
 * ------------------------------------------------------------------------- */

const MAX_PATH = 4096;
export const zPath = z
  .string()
  .min(1)
  .max(MAX_PATH)
  .refine((s) => s.startsWith('/'), 'path must be absolute')
  .refine((s) => !s.includes('\0'), 'path must not contain NUL');

export const zName = z
  .string()
  .min(1)
  .max(255)
  .refine((s) => s !== '.' && s !== '..' && !s.includes('/') && !s.includes('\0'), 'invalid name');

export const zConflict = z.enum(['fail', 'overwrite', 'rename']);
export type ConflictPolicy = z.infer<typeof zConflict>;

export const zPathQuery = z.object({ path: zPath });
export const zMkdirBody = z.object({ path: zPath });
export const zTouchBody = z.object({ path: zPath });
export const zMoveBody = z.object({
  from: zPath,
  to: zPath,
  onConflict: zConflict.default('fail'),
});
export type MoveBody = z.input<typeof zMoveBody>;
export const zDeleteBody = z.object({ path: zPath });
export const zChmodBody = z.object({ path: zPath, mode: z.number().int().min(0).max(0o7777) });

export const zUploadQuery = z.object({
  path: zPath,
  name: zName,
  overwrite: z.enum(['0', '1']).default('0'),
});

export const zTextPutBody = z.object({ content: z.string() });

export const zThumbQuery = z.object({
  path: zPath,
  size: z.coerce
    .number()
    .int()
    .pipe(z.union([z.literal(128), z.literal(256), z.literal(512)]))
    .default(256),
});

export const zSearchQuery = z.object({ path: zPath, q: z.string().min(1).max(200) });

export const zTrashRestoreBody = z.object({
  id: z.string().uuid(),
  onConflict: zConflict.default('fail'),
});
export const zTrashDeleteBody = z.object({ id: z.string().uuid() });

export const zLoginBody = z.object({
  username: z.string().min(1).max(64),
  password: z.string().min(1).max(1024),
});
export const zSudoBody = z.object({ password: z.string().min(1).max(1024) });

export const zTermCreateBody = z.object({
  cols: z.number().int().min(10).max(500).default(80),
  rows: z.number().int().min(5).max(200).default(24),
});
export const zTermId = z.string().regex(/^[a-f0-9]{12}$/);

export const zAuditQuery = z.object({
  action: z.string().max(64).optional(),
  result: z.enum(['ok', 'fail', 'deny']).optional(),
  q: z.string().max(200).optional(),
  from: z.string().max(40).optional(),
  to: z.string().max(40).optional(),
  page: z.coerce.number().int().min(1).max(100_000).default(1),
  pageSize: z.coerce.number().int().min(1).max(500).default(50),
});
export type AuditQuery = z.input<typeof zAuditQuery>;

export const zSettingsBody = z.object({
  theme: z.enum(['dark', 'light', 'system']).optional(),
  wallpaper: z.enum(['grid', 'dusk', 'plain']).optional(),
  fontSize: z.number().int().min(10).max(24).optional(),
});
export type ServerSettings = Required<z.infer<typeof zSettingsBody>>;

/* ----------------------------------------------------------------------------
 * Response types.
 * ------------------------------------------------------------------------- */

export type EntryType = 'file' | 'dir' | 'symlink' | 'other';

export interface FsEntry {
  name: string;
  path: string;
  type: EntryType;
  size: number;
  /** Modification time, ms since epoch. */
  mtime: number;
  /** Permission bits only (mode & 0o7777). */
  mode: number;
  uid: number;
  gid: number;
  user: string | null;
  group: string | null;
  /** Symlink target as stored in the link (not resolved), null otherwise. */
  target: string | null;
  /** Type of what a symlink points at, when it resolves inside the allowed roots. */
  targetType: EntryType | null;
  mime: string | null;
}

export interface ListResponse {
  path: string;
  entries: FsEntry[];
  truncated: boolean;
  writable: boolean;
}

export interface TextResponse {
  content: string;
  etag: string;
  size: number;
  mtime: number;
}

export interface SearchResponse {
  results: string[];
  truncated: boolean;
}

export interface TrashItem {
  id: string;
  name: string;
  originalPath: string;
  deletedAt: string;
  size: number;
  type: EntryType;
}

export interface MoveResult {
  path: string;
}

export interface Capabilities {
  tmux: boolean;
}

export type SshState =
  'connecting' | 'connected' | 'reconnecting' | 'disconnected' | 'hostkey-mismatch';

export interface AuthState {
  /** `login`: Deck password needed (lock screen). `ok`: unlocked. */
  stage: 'login' | 'ok';
  /** The identity asserted by the proxy (Authelia). */
  proxyUser: string;
  /** Suggested Deck username for the login form. */
  username: string | null;
  now: number;
  expiresAt: number | null;
  idleExpiresAt: number | null;
  sudoUntil: number | null;
  idleMinutes: number;
  ssh: SshState;
  capabilities: Capabilities;
  roots: string[];
  home: string;
  trashDir: string;
  maxUploadBytes: number;
  maxEditBytes: number;
  settings: ServerSettings;
  /** Origins of the framed apps that are configured (ADR-0023); empty while locked. */
  embeds: Embeds;
}

/** Apps on other origins that Deck shows in a window (ADR-0023). */
export const EMBED_APPS = ['hermes', 'vscode'] as const;
export type EmbedApp = (typeof EMBED_APPS)[number];
export type Embeds = Partial<Record<EmbedApp, string>>;

export interface TermInfo {
  id: string;
  createdAt: number;
  attached: number;
  lastActivity: number;
  persistent: boolean;
}

export interface TermCreated {
  id: string;
  ticket: string;
  persistent: boolean;
}

export interface TermTicket {
  ticket: string;
}

export interface AuditRow {
  id: number;
  ts: string;
  user: string | null;
  ip: string | null;
  ua: string | null;
  action: string;
  target: string | null;
  detail: Record<string, unknown> | null;
  result: 'ok' | 'fail' | 'deny';
  /** This row's link in the hash chain (ADR-0010). */
  hash: string;
}

export interface AuditPage {
  rows: AuditRow[];
  total: number;
  page: number;
  pageSize: number;
}

export interface AuditVerifyResult {
  ok: boolean;
  checked: number;
  firstBadId: number | null;
  reason: string | null;
  /** Verification starts after this id (last retention checkpoint), or null from the first row. */
  prunedThrough: number | null;
}

export interface ApiErrorBody {
  error: string;
  message: string;
  etag?: string;
  retryAfter?: number;
  sudoRequired?: boolean;
}

/** Read-only Docker view (ADR-0100): one row of `docker ps -a`. */
export interface DockerContainer {
  id: string;
  name: string;
  image: string;
  /** created, running, paused, restarting, removing, exited, dead */
  state: string;
  /** Human text such as "Up 2 hours (healthy)". */
  status: string;
  ports: string;
  created: string;
  /** Compose project label, or "" for a container outside Compose. */
  project: string;
}

/** One row of `docker stats --no-stream` (running containers only). */
export interface DockerStat {
  id: string;
  cpu: string;
  mem: string;
  memPerc: string;
}

export interface DockerLogs {
  /** Last lines of stdout and stderr, merged, with timestamps. Never stored by Deck. */
  text: string;
  truncated: boolean;
}

export const DOCKER_LOG_TAILS = [100, 500, 2000] as const;

/** Cleanup app (ADR-0024): disk use of `/` and the rows of `docker system df`. */
export interface CleanupState {
  /** Bytes. */
  disk: { size: number; used: number; avail: number };
  /** Sizes as Docker prints them, such as "8.426GB (81%)". */
  docker: { type: string; size: string; reclaimable: string }[];
}

/** What the Cleanup app can prune: unused images, and the build cache. */
export const CLEANUP_TARGETS = ['images', 'build-cache'] as const;

export interface CleanupResult {
  /** As Docker prints it, such as "11.86GB". */
  reclaimed: string;
}

/**
 * Second Screen (ADR-0025): what a browser sends on WS /api/screen. Deck only relays
 * WebRTC offers, answers and ICE candidates; the video itself goes peer to peer.
 */
export const zScreenSignal = z.union([
  z
    .object({
      description: z.object({ type: z.enum(['offer', 'answer']), sdp: z.string().max(32_000) }),
    })
    .strict(),
  z
    .object({
      candidate: z.object({
        candidate: z.string().max(1024).optional(),
        sdpMid: z.string().max(64).nullable().optional(),
        sdpMLineIndex: z.number().int().min(0).max(64).nullable().optional(),
        usernameFragment: z.string().max(256).nullable().optional(),
      }),
    })
    .strict(),
]);
export type ScreenSignal = z.infer<typeof zScreenSignal>;

/** `to` names the viewer; a viewer's own signals always go to the sharer. */
export const zScreenClientMessage = z.object({
  t: z.literal('signal'),
  to: z.string().uuid().optional(),
  data: zScreenSignal,
});
export type ScreenClientMessage = z.infer<typeof zScreenClientMessage>;
