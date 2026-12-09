import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import { EMBED_APPS, type EmbedApp, type Embeds } from '@deck/shared';

/**
 * Configuration (ADR-0016). Validated with zod at startup; any error is fatal.
 * Secrets are read from files (Compose `secrets:`), never from env values, and are
 * kept out of `publicView()` so `config:check` and logs cannot print them.
 */

const bool = z
  .enum(['true', 'false', '1', '0', 'yes', 'no'])
  .transform((v) => v === 'true' || v === '1' || v === 'yes');

const list = (def = '') =>
  z
    .string()
    .default(def)
    .transform((s) =>
      s
        .split(',')
        .map((x) => x.trim())
        .filter(Boolean),
    );

const int = (def: number, min = 0, max = Number.MAX_SAFE_INTEGER) =>
  z.coerce.number().int().min(min).max(max).default(def);
const num = (def: number, min = 0) => z.coerce.number().min(min).default(def);

const GiB = 1024 ** 3;

/** Environment variable that holds each framed app's origin. */
export const EMBED_ENV = {
  hermes: 'HERMES_URL',
  vscode: 'VSCODE_URL',
  opencode: 'OPENCODE_URL',
} as const satisfies Record<EmbedApp, string>;
const MiB = 1024 ** 2;

const EnvSchema = z.object({
  NODE_ENV: z.enum(['production', 'development', 'test']).default('production'),
  HOST: z.string().default('0.0.0.0'),
  PORT: int(3000, 0, 65535),
  ORIGIN: z.string().url().default('https://deck.itsqika.com'),
  DATA_DIR: z.string().default('/data'),
  STATIC_DIR: z.string().optional(),
  COOKIE_SECURE: bool.default(true),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),

  SSH_HOST: z.string().min(1).default('host.docker.internal'),
  SSH_PORT: int(22, 1, 65535),
  SSH_USER: z
    .string()
    .min(1)
    .regex(/^[a-z_][a-z0-9_.-]*\$?$/i, 'invalid user name'),
  SSH_KEY_FILE: z.string().default('/run/secrets/deck_ssh_key'),
  SSH_HOST_KEY_SHA256: z
    .string()
    .min(1, 'SSH_HOST_KEY_SHA256 is required (host key pinning, no trust-on-first-use)')
    .transform((s) =>
      s
        .trim()
        .replace(/^SHA256:/, '')
        .replace(/=+$/, ''),
    )
    .refine((s) => /^[A-Za-z0-9+/]{43}$/.test(s), 'must be an OpenSSH SHA256 fingerprint'),

  FS_ROOTS: list('~'),
  SAFE_WRITE_ROOTS: list(),
  TRASH_DIR: z.string().default('~/.deck-trash'),
  MAX_UPLOAD_BYTES: int(20 * GiB, 1),
  MAX_EDIT_BYTES: int(2 * MiB, 1, 64 * MiB),
  ZIP_MAX_ENTRIES: int(10_000, 1),
  ZIP_MAX_BYTES: int(4 * GiB, 1),

  SESSION_IDLE_MINUTES: num(15, 1),
  SESSION_ABSOLUTE_HOURS: num(12, 0.01),
  SUDO_MODE_MINUTES: num(10, 0.1),
  TERMINAL_MAX_SESSIONS: int(6, 1, 100),
  TERMINAL_ORPHAN_HOURS: num(24, 0),

  TRUSTED_PROXY_CIDRS: list(),
  PROXY_SHARED_SECRET_FILE: z.string().default('/run/secrets/deck_proxy_secret'),
  ALLOWED_USERS: list(),

  AUDIT_RETENTION_DAYS: int(180, 1),
  THUMB_CACHE_MB: int(500, 1),

  /** Origins of apps Deck frames in a window (ADR-0023); empty = that app is off. */
  HERMES_URL: z.string().trim().default(''),
  VSCODE_URL: z.string().trim().default(''),
  OPENCODE_URL: z.string().trim().default(''),

  DEV_AUTH: z.string().optional(),
});

export interface Config {
  env: 'production' | 'development' | 'test';
  host: string;
  port: number;
  origin: string;
  /** Host part of ORIGIN, used for the explicit wss:// CSP entry. */
  originHost: string;
  dataDir: string;
  staticDir: string;
  cookieSecure: boolean;
  logLevel: string;
  ssh: {
    host: string;
    port: number;
    user: string;
    keyFile: string;
    hostKeySha256: string;
  };
  /** Raw root specs; `~` is expanded against the SSH user's home after connecting. */
  fsRoots: string[];
  safeWriteRoots: string[];
  trashDir: string;
  maxUploadBytes: number;
  maxEditBytes: number;
  zipMaxEntries: number;
  zipMaxBytes: number;
  sessionIdleMs: number;
  sessionAbsoluteMs: number;
  sudoModeMs: number;
  terminalMaxSessions: number;
  terminalOrphanMs: number;
  trustedProxyCidrs: string[];
  proxySecretFile: string;
  allowedUsers: string[];
  auditRetentionDays: number;
  thumbCacheBytes: number;
  /** Origins of the framed apps that are on (ADR-0023). */
  embeds: Embeds;
  /** Username asserted in place of the proxy (development only). */
  devAuth: string | null;
}

export interface Secrets {
  sshPrivateKey: Buffer;
  /** Null only in development with DEV_AUTH, where no proxy exists. */
  proxySecret: string | null;
}

export class ConfigError extends Error {
  constructor(public readonly issues: string[]) {
    super(`Invalid configuration:\n  - ${issues.join('\n  - ')}`);
  }
}

const defaultStaticDir = () => fileURLToPath(new URL('../../web/dist', import.meta.url));

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const parsed = EnvSchema.safeParse(env);
  if (!parsed.success) {
    throw new ConfigError(parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`));
  }
  const e = parsed.data;
  const issues: string[] = [];

  // DEV_AUTH replaces the proxy layer; it must never be able to reach production.
  if (e.DEV_AUTH !== undefined && e.DEV_AUTH !== '' && e.NODE_ENV !== 'development') {
    issues.push('DEV_AUTH is set but NODE_ENV is not "development": refusing to start');
  }
  const devAuth = e.NODE_ENV === 'development' && e.DEV_AUTH ? e.DEV_AUTH : null;

  const origin = new URL(e.ORIGIN);
  if (origin.pathname !== '/' || origin.search || origin.hash) {
    issues.push('ORIGIN must be a bare origin such as https://deck.example.com');
  }
  if (e.NODE_ENV === 'production') {
    if (origin.protocol !== 'https:') issues.push('ORIGIN must use https in production');
    if (!e.COOKIE_SECURE) issues.push('COOKIE_SECURE=false is not allowed in production');
    if (e.TRUSTED_PROXY_CIDRS.length === 0)
      issues.push('TRUSTED_PROXY_CIDRS is required in production');
    if (e.ALLOWED_USERS.length === 0) issues.push('ALLOWED_USERS is required in production');
  }
  if (!devAuth && e.ALLOWED_USERS.length === 0) {
    issues.push('ALLOWED_USERS is required unless DEV_AUTH is used in development');
  }
  for (const cidr of e.TRUSTED_PROXY_CIDRS) {
    if (!/^[0-9a-f:.]+\/\d{1,3}$/i.test(cidr))
      issues.push(`TRUSTED_PROXY_CIDRS: invalid CIDR "${cidr}"`);
  }
  const rootSpec = (r: string) => r === '~' || r.startsWith('~/') || r.startsWith('/');
  for (const r of [...e.FS_ROOTS, ...e.SAFE_WRITE_ROOTS, e.TRASH_DIR]) {
    if (!rootSpec(r)) issues.push(`path "${r}" must be absolute or start with ~/`);
  }
  const embeds: Embeds = {};
  for (const app of EMBED_APPS) {
    const name = EMBED_ENV[app];
    const raw = e[name];
    if (!raw) continue;
    try {
      const u = new URL(raw);
      if (u.pathname !== '/' || u.search || u.hash || u.username || u.password)
        issues.push(`${name} must be a bare origin such as https://app.example.com`);
      else if (u.protocol !== 'https:' && (e.NODE_ENV === 'production' || u.protocol !== 'http:'))
        issues.push(`${name} must use https`);
      else if (u.origin === origin.origin) issues.push(`${name} must not be Deck's own origin`);
      else embeds[app] = u.origin;
    } catch {
      issues.push(`${name} is not a URL`);
    }
  }
  if (issues.length) throw new ConfigError(issues);

  return {
    env: e.NODE_ENV,
    host: e.HOST,
    port: e.PORT,
    origin: origin.origin,
    originHost: origin.host,
    dataDir: e.DATA_DIR,
    staticDir: e.STATIC_DIR ?? defaultStaticDir(),
    cookieSecure: e.COOKIE_SECURE,
    logLevel: e.LOG_LEVEL,
    ssh: {
      host: e.SSH_HOST,
      port: e.SSH_PORT,
      user: e.SSH_USER,
      keyFile: e.SSH_KEY_FILE,
      hostKeySha256: e.SSH_HOST_KEY_SHA256,
    },
    fsRoots: e.FS_ROOTS,
    safeWriteRoots: e.SAFE_WRITE_ROOTS.length ? e.SAFE_WRITE_ROOTS : e.FS_ROOTS,
    trashDir: e.TRASH_DIR,
    maxUploadBytes: e.MAX_UPLOAD_BYTES,
    maxEditBytes: e.MAX_EDIT_BYTES,
    zipMaxEntries: e.ZIP_MAX_ENTRIES,
    zipMaxBytes: e.ZIP_MAX_BYTES,
    sessionIdleMs: e.SESSION_IDLE_MINUTES * 60_000,
    sessionAbsoluteMs: e.SESSION_ABSOLUTE_HOURS * 3_600_000,
    sudoModeMs: e.SUDO_MODE_MINUTES * 60_000,
    terminalMaxSessions: e.TERMINAL_MAX_SESSIONS,
    terminalOrphanMs: e.TERMINAL_ORPHAN_HOURS * 3_600_000,
    trustedProxyCidrs: e.TRUSTED_PROXY_CIDRS,
    proxySecretFile: e.PROXY_SHARED_SECRET_FILE,
    allowedUsers: e.ALLOWED_USERS,
    auditRetentionDays: e.AUDIT_RETENTION_DAYS,
    thumbCacheBytes: e.THUMB_CACHE_MB * MiB,
    embeds,
    devAuth,
  };
}

export function loadSecrets(cfg: Config, read: (p: string) => Buffer = readFileSync): Secrets {
  const issues: string[] = [];
  let sshPrivateKey: Buffer = Buffer.alloc(0);
  try {
    sshPrivateKey = read(cfg.ssh.keyFile);
  } catch {
    issues.push(`cannot read SSH_KEY_FILE (${cfg.ssh.keyFile})`);
  }
  let proxySecret: string | null = null;
  try {
    proxySecret = read(cfg.proxySecretFile).toString('utf8').trim();
    if (proxySecret.length < 32) issues.push('proxy shared secret must be at least 32 characters');
  } catch {
    if (!cfg.devAuth) issues.push(`cannot read PROXY_SHARED_SECRET_FILE (${cfg.proxySecretFile})`);
  }
  if (issues.length) throw new ConfigError(issues);
  return { sshPrivateKey, proxySecret };
}

/** Non-secret view for `config:check` and the startup log line. */
export function publicView(cfg: Config): Record<string, unknown> {
  return {
    NODE_ENV: cfg.env,
    HOST: cfg.host,
    PORT: cfg.port,
    ORIGIN: cfg.origin,
    DATA_DIR: cfg.dataDir,
    STATIC_DIR: cfg.staticDir,
    COOKIE_SECURE: cfg.cookieSecure,
    SSH_HOST: cfg.ssh.host,
    SSH_PORT: cfg.ssh.port,
    SSH_USER: cfg.ssh.user,
    SSH_KEY_FILE: cfg.ssh.keyFile,
    SSH_HOST_KEY_SHA256: `SHA256:${cfg.ssh.hostKeySha256}`,
    FS_ROOTS: cfg.fsRoots,
    SAFE_WRITE_ROOTS: cfg.safeWriteRoots,
    TRASH_DIR: cfg.trashDir,
    MAX_UPLOAD_BYTES: cfg.maxUploadBytes,
    MAX_EDIT_BYTES: cfg.maxEditBytes,
    ZIP_MAX_ENTRIES: cfg.zipMaxEntries,
    ZIP_MAX_BYTES: cfg.zipMaxBytes,
    SESSION_IDLE_MINUTES: cfg.sessionIdleMs / 60_000,
    SESSION_ABSOLUTE_HOURS: cfg.sessionAbsoluteMs / 3_600_000,
    SUDO_MODE_MINUTES: cfg.sudoModeMs / 60_000,
    TERMINAL_MAX_SESSIONS: cfg.terminalMaxSessions,
    TERMINAL_ORPHAN_HOURS: cfg.terminalOrphanMs / 3_600_000,
    TRUSTED_PROXY_CIDRS: cfg.trustedProxyCidrs,
    PROXY_SHARED_SECRET_FILE: cfg.proxySecretFile,
    ALLOWED_USERS: cfg.allowedUsers,
    AUDIT_RETENTION_DAYS: cfg.auditRetentionDays,
    THUMB_CACHE_MB: cfg.thumbCacheBytes / MiB,
    ...Object.fromEntries(EMBED_APPS.map((a) => [EMBED_ENV[a], cfg.embeds[a] ?? '(unset)'])),
    DEV_AUTH: cfg.devAuth ? '(set: development only)' : '(unset)',
  };
}
