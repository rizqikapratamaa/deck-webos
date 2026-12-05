import { posix } from 'node:path';
import { FsError, mapSftpError } from '../ssh/sftp.js';

/**
 * Path safety (ADR-0006). Every user-supplied path goes through `resolvePath`:
 *  1. reject NUL, non-absolute, over-long input;
 *  2. normalise (`path.posix.normalize`), drop trailing slashes;
 *  3. lexical pre-check against the roots (no SFTP call for outside paths, so the
 *     existence of files outside the roots cannot be probed);
 *  4. realpath over SFTP (the final component too in `follow` mode, only the parent in
 *     `nofollow` mode) and re-check that the result is inside a root.
 */

export const MAX_PATH_LENGTH = 4096;

export type ResolveMode = 'follow' | 'nofollow';

export const outsideRoots = () =>
  new FsError(403, 'outside_roots', 'Path is outside the allowed folders');

export function normalizeInput(input: unknown): string {
  if (typeof input !== 'string' || input.length === 0)
    throw new FsError(400, 'bad_path', 'Path is required');
  if (input.length > MAX_PATH_LENGTH) throw new FsError(400, 'bad_path', 'Path is too long');
  if (input.includes('\0')) throw new FsError(400, 'bad_path', 'Path contains a NUL byte');
  if (!input.startsWith('/')) throw new FsError(400, 'bad_path', 'Path must be absolute');
  let p = posix.normalize(input);
  // posix.normalize keeps a leading '//' (implementation-defined in POSIX); collapse it.
  p = p.replace(/^\/+/, '/');
  while (p.length > 1 && p.endsWith('/')) p = p.slice(0, -1);
  return p;
}

export function isInside(p: string, root: string): boolean {
  if (root === '/') return p.startsWith('/');
  return p === root || p.startsWith(`${root}/`);
}

export function insideAny(p: string, roots: readonly string[]): boolean {
  return roots.some((r) => isInside(p, r));
}

export async function resolvePath(
  input: unknown,
  roots: readonly string[],
  realpathRaw: (p: string) => Promise<string>,
  mode: ResolveMode,
): Promise<string> {
  const realpath = (p: string) =>
    realpathRaw(p).catch((err: unknown) => {
      throw mapSftpError(err);
    });
  const norm = normalizeInput(input);
  if (!insideAny(norm, roots)) throw outsideRoots();

  if (mode === 'follow' || roots.includes(norm)) {
    const real = await realpath(norm);
    if (!insideAny(real, roots)) throw outsideRoots();
    return real;
  }
  const realParent = await realpath(posix.dirname(norm));
  if (!insideAny(realParent, roots)) throw outsideRoots();
  const result = posix.join(realParent, posix.basename(norm));
  if (!insideAny(result, roots)) throw outsideRoots();
  return result;
}
