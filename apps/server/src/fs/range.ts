/** HTTP caching and Range helpers for /raw and /text (ADR-0006). Pure functions. */

export function etagFor(size: number, mtimeSec: number): string {
  return `"${size.toString(16)}-${mtimeSec.toString(16)}"`;
}

/** If-None-Match / If-Match list matching (weak comparison for If-None-Match). */
export function etagListMatches(header: string | undefined, etag: string, weak = false): boolean {
  if (!header) return false;
  if (header.trim() === '*') return true;
  const norm = (t: string) => (weak ? t.trim().replace(/^W\//, '') : t.trim());
  return header.split(',').some((t) => norm(t) === norm(etag));
}

export type RangeResult = { start: number; end: number } | 'unsatisfiable' | null;

/**
 * Parses a single `bytes=` range. Multiple ranges are answered with the full body (null),
 * which RFC 9110 permits.
 */
export function parseRange(header: string | undefined, size: number): RangeResult {
  if (!header) return null;
  const m = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
  if (!m) return null;
  const [, a, b] = m as unknown as [string, string, string];
  if (a === '' && b === '') return null;
  let start: number;
  let end: number;
  if (a === '') {
    const suffix = Number(b);
    if (suffix === 0) return 'unsatisfiable';
    start = Math.max(0, size - suffix);
    end = size - 1;
  } else {
    start = Number(a);
    end = b === '' ? size - 1 : Math.min(Number(b), size - 1);
  }
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end)) return null;
  if (start >= size || start > end) return 'unsatisfiable';
  return { start, end };
}

export function notModified(
  h: { ifNoneMatch?: string; ifModifiedSince?: string },
  etag: string,
  mtimeSec: number,
): boolean {
  if (h.ifNoneMatch) return etagListMatches(h.ifNoneMatch, etag, true);
  if (h.ifModifiedSince) {
    const since = Date.parse(h.ifModifiedSince);
    return !Number.isNaN(since) && mtimeSec * 1000 <= since;
  }
  return false;
}

/** If-Range: honour the Range only if the validator still matches. */
export function ifRangeAllows(
  ifRange: string | undefined,
  etag: string,
  mtimeSec: number,
): boolean {
  if (!ifRange) return true;
  if (ifRange.startsWith('"') || ifRange.startsWith('W/')) return ifRange === etag;
  const d = Date.parse(ifRange);
  return !Number.isNaN(d) && mtimeSec * 1000 <= d;
}
