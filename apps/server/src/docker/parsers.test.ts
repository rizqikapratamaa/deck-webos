import { describe, expect, it } from 'vitest';
import { parseContainers, parseStats } from './parsers.js';

const id = (c: string) => c.repeat(64);
const row = (o: Record<string, string>) =>
  JSON.stringify({
    id: id('a'),
    name: 'x',
    image: 'img',
    state: 'running',
    status: 'Up 1 hour',
    ports: '',
    created: '2026-12-05 13:19:26 +0100 CET',
    project: '',
    ...o,
  });

describe('docker parsers (ADR-0100)', () => {
  it('reads one JSON object per line and sorts compose projects first, then by name', () => {
    const text = [
      row({ id: id('1'), name: 'zeta', project: '' }),
      row({ id: id('2'), name: 'deck-app', project: 'deck' }),
      row({ id: id('3'), name: 'caddy', project: 'proxy' }),
      row({ id: id('4'), name: 'alpha', project: '' }),
      '',
    ].join('\n');
    expect(parseContainers(text).map((c) => c.name)).toEqual([
      'deck-app',
      'caddy',
      'alpha',
      'zeta',
    ]);
  });

  it('keeps odd names as data and skips lines that are not valid rows', () => {
    const odd = `$(rm -rf ~); echo "hi" ‮`;
    const text = [
      row({ id: id('b'), name: odd }),
      'Error: something',
      '{"id":"short","name":"bad"}',
      row({ id: id('c'), name: 'n'.repeat(300) }),
      '{not json',
    ].join('\n');
    const out = parseContainers(text);
    expect(out).toHaveLength(1);
    expect(out[0]!.name).toBe(odd);
  });

  it('parses stats rows', () => {
    const text = JSON.stringify({
      id: id('d'),
      cpu: '0.52%',
      mem: '43.91MiB / 768MiB',
      memPerc: '5.72%',
    });
    expect(parseStats(`${text}\n`)).toEqual([
      { id: id('d'), cpu: '0.52%', mem: '43.91MiB / 768MiB', memPerc: '5.72%' },
    ]);
  });
});
