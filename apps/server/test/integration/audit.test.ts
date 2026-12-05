import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AuditPage, AuditVerifyResult } from '@deck/shared';
import { SKIP, startDeck, type Deck } from './harness.js';

describe.skipIf(SKIP)('audit log end to end', () => {
  let d: Deck;
  beforeAll(async () => {
    d = await startDeck();
  });
  afterAll(async () => {
    await d?.close();
  });

  it('records ssh connect and login, verifies, exports CSV and detects tampering', async () => {
    const page = await d.json<AuditPage>('/api/audit?pageSize=100');
    const actions = page.rows.map((r) => r.action);
    expect(actions).toEqual(expect.arrayContaining(['ssh.connect', 'auth.login']));
    expect((await d.json<AuditVerifyResult>('/api/audit/verify', { method: 'POST' })).ok).toBe(
      true,
    );

    const csv = await (await d.req('/api/audit/export.csv')).text();
    expect(csv.split('\n')[0]).toBe('id,ts,user,ip,action,target,result,detail,hash');
    expect(csv).toContain('auth.login');

    d.s.db.exec('DROP TRIGGER audit_no_update');
    d.s.db.prepare("UPDATE audit SET user = 'someone-else' WHERE action = 'auth.login'").run();
    const bad = await d.json<AuditVerifyResult>('/api/audit/verify', { method: 'POST' });
    expect(bad.ok).toBe(false);
    expect(bad.firstBadId).not.toBeNull();
  });
});
