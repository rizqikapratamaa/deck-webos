/** Key sequences for the mobile key bar and its sticky modifiers (ADR-0008, ADR-0014). */

export interface Mods {
  ctrl: boolean;
  alt: boolean;
}

export type Arrow = 'up' | 'down' | 'right' | 'left';
const ARROW_CODE: Record<Arrow, string> = { up: 'A', down: 'B', right: 'C', left: 'D' };

export const ESC = '\x1b';
export const TAB = '\t';

/** Cursor key sequence; application cursor mode (DECCKM, used by vim/less) sends SS3. */
export function arrow(dir: Arrow, appMode = false): string {
  return `${ESC}${appMode ? 'O' : '['}${ARROW_CODE[dir]}`;
}

/** Control character for one typed key: ctrl('c') → '\x03'. Keys without one are returned as-is. */
export function ctrl(key: string): string {
  if (key.length !== 1) return key;
  if (key === ' ' || key === '@' || key === '2') return '\x00';
  if (key === '?' || key === '8') return '\x7f';
  const code = key.toUpperCase().charCodeAt(0);
  // '@'..'_' (A-Z plus [ \ ] ^ _) map to 0x00..0x1f.
  if (code >= 0x40 && code <= 0x5f) return String.fromCharCode(code - 0x40);
  const extra: Record<string, string> = {
    '3': ESC,
    '4': '\x1c',
    '5': '\x1d',
    '6': '\x1e',
    '7': '\x1f',
    '/': '\x1f',
    '-': '\x1f',
  };
  return extra[key] ?? key;
}

/**
 * Applies one-shot modifiers to the next input: Ctrl turns one key into its control
 * character, Alt prefixes ESC, and arrows get xterm's modifier parameter (`ESC [1;5A`).
 */
export function applyMods(data: string, m: Mods): string {
  if (!m.ctrl && !m.alt) return data;
  const isArrow = /^.[[O][ABCD]$/.test(data) && data[0] === ESC;
  if (isArrow) return `${ESC}[1;${1 + (m.alt ? 2 : 0) + (m.ctrl ? 4 : 0)}${data[2]}`;
  let d = m.ctrl ? ctrl(data) : data;
  if (m.alt) d = ESC + d;
  return d;
}
