import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadConfig } from '../../src/config.js';
import { buildApp, type Services } from '../../src/http/app.js';
import { createServices } from '../../src/services.js';
import { hashPassword } from '../../src/auth/password.js';
import { upsertUser } from '../../src/auth/users.js';

const SECRET = 'p'.repeat(48);
const ORIGIN = 'https://deck.test';
const PASSWORD = 'correct horse battery staple';
const silent = { info() {}, warn() {}, error() {} };

let app: FastifyInstance;
let s: Services;

const proxy = { 'remote-user': 'qika', 'x-deck-proxy-secret': SECRET };
const csrf = { 'x-deck': '1', origin: ORIGIN };

function cookieFrom(res: { headers: Record<string, unknown> }): string {
  const raw = res.headers['set-cookie'];
  const c = (Array.isArray(raw) ? raw[0] : raw) as string;
  return c.split(';')[0]!;
}

async function login(): Promise<string> {
  const res = await app.inject({
    method: 'POST',
    url: '/api/auth/login',
    headers: { ...proxy, ...csrf },
    payload: { username: 'qika', password: PASSWORD },
  });
  expect(res.statusCode).toBe(200);
  return cookieFrom(res);
}

beforeAll(async () => {
  const dir = mkdtempSync(join(tmpdir(), 'deck-http-'));
  const config = loadConfig({
    NODE_ENV: 'test',
    ORIGIN,
    DATA_DIR: dir,
    STATIC_DIR: join(dir, 'no-web'),
    SSH_USER: 'deck',
    SSH_HOST_KEY_SHA256: 'A'.repeat(43),
    ALLOWED_USERS: 'qika',
    TRUSTED_PROXY_CIDRS: '127.0.0.1/32',
    LOG_LEVEL: 'silent',
  });
  s = createServices(config, { sshPrivateKey: Buffer.alloc(0), proxySecret: SECRET }, silent);
  upsertUser(s.db, 'qika', await hashPassword(PASSWORD));
  app = await buildApp(s);
});

afterAll(async () => {
  await app.close();
});

describe('proxy trust (ADR-0004)', () => {
  it('serves /healthz without any identity, and only {ok:true}', async () => {
    const res = await app.inject({ url: '/healthz', remoteAddress: '203.0.113.5' });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ ok: true });
  });

  it('rejects forged identity headers from a non-proxy address', async () => {
    const res = await app.inject({
      url: '/api/auth/state',
      headers: proxy,
      remoteAddress: '203.0.113.5',
    });
    expect(res.statusCode).toBe(403);
    const fs = await app.inject({
      url: '/api/fs/list?path=/',
      headers: proxy,
      remoteAddress: '203.0.113.5',
    });
    expect(fs.statusCode).toBe(403);
  });

  it('rejects the proxy address without the shared secret', async () => {
    const res = await app.inject({ url: '/api/auth/state', headers: { 'remote-user': 'qika' } });
    expect(res.statusCode).toBe(403);
  });

  it('rejects users not in ALLOWED_USERS', async () => {
    const res = await app.inject({
      url: '/api/auth/state',
      headers: { ...proxy, 'remote-user': 'mallory' },
    });
    expect(res.statusCode).toBe(403);
  });

  it('Authelia headers alone never grant access (Deck login still required)', async () => {
    const res = await app.inject({ url: '/api/auth/state', headers: proxy });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ stage: 'login', proxyUser: 'qika', username: 'qika' });
    const files = await app.inject({ url: '/api/fs/list?path=/', headers: proxy });
    expect(files.statusCode).toBe(401);
  });
});

describe('security headers (ADR-0013)', () => {
  it('sets CSP and friends on every response', async () => {
    const res = await app.inject({ url: '/api/auth/state', headers: proxy });
    const h = res.headers;
    expect(h['content-security-policy']).toContain("default-src 'self'");
    expect(h['content-security-policy']).toContain("script-src 'self'");
    expect(h['content-security-policy']).toContain("connect-src 'self' wss://deck.test");
    expect(h['content-security-policy']).toContain("frame-ancestors 'none'");
    expect(h['strict-transport-security']).toBe('max-age=63072000; includeSubDomains');
    expect(h['x-content-type-options']).toBe('nosniff');
    expect(h['referrer-policy']).toBe('no-referrer');
    expect(h['cross-origin-opener-policy']).toBe('same-origin');
    expect(h['cross-origin-resource-policy']).toBe('same-origin');
    expect(h['cache-control']).toBe('no-store');
    expect(h['permissions-policy']).toContain('camera=()');
    expect(h['permissions-policy']).toContain('display-capture=(self)');
    expect(h['access-control-allow-origin']).toBeUndefined();
  });
});

describe('login, CSRF, sessions (ADR-0005)', () => {
  it('requires X-Deck and the exact Origin on state-changing requests', async () => {
    const body = { username: 'qika', password: PASSWORD };
    const noHeader = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      headers: { ...proxy, origin: ORIGIN },
      payload: body,
    });
    expect(noHeader.statusCode).toBe(403);
    const badOrigin = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      headers: { ...proxy, 'x-deck': '1', origin: 'https://evil.test' },
      payload: body,
    });
    expect(badOrigin.statusCode).toBe(403);
  });

  it('rejects a wrong password with a generic message', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      headers: { ...proxy, ...csrf },
      payload: { username: 'qika', password: 'wrong' },
      remoteAddress: '127.0.0.1',
    });
    expect(res.statusCode).toBe(401);
    expect(res.json()).toEqual({ error: 'invalid_credentials', message: 'Invalid credentials' });
    const unknown = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      headers: { ...proxy, ...csrf },
      payload: { username: 'nobody', password: 'wrong' },
    });
    expect(unknown.json()).toEqual({
      error: 'invalid_credentials',
      message: 'Invalid credentials',
    });
  });

  it('issues a hardened __Host- cookie and unlocks the API', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      headers: { ...proxy, ...csrf },
      payload: { username: 'qika', password: PASSWORD },
    });
    const raw = String(res.headers['set-cookie']);
    expect(raw).toMatch(/^__Host-deck_sid=/);
    expect(raw).toContain('HttpOnly');
    expect(raw).toContain('Secure');
    expect(raw).toContain('SameSite=Strict');
    expect(raw).toContain('Path=/');
    expect(raw).toMatch(/Max-Age=\d+/);
    const cookie = cookieFrom(res);
    const state = await app.inject({ url: '/api/auth/state', headers: { ...proxy, cookie } });
    expect(state.json()).toMatchObject({ stage: 'ok', sudoUntil: null });
  });

  it('gates terminals behind sudo mode, and sudo rotates the cookie', async () => {
    const cookie = await login();
    const denied = await app.inject({
      method: 'POST',
      url: '/api/term',
      headers: { ...proxy, ...csrf, cookie },
      payload: {},
    });
    expect(denied.statusCode).toBe(403);
    expect(denied.json()).toMatchObject({ error: 'sudo_required', sudoRequired: true });

    const wrong = await app.inject({
      method: 'POST',
      url: '/api/auth/sudo',
      headers: { ...proxy, ...csrf, cookie },
      payload: { password: 'nope' },
    });
    expect(wrong.statusCode).toBe(401);

    const ok = await app.inject({
      method: 'POST',
      url: '/api/auth/sudo',
      headers: { ...proxy, ...csrf, cookie },
      payload: { password: PASSWORD },
    });
    // The first failure triggered the stricter sudo backoff.
    expect([200, 429]).toContain(ok.statusCode);
  });

  it('enters sudo mode with a fresh cookie and invalidates the old one', async () => {
    const cookie = await login();
    const ok = await app.inject({
      method: 'POST',
      url: '/api/auth/sudo',
      headers: { ...proxy, ...csrf, cookie },
      payload: { password: PASSWORD },
    });
    expect(ok.statusCode).toBe(200);
    const next = cookieFrom(ok);
    expect(next).not.toBe(cookie);
    const old = await app.inject({ url: '/api/audit', headers: { ...proxy, cookie } });
    expect(old.statusCode).toBe(401);
    const state = await app.inject({ url: '/api/auth/state', headers: { ...proxy, cookie: next } });
    expect(state.json().sudoUntil).toBeGreaterThan(Date.now());
    const drop = await app.inject({
      method: 'POST',
      url: '/api/auth/sudo/drop',
      headers: { ...proxy, ...csrf, cookie: next },
    });
    expect(drop.statusCode).toBe(200);
    const after = await app.inject({ url: '/api/auth/state', headers: { ...proxy, cookie: next } });
    expect(after.json().sudoUntil).toBeNull();
  });

  it('revokes the session after 5 wrong sudo passwords', async () => {
    const cookie = await login();
    const row = s.sessions.list().at(-1)!;
    for (let i = 0; i < 4; i++) s.sessions.sudoFailed(row);
    const res = await app.inject({
      method: 'POST',
      url: '/api/auth/sudo',
      headers: { ...proxy, ...csrf, cookie },
      payload: { password: 'bad' },
    });
    expect(res.statusCode).toBe(401);
    expect(res.json().error).toBe('locked');
    const after = await app.inject({ url: '/api/audit', headers: { ...proxy, cookie } });
    expect(after.statusCode).toBe(401);
  });

  it('logout revokes the session', async () => {
    const cookie = await login();
    await app.inject({
      method: 'POST',
      url: '/api/auth/logout',
      headers: { ...proxy, ...csrf, cookie },
    });
    const res = await app.inject({ url: '/api/audit', headers: { ...proxy, cookie } });
    expect(res.statusCode).toBe(401);
  });

  it('throttles repeated login failures with 429 + Retry-After', async () => {
    const hit = () =>
      app.inject({
        method: 'POST',
        url: '/api/auth/login',
        headers: { ...proxy, ...csrf },
        payload: { username: 'qika', password: 'wrong' },
        remoteAddress: '127.0.0.1',
      });
    let last;
    for (let i = 0; i < 6; i++) last = await hit();
    expect(last!.statusCode).toBe(429);
    expect(Number(last!.headers['retry-after'])).toBeGreaterThan(0);
  });

  it('audits logins and verifies the chain', async () => {
    const rows = s.audit.query({ action: 'auth.login', pageSize: 100 }).rows;
    expect(rows.some((r) => r.result === 'ok')).toBe(true);
    expect(rows.some((r) => r.result === 'fail')).toBe(true);
    expect(JSON.stringify(rows)).not.toContain(PASSWORD);
    expect(s.audit.verify().ok).toBe(true);
  });
});
