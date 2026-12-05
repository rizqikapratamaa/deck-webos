import type { FsEntry } from '@deck/shared';

/** Pure helpers for the Files app (sorting, selection, names, paths, windowing, modes). */

export type SortKey = 'name' | 'size' | 'mtime' | 'mode';
export interface Sort {
  key: SortKey;
  dir: 1 | -1;
}

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });

export const isDir = (e: Pick<FsEntry, 'type' | 'targetType'>) =>
  e.type === 'dir' || (e.type === 'symlink' && e.targetType === 'dir');

/** Folders first, then by the sort key (ties by name); hidden dot-files filtered out unless shown. */
export function sortEntries(entries: FsEntry[], sort: Sort, showHidden: boolean): FsEntry[] {
  const list = showHidden ? [...entries] : entries.filter((e) => !e.name.startsWith('.'));
  return list.sort((a, b) => {
    const d = Number(isDir(b)) - Number(isDir(a));
    if (d) return d;
    const byName = collator.compare(a.name, b.name);
    if (sort.key === 'name') return byName * sort.dir;
    return (a[sort.key] - b[sort.key]) * sort.dir || byName;
  });
}

/** Names between two indexes, inclusive, in either order (Shift+click). */
export function rangeNames(names: string[], a: number, b: number): string[] {
  const [lo, hi] = a < b ? [a, b] : [b, a];
  return names.slice(Math.max(0, lo), hi + 1);
}

/** `name (2).ext`, `name (3).ext`, … : the first one not in `taken`. */
export function freeName(name: string, taken: Set<string>): string {
  if (!taken.has(name)) return name;
  const dot = name.lastIndexOf('.');
  const [stem, ext] = dot > 0 ? [name.slice(0, dot), name.slice(dot)] : [name, ''];
  for (let i = 2; ; i++) {
    const c = `${stem} (${i})${ext}`;
    if (!taken.has(c)) return c;
  }
}

/** Breadcrumbs for an absolute path: `/`, then one per component. */
export function crumbs(path: string): { name: string; path: string }[] {
  const out = [{ name: '/', path: '/' }];
  let acc = '';
  for (const part of path.split('/').filter(Boolean)) {
    acc += `/${part}`;
    out.push({ name: part, path: acc });
  }
  return out;
}

/**
 * Turns what the user typed in the path bar into a normalized absolute path: `~` is home,
 * relative paths are relative to `cwd`, `.`/`..`/`//` collapse. Null for empty input.
 */
export function resolveInput(input: string, cwd: string, home: string): string | null {
  let s = input.trim();
  if (!s) return null;
  if (s === '~' || s.startsWith('~/')) s = home + s.slice(1);
  else if (!s.startsWith('/')) s = `${cwd}/${s}`;
  const out: string[] = [];
  for (const part of s.split('/')) {
    if (!part || part === '.') continue;
    if (part === '..') out.pop();
    else out.push(part);
  }
  return `/${out.join('/')}`;
}

/** `p` relative to `root` (search results); `p` itself when outside. */
export function relativeTo(root: string, p: string): string {
  const prefix = root === '/' ? '/' : `${root}/`;
  return p.startsWith(prefix) ? p.slice(prefix.length) : p;
}

/** First and one-past-last row to render for a fixed-height windowed list. */
export function visibleRange(
  scrollTop: number,
  height: number,
  rowH: number,
  count: number,
  overscan = 6,
): [number, number] {
  const start = Math.max(0, Math.floor(scrollTop / rowH) - overscan);
  const end = Math.min(count, Math.ceil((scrollTop + height) / rowH) + overscan);
  return [start, Math.max(start, end)];
}

/** Octal text (3 or 4 digits, as typed in chmod) to a mode, or null when invalid. */
export function parseOctal(s: string): number | null {
  return /^[0-7]{3,4}$/.test(s.trim()) ? parseInt(s.trim(), 8) : null;
}

/** Mode to octal text: 3 digits, 4 when setuid/setgid/sticky are set. */
export function toOctal(mode: number): string {
  const m = mode & 0o7777;
  return m.toString(8).padStart(m > 0o777 ? 4 : 3, '0');
}
