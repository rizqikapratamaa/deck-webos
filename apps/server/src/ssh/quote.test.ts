import { execFileSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';
import { buildCommand, shQuote } from './quote.js';

/** Runs the command through a real POSIX shell and returns the argv it produced. */
function roundTrip(args: string[]): string[] {
  const cmd = buildCommand(['printf', '%s\\0', ...args]);
  const out = execFileSync('/bin/sh', ['-c', cmd]);
  const parts = out.toString('utf8').split('\0');
  parts.pop();
  return parts;
}

describe('shQuote', () => {
  it('wraps in single quotes', () => {
    expect(shQuote('abc')).toBe("'abc'");
    expect(shQuote('')).toBe("''");
  });

  it('escapes embedded single quotes', () => {
    expect(shQuote("it's")).toBe("'it'\\''s'");
  });

  it('rejects NUL bytes', () => {
    expect(() => shQuote('a\0b')).toThrow(/NUL/);
  });

  it('rejects empty argv', () => {
    expect(() => buildCommand([])).toThrow();
  });

  const nasty = [
    'plain',
    'with space',
    "single'quote",
    'double"quote',
    '$(rm -rf /)',
    '`id`',
    '${HOME}',
    'semi;colon',
    'pipe|amp&',
    'new\nline',
    'tab\tchar',
    'back\\slash',
    '*glob?[x]',
    '~',
    '-n',
    '--',
    '!bang',
    'ünïcødé 文件 🗂️',
    "'''",
    '',
  ];

  it.each(nasty)('round-trips %j through /bin/sh unchanged', (arg) => {
    expect(roundTrip([arg])).toEqual([arg]);
  });

  it('keeps argument boundaries', () => {
    expect(roundTrip(['a b', 'c', "d'e"])).toEqual(['a b', 'c', "d'e"]);
  });
});
