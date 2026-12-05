import { beforeEach, describe, expect, it } from 'vitest';
import { openDb } from '../db/db.js';
import { hashToken, SessionStore } from './sessions.js';

const MIN = 60_000;
let t: number;
let store: SessionStore;
let db: ReturnType<typeof openDb>;

beforeEach(() => {
  t = 1_000_000;
  db = openDb(':memory:');
  db.prepare("INSERT INTO users VALUES ('qika', 'x', 0, 0)").run();
  store = new SessionStore(
    db,
    { idleMs: 15 * MIN, absoluteMs: 12 * 60 * MIN, sudoMs: 10 * MIN },
    () => t,
  );
});

describe('SessionStore', () => {
  it('stores only the token hash', () => {
    const { token } = store.create('qika', '1.2.3.4', 'ua');
    const row = db.prepare('SELECT token_hash FROM sessions').get() as { token_hash: string };
    expect(row.token_hash).toBe(hashToken(token));
    expect(row.token_hash).not.toContain(token);
    expect(Buffer.from(token, 'base64url')).toHaveLength(32);
  });

  it('looks up valid sessions and rejects unknown tokens', () => {
    const { token } = store.create('qika', null, null);
    expect(store.lookup(token).status).toBe('ok');
    expect(store.lookup('nope').status).toBe('missing');
    expect(store.lookup(undefined).status).toBe('missing');
  });

  it('expires after the idle timeout unless touched', () => {
    const { token, session } = store.create('qika', null, null);
    t += 14 * MIN;
    store.touch(session);
    t += 14 * MIN;
    expect(store.lookup(token).status).toBe('ok');
    t += 2 * MIN;
    expect(store.lookup(token).status).toBe('idle');
  });

  it('enforces the absolute lifetime even with activity', () => {
    const { token, session } = store.create('qika', null, null);
    for (let i = 0; i < 12 * 6; i++) {
      t += 10 * MIN;
      store.touch(session);
    }
    expect(store.lookup(token).status).toBe('expired');
  });

  it('rotation invalidates the old token and keeps created_at', () => {
    const { token, session } = store.create('qika', null, null);
    t += MIN;
    const next = store.rotate(session);
    expect(store.lookup(token).status).toBe('missing');
    const l = store.lookup(next);
    expect(l.status).toBe('ok');
    expect(l.status === 'ok' && l.session.createdAt).toBe(1_000_000);
  });

  it('sudo mode rotates the token, expires, and can be dropped', () => {
    const { token, session } = store.create('qika', null, null);
    const next = store.enterSudo(session);
    expect(store.lookup(token).status).toBe('missing');
    expect(store.isSudo(session)).toBe(true);
    t += 10 * MIN;
    expect(store.isSudo(session)).toBe(false);
    store.enterSudo(session);
    store.dropSudo(session);
    expect(store.isSudo(session)).toBe(false);
    expect(next).not.toBe(token);
  });

  it('expireStale removes idle sessions and reports them', () => {
    store.create('qika', null, null);
    const b = store.create('qika', null, null);
    t += 10 * MIN;
    store.touch(b.session);
    t += 6 * MIN;
    const gone = store.expireStale();
    expect(gone).toHaveLength(1);
    expect(gone[0]!.reason).toBe('idle');
    expect(store.list()).toHaveLength(1);
  });

  it('revokeAll removes everything', () => {
    store.create('qika', null, null);
    store.create('qika', null, null);
    expect(store.revokeAll()).toBe(2);
  });
});
