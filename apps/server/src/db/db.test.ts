import { describe, expect, it } from 'vitest';
import { migrations } from './migrations.js';
import { openDb } from './db.js';

describe('openDb', () => {
  it('applies all migrations and records user_version', () => {
    const db = openDb(':memory:');
    expect(db.pragma('user_version', { simple: true })).toBe(migrations.length);
    expect(db.pragma('foreign_keys', { simple: true })).toBe(1);
    const tables = db
      .prepare("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name")
      .all()
      .map((r) => (r as { name: string }).name);
    expect(tables).toEqual(
      expect.arrayContaining([
        'audit',
        'audit_checkpoints',
        'sessions',
        'settings',
        'terminals',
        'users',
      ]),
    );
  });
});
