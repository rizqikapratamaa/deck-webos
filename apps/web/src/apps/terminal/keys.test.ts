import { describe, expect, it } from 'vitest';
import { applyMods, arrow, ctrl } from './keys';

describe('ctrl', () => {
  it('maps letters to control characters regardless of case', () => {
    expect(ctrl('c')).toBe('\x03');
    expect(ctrl('C')).toBe('\x03');
    expect(ctrl('a')).toBe('\x01');
    expect(ctrl('z')).toBe('\x1a');
  });
  it('maps punctuation like xterm', () => {
    expect(ctrl('[')).toBe('\x1b');
    expect(ctrl('\\')).toBe('\x1c');
    expect(ctrl(' ')).toBe('\x00');
    expect(ctrl('?')).toBe('\x7f');
    expect(ctrl('/')).toBe('\x1f');
  });
  it('leaves keys without a control form and multi-char input alone', () => {
    expect(ctrl('|')).toBe('|');
    expect(ctrl('ab')).toBe('ab');
  });
});

describe('arrow', () => {
  it('sends ANSI cursor sequences', () => {
    expect(arrow('up')).toBe('\x1b[A');
    expect(arrow('down')).toBe('\x1b[B');
    expect(arrow('right')).toBe('\x1b[C');
    expect(arrow('left')).toBe('\x1b[D');
  });
  it('uses SS3 in application cursor mode', () => {
    expect(arrow('up', true)).toBe('\x1bOA');
  });
});

describe('applyMods', () => {
  it('passes input through without modifiers', () => {
    expect(applyMods('x', { ctrl: false, alt: false })).toBe('x');
  });
  it('Ctrl turns the next key into its control character', () => {
    expect(applyMods('c', { ctrl: true, alt: false })).toBe('\x03');
  });
  it('Alt prefixes ESC', () => {
    expect(applyMods('b', { ctrl: false, alt: true })).toBe('\x1bb');
    expect(applyMods('c', { ctrl: true, alt: true })).toBe('\x1b\x03');
  });
  it('adds the xterm modifier parameter to arrows', () => {
    expect(applyMods('\x1b[C', { ctrl: true, alt: false })).toBe('\x1b[1;5C');
    expect(applyMods('\x1bOD', { ctrl: false, alt: true })).toBe('\x1b[1;3D');
    expect(applyMods('\x1b[A', { ctrl: true, alt: true })).toBe('\x1b[1;7A');
  });
});
