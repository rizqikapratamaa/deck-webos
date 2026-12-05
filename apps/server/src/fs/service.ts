import { randomBytes } from 'node:crypto';
import { posix } from 'node:path';
import type { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { Stats } from 'ssh2';
import {
  LIST_MAX_ENTRIES,
  SEARCH_MAX_RESULTS,
  UPLOAD_PART_MARKER,
  type ConflictPolicy,
  type EntryType,
  type FsEntry,
  type ListResponse,
  type SearchResponse,
  type TextResponse,
} from '@deck/shared';
import type { Config } from '../config.js';
import type { Log } from '../log.js';
import type { SshManager } from '../ssh/connection.js';
import { FsError, mapSftpError, type Sftp } from '../ssh/sftp.js';
import { HttpError } from '../http/errors.js';
import { listingMime } from './mime.js';
import {
  insideAny,
  isInside,
  normalizeInput,
  outsideRoots,
  resolvePath,
  type ResolveMode,
} from './paths.js';
import { etagFor } from './range.js';

/**
 * File operations over SFTP (ADR-0006). Every public method takes untrusted paths and
 * resolves them with `resolvePath`. Permissions are exactly those of the SSH user.
 */

export const COPY_MAX_ENTRIES = 50_000;
export const COPY_MAX_DEPTH = 64;
const STALE_PART_MS = 24 * 3_600_000;
const STALE_PART_RE = new RegExp(`^\\..+${UPLOAD_PART_MARKER.replace(/\./g, '\\.')}[a-z0-9]+$`);
const WRITE_CHUNK = 32 * 1024;
const WRITES_IN_FLIGHT = 4;

export function typeOf(st: Stats): EntryType {
  if (st.isSymbolicLink()) return 'symlink';
  if (st.isDirectory()) return 'dir';
  if (st.isFile()) return 'file';
  return 'other';
}

async function io<T>(p: Promise<T>): Promise<T> {
  try {
    return await p;
  } catch (err) {
    throw mapSftpError(err);
  }
}

export const partName = (name: string) =>
  `.${name}${UPLOAD_PART_MARKER}${randomBytes(6).toString('hex')}`;

export interface ZipPlanEntry {
  abs: string;
  rel: string;
  dir: boolean;
  size: number;
  mtime: number;
  mode: number;
}

/** Moves an entry to the trash; implemented by TrashService (set after construction). */
export type TrashMover = (path: string) => Promise<unknown>;

export class FileService {
  roots: string[] = [];
  safeRoots: string[] = [];
  trashDir = '';
  trashMover: TrashMover | null = null;
  private userNames = new Map<number, string>();
  private groupNames = new Map<number, string>();

  constructor(
    private readonly cfg: Config,
    private readonly ssh: SshManager,
    private readonly log: Log,
  ) {}

  sftp(): Promise<Sftp> {
    return this.ssh.sftp();
  }

  /** Resolves configured roots (after every SSH connect). */
  async init(): Promise<void> {
    const sftp = await this.sftp();
    const home = this.ssh.home;
    const expand = (r: string) =>
      r === '~' ? home : r.startsWith('~/') ? posix.join(home, r.slice(2)) : r;
    const real = async (r: string) => {
      try {
        return await sftp.realpath(normalizeInput(expand(r)));
      } catch {
        this.log.warn({ root: r }, 'configured root does not exist; ignoring it');
        return null;
      }
    };
    const roots = (await Promise.all(this.cfg.fsRoots.map(real))).filter((r): r is string => !!r);
    this.roots = [...new Set(roots)];
    const safe = (await Promise.all(this.cfg.safeWriteRoots.map(real))).filter(
      (r): r is string => !!r,
    );
    this.safeRoots = [...new Set(safe)].filter((r) => insideAny(r, this.roots));
    const trash = normalizeInput(expand(this.cfg.trashDir));
    await this.mkdirp(trash, 0o700);
    this.trashDir = await sftp.realpath(trash);
  }

  resolve(input: unknown, mode: ResolveMode): Promise<string> {
    if (this.roots.length === 0)
      throw new FsError(503, 'not_ready', 'File roots are not available yet');
    return this.sftp().then((s) => resolvePath(input, this.roots, (p) => s.realpath(p), mode));
  }

  writableWithoutSudo(p: string): boolean {
    return insideAny(p, this.safeRoots);
  }

  isInTrash(p: string): boolean {
    return !!this.trashDir && isInside(p, this.trashDir);
  }

  isRoot(p: string): boolean {
    return p === '/' || this.roots.includes(p) || p === this.trashDir;
  }

  async mkdirp(p: string, mode?: number): Promise<void> {
    const sftp = await this.sftp();
    let cur = '';
    for (const part of p.split('/').filter(Boolean)) {
      cur += `/${part}`;
      try {
        const st = await sftp.stat(cur);
        if (!st.isDirectory()) throw new FsError(409, 'not_a_directory', 'A file is in the way');
      } catch (err) {
        if ((err as { code?: unknown }).code !== 2) throw mapSftpError(err);
        await io(sftp.mkdir(cur, mode));
      }
    }
  }

  private noteOwner(st: Stats, longname?: string) {
    if (!longname) return;
    const parts = longname.split(/\s+/);
    if (parts.length >= 4) {
      if (parts[2] && !/^\d+$/.test(parts[2])) this.userNames.set(st.uid, parts[2]);
      if (parts[3] && !/^\d+$/.test(parts[3])) this.groupNames.set(st.gid, parts[3]);
    }
  }

  toEntry(path: string, st: Stats, longname?: string): FsEntry {
    this.noteOwner(st, longname);
    const name = posix.basename(path) || '/';
    const type = typeOf(st);
    return {
      name,
      path,
      type,
      size: st.size,
      mtime: st.mtime * 1000,
      mode: st.mode & 0o7777,
      uid: st.uid,
      gid: st.gid,
      user: this.userNames.get(st.uid) ?? null,
      group: this.groupNames.get(st.gid) ?? null,
      target: null,
      targetType: null,
      mime: type === 'file' ? listingMime(name) : null,
    };
  }

  /** Fills symlink target info; the target type is only revealed inside the roots. */
  private async describeLink(e: FsEntry, sftp: Sftp): Promise<void> {
    try {
      e.target = await sftp.readlink(e.path);
      const resolved = await this.resolve(e.path, 'follow');
      const st = await sftp.stat(resolved);
      e.targetType = typeOf(st);
      if (e.targetType === 'file') e.mime = listingMime(resolved);
    } catch {
      e.targetType = null;
    }
  }

  async list(input: unknown): Promise<ListResponse> {
    const dir = await this.resolve(input, 'follow');
    const sftp = await this.sftp();
    const st = await io(sftp.stat(dir));
    if (!st.isDirectory()) throw new FsError(400, 'not_a_directory', 'Not a folder');
    let raw = await io(sftp.readdir(dir));
    const truncated = raw.length > LIST_MAX_ENTRIES;
    if (truncated) raw = raw.slice(0, LIST_MAX_ENTRIES);

    const now = Date.now();
    let cleanup = 20;
    const entries: FsEntry[] = [];
    let linkBudget = 200;
    for (const r of raw) {
      const path = posix.join(dir, r.filename);
      if (
        cleanup > 0 &&
        r.attrs.isFile() &&
        STALE_PART_RE.test(r.filename) &&
        now - r.attrs.mtime * 1000 > STALE_PART_MS
      ) {
        cleanup--;
        // Best effort: abandoned upload temp file older than 24 h.
        await sftp.unlink(path).catch(() => undefined);
        continue;
      }
      const e = this.toEntry(path, r.attrs, r.longname);
      if (e.type === 'symlink' && linkBudget-- > 0) await this.describeLink(e, sftp);
      entries.push(e);
    }
    return { path: dir, entries, truncated, writable: this.writableWithoutSudo(dir) };
  }

  async stat(input: unknown): Promise<FsEntry> {
    const p = await this.resolve(input, 'nofollow');
    const sftp = await this.sftp();
    const e = this.toEntry(p, await io(sftp.lstat(p)));
    if (e.type === 'symlink') await this.describeLink(e, sftp);
    return e;
  }

  async mkdir(input: unknown): Promise<string> {
    const p = await this.resolve(input, 'nofollow');
    const sftp = await this.sftp();
    if (await io(sftp.exists(p)))
      throw new FsError(409, 'exists', 'Something with that name already exists');
    await io(sftp.mkdir(p));
    return p;
  }

  async touch(input: unknown): Promise<string> {
    const p = await this.resolve(input, 'nofollow');
    const sftp = await this.sftp();
    if (await io(sftp.exists(p)))
      throw new FsError(409, 'exists', 'Something with that name already exists');
    await io(sftp.open(p, 'wx').then((h) => sftp.close(h)));
    return p;
  }

  async chmod(input: unknown, mode: number): Promise<string> {
    const p = await this.resolve(input, 'follow');
    const sftp = await this.sftp();
    await io(sftp.chmod(p, mode));
    return p;
  }

  /** Picks `name (n).ext` that does not exist yet. */
  async freeName(target: string): Promise<string> {
    const sftp = await this.sftp();
    const dir = posix.dirname(target);
    const base = posix.basename(target);
    const dot = base.lastIndexOf('.');
    const [stem, ext] = dot > 0 ? [base.slice(0, dot), base.slice(dot)] : [base, ''];
    for (let i = 1; i < 1000; i++) {
      const candidate = posix.join(dir, `${stem} (${i})${ext}`);
      if (!(await io(sftp.exists(candidate)))) return candidate;
    }
    throw new FsError(409, 'exists', 'Could not find a free name');
  }

  /** Applies the conflict policy to a destination; `overwrite` sends the old entry to the trash. */
  async target(to: string, policy: ConflictPolicy): Promise<string> {
    const sftp = await this.sftp();
    if (!(await io(sftp.exists(to)))) return to;
    if (policy === 'rename') return this.freeName(to);
    if (policy === 'overwrite') {
      if (!this.trashMover) throw new FsError(500, 'io_error', 'Trash not available');
      await this.trashMover(to);
      return to;
    }
    throw new HttpError(409, 'exists', `"${posix.basename(to)}" already exists`);
  }

  private guardTreeOp(from: string, to: string) {
    if (this.isRoot(from))
      throw new FsError(403, 'protected', 'This folder cannot be moved or deleted');
    if (isInside(to, from))
      throw new FsError(400, 'into_itself', 'Cannot put a folder inside itself');
  }

  /** Rename/move with conflict policy. Cross-filesystem moves fall back to copy + delete. */
  async move(
    fromIn: unknown,
    toIn: unknown,
    policy: ConflictPolicy,
  ): Promise<{ from: string; to: string }> {
    const from = await this.resolve(fromIn, 'nofollow');
    const to = await this.resolve(toIn, 'nofollow');
    if (from === to) return { from, to };
    this.guardTreeOp(from, to);
    const sftp = await this.sftp();
    await io(sftp.lstat(from));
    const target = await this.target(to, policy);
    await this.moveResolved(from, target);
    return { from, to: target };
  }

  /** Move between already-resolved paths (used by trash). */
  async moveResolved(from: string, to: string): Promise<void> {
    const sftp = await this.sftp();
    try {
      await sftp.rename(from, to);
    } catch (err) {
      // SSH_FX_FAILURE is what OpenSSH returns for EXDEV (different filesystem).
      if ((err as { code?: unknown }).code !== 4) throw mapSftpError(err);
      if (await io(sftp.exists(to)))
        throw new HttpError(409, 'exists', 'Destination already exists');
      const copied = await this.copyTree(from, to);
      const verify = await this.measure(to);
      if (verify.entries !== copied.entries || verify.bytes !== copied.bytes) {
        await this.removeTree(to).catch(() => undefined);
        throw new FsError(500, 'io_error', 'Copy verification failed; nothing was removed');
      }
      await this.removeTree(from);
    }
  }

  async copy(
    fromIn: unknown,
    toIn: unknown,
    policy: ConflictPolicy,
  ): Promise<{ from: string; to: string }> {
    const from = await this.resolve(fromIn, 'nofollow');
    const to = await this.resolve(toIn, 'nofollow');
    if (isInside(to, from))
      throw new FsError(400, 'into_itself', 'Cannot copy a folder into itself');
    const target = await this.target(to, policy);
    try {
      await this.copyTree(from, target);
    } catch (err) {
      await this.removeTree(target).catch(() => undefined);
      throw err;
    }
    return { from, to: target };
  }

  /** Recursive copy; symlinks are recreated as links, never followed (ADR-0006). */
  async copyTree(src: string, dst: string): Promise<{ entries: number; bytes: number }> {
    const sftp = await this.sftp();
    const budget = { entries: 0, bytes: 0 };
    const walk = async (s: string, d: string, depth: number): Promise<void> => {
      if (++budget.entries > COPY_MAX_ENTRIES)
        throw new FsError(413, 'too_large', 'Too many entries to copy');
      if (depth > COPY_MAX_DEPTH)
        throw new FsError(413, 'too_deep', 'Folder tree is too deep to copy');
      const st = await io(sftp.lstat(s));
      if (st.isSymbolicLink()) {
        await io(sftp.symlink(await io(sftp.readlink(s)), d));
      } else if (st.isDirectory()) {
        await io(sftp.mkdir(d, st.mode & 0o7777));
        for (const e of await io(sftp.readdir(s))) {
          await walk(posix.join(s, e.filename), posix.join(d, e.filename), depth + 1);
        }
      } else if (st.isFile()) {
        await io(
          pipeline(
            sftp.raw.createReadStream(s),
            sftp.raw.createWriteStream(d, { flags: 'wx', mode: st.mode & 0o7777 }),
          ),
        );
        budget.bytes += st.size;
      }
    };
    await walk(src, dst, 0);
    return budget;
  }

  /** Counts entries and file bytes the way copyTree does (for verification). */
  async measure(root: string): Promise<{ entries: number; bytes: number }> {
    const sftp = await this.sftp();
    const out = { entries: 0, bytes: 0 };
    const walk = async (p: string, depth: number): Promise<void> => {
      if (++out.entries > COPY_MAX_ENTRIES || depth > COPY_MAX_DEPTH) return;
      const st = await io(sftp.lstat(p));
      if (st.isDirectory()) {
        for (const e of await io(sftp.readdir(p))) await walk(posix.join(p, e.filename), depth + 1);
      } else if (st.isFile()) {
        out.bytes += st.size;
      }
    };
    await walk(root, 0);
    return out;
  }

  /** `rm -rf -- path` over exec; only for resolved paths that are not a root. */
  async removeTree(p: string): Promise<void> {
    if (this.isRoot(p) || !p.startsWith('/') || p.split('/').filter(Boolean).length < 2) {
      throw new FsError(403, 'protected', 'Refusing to remove this path');
    }
    if (!insideAny(p, this.roots) && !this.isInTrash(p)) throw outsideRoots();
    const r = await this.ssh.exec(['rm', '-rf', '--', p], { timeoutMs: 10 * 60_000 });
    if (r.code !== 0)
      throw new FsError(500, 'io_error', 'Could not remove all files (permission denied?)');
  }

  /* ---------------------------------------------------------------- reading */

  async openForRead(input: unknown): Promise<{ path: string; st: Stats }> {
    const path = await this.resolve(input, 'follow');
    const sftp = await this.sftp();
    const st = await io(sftp.stat(path));
    if (!st.isFile()) throw new FsError(400, 'not_a_file', 'Not a regular file');
    return { path, st };
  }

  async readHead(path: string, n: number): Promise<Buffer> {
    const sftp = await this.sftp();
    const h = await io(sftp.open(path, 'r'));
    try {
      return await io(sftp.read(h, n, 0));
    } finally {
      await sftp.close(h).catch(() => undefined);
    }
  }

  async readAll(path: string, size: number): Promise<Buffer> {
    const sftp = await this.sftp();
    const h = await io(sftp.open(path, 'r'));
    try {
      const parts: Buffer[] = [];
      let pos = 0;
      while (pos < size) {
        const chunk = await io(sftp.read(h, Math.min(WRITE_CHUNK, size - pos), pos));
        if (chunk.length === 0) break;
        parts.push(chunk);
        pos += chunk.length;
      }
      return Buffer.concat(parts);
    } finally {
      await sftp.close(h).catch(() => undefined);
    }
  }

  async readText(input: unknown): Promise<TextResponse> {
    const { path, st } = await this.openForRead(input);
    if (st.size > this.cfg.maxEditBytes) {
      throw new FsError(
        413,
        'too_large',
        `File is larger than the ${this.cfg.maxEditBytes} byte edit limit`,
      );
    }
    const buf = await this.readAll(path, st.size);
    if (buf.includes(0)) throw new FsError(415, 'binary', 'This looks like a binary file');
    let content: string;
    try {
      content = new TextDecoder('utf-8', { fatal: true }).decode(buf);
    } catch {
      throw new FsError(415, 'binary', 'This file is not valid UTF-8 text');
    }
    return { content, etag: etagFor(st.size, st.mtime), size: st.size, mtime: st.mtime * 1000 };
  }

  /** Writes `data` to a new temp file next to `final`, then renames it into place. */
  private async writeAtomic(
    final: string,
    source: AsyncIterable<Buffer> | Iterable<Buffer>,
    o: {
      mode?: number;
      uid?: number;
      gid?: number;
      replace: boolean;
      maxBytes: number;
      expectBytes?: number;
      beforeRename?: () => Promise<void>;
    },
  ): Promise<number> {
    const sftp = await this.sftp();
    const tmp = posix.join(posix.dirname(final), partName(posix.basename(final)));
    let handle: Buffer | null = null;
    let total = 0;
    try {
      handle = await io(sftp.open(tmp, 'wx', o.mode ?? 0o644));
      const inflight: Promise<void>[] = [];
      for await (const chunk of source) {
        for (let off = 0; off < chunk.length; off += WRITE_CHUNK) {
          const piece = chunk.subarray(off, off + WRITE_CHUNK);
          const at = total;
          total += piece.length;
          if (total > o.maxBytes)
            throw new FsError(413, 'too_large', 'File is larger than allowed');
          inflight.push(io(sftp.write(handle, piece, at)));
          if (inflight.length >= WRITES_IN_FLIGHT) await inflight.shift();
        }
      }
      await Promise.all(inflight);
      if (o.expectBytes !== undefined && total !== o.expectBytes) {
        throw new FsError(400, 'incomplete', 'Upload was incomplete');
      }
      await sftp.fsync(handle);
      await io(sftp.close(handle));
      handle = null;
      if (o.mode !== undefined) await io(sftp.chmod(tmp, o.mode));
      if (o.uid !== undefined && o.gid !== undefined) {
        // Keeping ownership only works when it already is ours (no root); ignore failures.
        await sftp.chown(tmp, o.uid, o.gid).catch(() => undefined);
      }
      if (o.beforeRename) await o.beforeRename();
      if (o.replace) {
        try {
          await sftp.posixRename(tmp, final);
        } catch (err) {
          if ((err as Error).message?.includes('not supported')) {
            // No atomic replace: keep the original aside until the new file is in place.
            const old = posix.join(posix.dirname(final), `.${posix.basename(final)}.deck-old`);
            const moved = await sftp.rename(final, old).then(
              () => true,
              () => false,
            );
            try {
              await io(sftp.rename(tmp, final));
            } catch (e) {
              if (moved) await sftp.rename(old, final).catch(() => undefined);
              throw e;
            }
            if (moved) await sftp.unlink(old).catch(() => undefined);
          } else {
            throw mapSftpError(err);
          }
        }
      } else {
        try {
          await sftp.rename(tmp, final);
        } catch (err) {
          if (await sftp.exists(final).catch(() => false)) {
            throw new HttpError(409, 'exists', `"${posix.basename(final)}" already exists`);
          }
          throw mapSftpError(err);
        }
      }
      return total;
    } catch (err) {
      if (handle) await sftp.close(handle).catch(() => undefined);
      await sftp.unlink(tmp).catch(() => undefined);
      throw err;
    }
  }

  async writeText(
    input: unknown,
    content: string,
    ifMatch: string | undefined,
  ): Promise<{ etag: string; path: string }> {
    if (!ifMatch) throw new HttpError(428, 'precondition_required', 'If-Match header is required');
    const path = await this.resolve(input, 'follow');
    const sftp = await this.sftp();
    const st = await io(sftp.stat(path));
    if (!st.isFile()) throw new FsError(400, 'not_a_file', 'Not a regular file');
    const current = etagFor(st.size, st.mtime);
    if (ifMatch !== current) {
      throw new HttpError(412, 'conflict', 'The file changed on the server since you opened it', {
        etag: current,
      });
    }
    const data = Buffer.from(content, 'utf8');
    if (data.length > this.cfg.maxEditBytes)
      throw new FsError(413, 'too_large', 'Text is larger than the edit limit');
    if (data.includes(0)) throw new FsError(415, 'binary', 'Refusing to save NUL bytes');
    await this.writeAtomic(path, [data], {
      mode: st.mode & 0o7777,
      uid: st.uid,
      gid: st.gid,
      replace: true,
      maxBytes: this.cfg.maxEditBytes,
    });
    const after = await io(sftp.stat(path));
    return { etag: etagFor(after.size, after.mtime), path };
  }

  /** Streams an upload into `.<name>.deck-part-*`, then renames it into place. */
  async upload(
    dirIn: unknown,
    name: string,
    overwrite: boolean,
    body: Readable,
    declaredLength: number | undefined,
  ): Promise<{ path: string; bytes: number }> {
    const dir = await this.resolve(dirIn, 'follow');
    const sftp = await this.sftp();
    const st = await io(sftp.stat(dir));
    if (!st.isDirectory())
      throw new FsError(400, 'not_a_directory', 'Upload target is not a folder');
    const final = posix.join(dir, name);
    if (!insideAny(final, this.roots)) throw outsideRoots();
    if (declaredLength !== undefined && declaredLength > this.cfg.maxUploadBytes) {
      throw new FsError(413, 'too_large', 'File is larger than the upload limit');
    }
    const exists = await io(sftp.exists(final));
    if (exists && !overwrite) throw new HttpError(409, 'exists', `"${name}" already exists`);
    if (exists && (await io(sftp.lstat(final))).isDirectory()) {
      throw new HttpError(409, 'exists', `A folder named "${name}" already exists`);
    }
    const bytes = await this.writeAtomic(final, body as AsyncIterable<Buffer>, {
      replace: false,
      maxBytes: this.cfg.maxUploadBytes,
      expectBytes: declaredLength,
      // Replacing never destroys data: the previous file goes to the trash first.
      beforeRename:
        exists && this.trashMover ? async () => void (await this.trashMover!(final)) : undefined,
    });
    return { path: final, bytes };
  }

  /* ---------------------------------------------------------------- zip / search */

  /** Walks a folder for zipping: symlinks and special files are skipped (ADR-0006). */
  async zipPlan(input: unknown): Promise<{ root: string; entries: ZipPlanEntry[] }> {
    const root = await this.resolve(input, 'follow');
    const sftp = await this.sftp();
    const st = await io(sftp.stat(root));
    if (!st.isDirectory()) throw new FsError(400, 'not_a_directory', 'Not a folder');
    const entries: ZipPlanEntry[] = [];
    let bytes = 0;
    const walk = async (abs: string, rel: string, depth: number): Promise<void> => {
      if (depth > COPY_MAX_DEPTH) throw new FsError(413, 'too_deep', 'Folder tree is too deep');
      for (const e of await io(sftp.readdir(abs))) {
        const a = posix.join(abs, e.filename);
        const r = rel ? `${rel}/${e.filename}` : e.filename;
        if (e.attrs.isDirectory()) {
          entries.push({
            abs: a,
            rel: r,
            dir: true,
            size: 0,
            mtime: e.attrs.mtime,
            mode: e.attrs.mode & 0o7777,
          });
          await walk(a, r, depth + 1);
        } else if (e.attrs.isFile()) {
          bytes += e.attrs.size;
          entries.push({
            abs: a,
            rel: r,
            dir: false,
            size: e.attrs.size,
            mtime: e.attrs.mtime,
            mode: e.attrs.mode & 0o7777,
          });
        }
        if (entries.length > this.cfg.zipMaxEntries) {
          throw new FsError(
            413,
            'too_large',
            `Folder has more than ${this.cfg.zipMaxEntries} entries`,
          );
        }
        if (bytes > this.cfg.zipMaxBytes)
          throw new FsError(413, 'too_large', 'Folder is larger than the zip limit');
      }
    };
    await walk(root, '', 0);
    return { root, entries };
  }

  async search(dirIn: unknown, q: string): Promise<SearchResponse> {
    const dir = await this.resolve(dirIn, 'follow');
    const pattern = `*${q.replace(/[\\*?[\]]/g, (m) => `\\${m}`)}*`;
    const { channel } = await this.ssh.execStream([
      'timeout',
      '10',
      'find',
      dir,
      '-xdev',
      '-maxdepth',
      '8',
      '-iname',
      pattern,
      '-print0',
    ]);
    return new Promise((resolve) => {
      const results: string[] = [];
      let rest = '';
      let truncated = false;
      const timer = setTimeout(() => {
        truncated = true;
        channel.close();
      }, 12_000);
      channel.on('data', (d: Buffer) => {
        if (truncated) return;
        const parts = (rest + d.toString('utf8')).split('\0');
        rest = parts.pop() ?? '';
        for (const p of parts) {
          if (p && insideAny(p, this.roots) && p !== dir) results.push(p);
          if (results.length >= SEARCH_MAX_RESULTS) {
            truncated = true;
            channel.close();
            return;
          }
        }
      });
      channel.stderr.resume();
      channel.on('exit', (code: number | null) => {
        if (code === 124) truncated = true; // `timeout` fired
      });
      channel.on('close', () => {
        clearTimeout(timer);
        resolve({ results, truncated });
      });
    });
  }
}
