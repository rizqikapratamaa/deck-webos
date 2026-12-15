import { describe, expect, it } from 'vitest';
import { parseDockerDf, parseReclaimed, parseRootDf } from './routes.js';

describe('cleanup parsers (ADR-0024)', () => {
  it('reads docker system df rows and skips anything else', () => {
    const out =
      '{"type":"Images","size":"10.3GB","reclaimable":"8.426GB (81%)"}\n' +
      'WARNING: something\n' +
      '{"type":"Build Cache","size":"15.02GB","reclaimable":"11.86GB"}\n';
    expect(parseDockerDf(out)).toEqual([
      { type: 'Images', size: '10.3GB', reclaimable: '8.426GB (81%)' },
      { type: 'Build Cache', size: '15.02GB', reclaimable: '11.86GB' },
    ]);
  });

  it('reads df bytes and refuses garbage', () => {
    expect(
      parseRootDf(
        'Filesystem 1024-blocks Used Available Capacity Mounted on\n/dev/sda1 100 45 55 45% /\n',
      ),
    ).toEqual({
      size: 102400,
      used: 46080,
      avail: 56320,
    });
    expect(() => parseRootDf('nope')).toThrow();
  });

  it('reads the reclaimed total of both prune commands', () => {
    expect(parseReclaimed('Deleted Images:\nuntagged: x\n\nTotal reclaimed space: 8.4GB\n')).toBe(
      '8.4GB',
    );
    expect(parseReclaimed('ID\tRECLAIMABLE\tSIZE\nabc\ttrue\t1MB\nTotal:\t11.86GB\n')).toBe(
      '11.86GB',
    );
    expect(parseReclaimed('')).toBe('0B');
  });
});
