import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { FastifyInstance } from 'fastify';
import { inject } from 'vitest';
import { loadConfig } from '../../src/config.js';
import { buildApp, type Services } from '../../src/http/app.js';
import { createServices } from '../../src/services.js';
import { hashPassword } from '../../src/auth/password.js';
import { upsertUser } from '../../src/auth/users.js';

export const stack = inject('deckStack');
export const SKIP = !stack;
export const ORIGIN = 'http://deck.localhost';
export const PASSWORD = 'integration-password-123';
const SECRET = 's'.repeat(40);
const silent = { info() {}, warn() {}, error() {} };

export interface Deck {
  base: string;
  s: Services;
  app: FastifyInstance;
  cookie: string;
  req(path: string, init?: RequestInit & { json?: unknown }): Promise<Response>;
  json<T = unknown>(path: string, init?: RequestInit & { json?: unknown }): Promise<T>;
  sudo(): Promise<void>;
  close(): Promise<void>;
}

export async function startDeck(env: Record<string, string> = {}): Promise<Deck> {
  if (!stack) throw new Error('stack not running');
  const dir = mkdtempSync(join(tmpdir(), 'deck-it-'));
  const config = loadConfig({
    NODE_ENV: 'test',
    HOST: '127.0.0.1',
    PORT: '0',
    ORIGIN,
    DATA_DIR: dir,
    STATIC_DIR: join(dir, 'none'),
    COOKIE_SECURE: 'false',
    LOG_LEVEL: 'silent',
    SSH_HOST: stack.host,
    SSH_PORT: String(stack.port),
    SSH_USER: stack.user,
    SSH_KEY_FILE: stack.keyFile,
    SSH_HOST_KEY_SHA256: stack.hostKeySha256,
    FS_ROOTS: '~,/srv/shared',
    SAFE_WRITE_ROOTS: '~',
    ALLOWED_USERS: 'qika',
    TRUSTED_PROXY_CIDRS: '127.0.0.1/32,::1/128',
    ...env,
  });
  const s = createServices(
    config,
    { sshPrivateKey: readFileSync(stack.keyFile), proxySecret: SECRET },
    silent,
  );
  upsertUser(s.db, 'qika', await hashPassword(PASSWORD));
  const app = await buildApp(s);
  s.ssh.start();
  await s.ssh.waitConnected(30_000);
  await app.listen({ host: '127.0.0.1', port: 0 });
  const addr = app.server.address();
  const base = `http://127.0.0.1:${typeof addr === 'object' && addr ? addr.port : 0}`;

  const deck: Deck = {
    base,
    s,
    app,
    cookie: '',
    async req(path, init = {}) {
      const headers = new Headers(init.headers);
      headers.set('remote-user', 'qika');
      headers.set('x-deck-proxy-secret', SECRET);
      headers.set('x-deck', '1');
      headers.set('origin', ORIGIN);
      if (deck.cookie) headers.set('cookie', deck.cookie);
      let body = init.body;
      if (init.json !== undefined) {
        headers.set('content-type', 'application/json');
        body = JSON.stringify(init.json);
      }
      const res = await fetch(base + path, {
        ...init,
        headers,
        body,
        duplex: 'half',
      } as RequestInit);
      const set = res.headers.getSetCookie();
      for (const c of set) if (c.startsWith('deck_sid=')) deck.cookie = c.split(';')[0]!;
      return res;
    },
    async json(path, init) {
      const res = await deck.req(path, init);
      if (!res.ok)
        throw new Error(`${init?.method ?? 'GET'} ${path} → ${res.status} ${await res.text()}`);
      return (await res.json()) as never;
    },
    async sudo() {
      await deck.json('/api/auth/sudo', { method: 'POST', json: { password: PASSWORD } });
    },
    async close() {
      await app.close();
      await s.ssh.stop();
      s.db.close();
    },
  };
  await deck.json('/api/auth/login', {
    method: 'POST',
    json: { username: 'qika', password: PASSWORD },
  });
  return deck;
}

export const HOME = '/home/deck';
export const q = (p: string) => encodeURIComponent(p);
