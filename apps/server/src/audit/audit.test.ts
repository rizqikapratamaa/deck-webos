import { describe, expect, it } from 'vitest';
import { openDb } from '../db/db.js';
import { AuditLog, canonicalJson, csvCell, GENESIS_HASH, redact } from './audit.js';

function setup(start = Date.parse('2026-01-01T00:00:00Z')) {
  const db = openDb(':memory:');
  let t = start;
  const log = new AuditLog(db, () => new Date(t));
  return { db, log, advance: (ms: number) => (t += ms) };
}

describe('canonicalJson', () => {
  it('sorts keys recursively and drops undefined', () => {
    expect(canonicalJson({ b: 1, a: { d: [2, { z: 1, y: 2 }], c: undefined } })).toBe(
      '{"a":{"d":[2,{"y":2,"z":1}]},"b":1}',
    );
  });
});

describe('redact', () => {
  it('masks secret-looking keys at any depth', () => {
    expect(
      redact({ path: '/x', password: 'p', nested: { apiToken: 't', keyFile: 'k', ok: 1 } }),
    ).toEqual({
      path: '/x',
      password: '[redacted]',
      nested: { apiToken: '[redacted]', keyFile: '[redacted]', ok: 1 },
    });
  });
});

describe('AuditLog hash chain', () => {
  it('chains rows starting from the genesis hash', () => {
    const { db, log } = setup();
    log.append({ action: 'auth.login', user: 'qika', ip: '10.0.0.1' });
    log.append({ action: 'fs.mkdir', target: '/home/qika/x', detail: { mode: 493 } });
    const rows = db.prepare('SELECT id, prev_hash, hash FROM audit ORDER BY id').all() as {
      id: number;
      prev_hash: string;
      hash: string;
    }[];
    expect(rows[0]!.prev_hash).toBe(GENESIS_HASH);
    expect(rows[1]!.prev_hash).toBe(rows[0]!.hash);
    expect(log.verify()).toEqual({
      ok: true,
      checked: 2,
      firstBadId: null,
      reason: null,
      prunedThrough: null,
    });
  });

  it('blocks UPDATE with a trigger', () => {
    const { db, log } = setup();
    log.append({ action: 'a' });
    expect(() => db.prepare("UPDATE audit SET action = 'b'").run()).toThrow(/append-only/);
  });

  it('detects a tampered row (trigger dropped by an attacker)', () => {
    const { db, log } = setup();
    for (let i = 0; i < 5; i++) log.append({ action: 'fs.rename', target: `/f${i}` });
    db.exec('DROP TRIGGER audit_no_update');
    db.prepare("UPDATE audit SET target = '/innocent' WHERE id = 3").run();
    const r = log.verify();
    expect(r.ok).toBe(false);
    expect(r.firstBadId).toBe(3);
  });

  it('detects a deleted middle row', () => {
    const { db, log } = setup();
    for (let i = 0; i < 5; i++) log.append({ action: 'x' });
    db.prepare('DELETE FROM audit WHERE id = 2').run();
    const r = log.verify();
    expect(r.ok).toBe(false);
    expect(r.firstBadId).toBe(3);
  });

  it('detects deleted rows at the end', () => {
    const { db, log } = setup();
    for (let i = 0; i < 3; i++) log.append({ action: 'x' });
    db.prepare('DELETE FROM audit WHERE id = 3').run();
    expect(log.verify()).toMatchObject({ ok: false, reason: expect.stringMatching(/end/) });
  });

  it('keeps verifying after retention pruning via a checkpoint', () => {
    const { log, advance } = setup();
    for (let i = 0; i < 3; i++) log.append({ action: 'old' });
    advance(200 * 86_400_000);
    log.append({ action: 'new' });
    expect(log.prune(180)).toBe(3);
    expect(log.verify()).toMatchObject({ ok: true, checked: 1 });
    log.append({ action: 'newer' });
    expect(log.verify()).toMatchObject({ ok: true, checked: 2 });
  });

  it('detects deletion of the first rows without a checkpoint', () => {
    const { db, log } = setup();
    for (let i = 0; i < 3; i++) log.append({ action: 'x' });
    db.prepare('DELETE FROM audit WHERE id = 1').run();
    expect(log.verify().ok).toBe(false);
  });

  it('filters and paginates', () => {
    const { log } = setup();
    for (let i = 0; i < 7; i++)
      log.append({ action: i % 2 ? 'fs.upload' : 'auth.login', target: `/t${i}` });
    const p = log.query({ action: 'fs.', page: 1, pageSize: 2 });
    expect(p.total).toBe(3);
    expect(p.rows).toHaveLength(2);
    expect(p.rows[0]!.id).toBe(6);
    expect(log.query({ q: '/t4' }).total).toBe(1);
  });
});

describe('csvCell', () => {
  it('quotes and neutralises formulas', () => {
    expect(csvCell('plain')).toBe('plain');
    expect(csvCell('a,b')).toBe('"a,b"');
    expect(csvCell('say "hi"')).toBe('"say ""hi"""');
    expect(csvCell('=HYPERLINK("x")')).toBe(`"'=HYPERLINK(""x"")"`);
    expect(csvCell(null)).toBe('');
  });
});
