import { describe, expect, it } from 'vitest';
import { parseTmuxList } from './gateway.js';

describe('parseTmuxList', () => {
  it('keeps only deck sessions with valid ids', () => {
    const out = [
      'deck-0123456789ab\t1700000000\t1\t1700000100',
      'deck-ffffffffffff\t1700000200\t0\t1700000300',
      'main\t1700000000\t1\t1700000000',
      'deck-NOTHEX!!!!!!\t1\t0\t1',
      '',
    ].join('\n');
    expect(parseTmuxList(out)).toEqual([
      {
        id: '0123456789ab',
        createdAt: 1_700_000_000_000,
        attached: 1,
        lastActivity: 1_700_000_100_000,
      },
      {
        id: 'ffffffffffff',
        createdAt: 1_700_000_200_000,
        attached: 0,
        lastActivity: 1_700_000_300_000,
      },
    ]);
  });
});
