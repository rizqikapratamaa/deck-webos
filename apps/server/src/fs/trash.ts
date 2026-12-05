import { randomUUID } from 'node:crypto';
import { posix } from 'node:path';
import { z } from 'zod';
import { TRASH_SIDECAR_SUFFIX, type ConflictPolicy, type TrashItem } from '@deck/shared';
import { FsError, mapSftpError } from '../ssh/sftp.js';
import { HttpError } from '../http/errors.js';
import type { FileService } from './service.js';
import { typeOf } from './service.js';
import { insideAny, isInside, outsideRoots } from './paths.js';

/**
 * Trash (ADR-0007):
 *   <trash>/<yyyy-mm-dd>/<uuid>/<original-name>
 *   <trash>/<yyyy-mm-dd>/<uuid>.json   { id, name, originalPath, deletedAt, size, type }
 */

const zSidecar = z.object({
  id: z.string().uuid(),
  name: z.string().min(1),
  originalPath: z.string().startsWith('/'),
  deletedAt: z.string(),
  size: z.number(),
  type: z.enum(['file', 'dir', 'symlink', 'other']),
});

const DATE_DIR = /^\d{4}-\d{2}-\d{2}$/;
const MAX_ITEMS = 5000;

export function trashLayout(trashDir: string, id: string, name: string, when: Date) {
  const day = when.toISOString().slice(0, 10);
  const dayDir = posix.join(trashDir, day);
  const itemDir = posix.join(dayDir, id);
  return {
    day,
    dayDir,
    itemDir,
    item: posix.join(itemDir, name),
    sidecar: posix.join(dayDir, `${id}${TRASH_SIDECAR_SUFFIX}`),
  };
}

export class TrashService {
  constructor(
    private readonly files: FileService,
    private readonly now: () => number = Date.now,
  ) {
    files.trashMover = (p) => this.moveToTrash(p);
  }

  /** Moves an already-resolved (nofollow) path into the trash. */
  async moveToTrash(path: string): Promise<TrashItem> {
    const f = this.files;
    if (f.isRoot(path)) throw new FsError(403, 'protected', 'This folder cannot be deleted');
    if (f.isInTrash(path))
      throw new FsError(400, 'in_trash', 'Already in the trash: delete it permanently instead');
    if (isInside(f.trashDir, path))
      throw new FsError(403, 'protected', 'This folder contains the trash');
    const sftp = await f.sftp();
    const st = await sftp.lstat(path).catch((e: unknown) => {
      throw mapSftpError(e);
    });
    const id = randomUUID();
    const when = new Date(this.now());
    const name = posix.basename(path);
    const L = trashLayout(f.trashDir, id, name, when);
    await f.mkdirp(L.itemDir, 0o700);
    const type = typeOf(st);
    const meta: TrashItem = {
      id,
      name,
      originalPath: path,
      deletedAt: when.toISOString(),
      size: st.size,
      type,
    };
    try {
      await f.moveResolved(path, L.item);
    } catch (err) {
      await sftp.rmdir(L.itemDir).catch(() => undefined);
      throw err;
    }
    await this.writeSidecar(L.sidecar, meta);
    return meta;
  }

  private async writeSidecar(p: string, meta: TrashItem) {
    const sftp = await this.files.sftp();
    const h = await sftp.open(p, 'w', 0o600);
    try {
      await sftp.write(h, Buffer.from(JSON.stringify(meta)), 0);
    } finally {
      await sftp.close(h);
    }
  }

  private async readSidecar(p: string): Promise<TrashItem | null> {
    try {
      const buf = await this.files.readAll(p, 16 * 1024);
      const parsed = zSidecar.safeParse(JSON.parse(buf.toString('utf8')));
      return parsed.success ? parsed.data : null;
    } catch {
      return null;
    }
  }

  async list(): Promise<TrashItem[]> {
    const sftp = await this.files.sftp();
    const out: TrashItem[] = [];
    const days = (await sftp.readdir(this.files.trashDir).catch(() => []))
      .filter((d) => DATE_DIR.test(d.filename) && d.attrs.isDirectory())
      .sort((a, b) => b.filename.localeCompare(a.filename));
    for (const d of days) {
      const dayDir = posix.join(this.files.trashDir, d.filename);
      for (const e of await sftp.readdir(dayDir).catch(() => [])) {
        if (!e.filename.endsWith(TRASH_SIDECAR_SUFFIX)) continue;
        const meta = await this.readSidecar(posix.join(dayDir, e.filename));
        if (meta) out.push(meta);
        if (out.length >= MAX_ITEMS) break;
      }
    }
    return out.sort((a, b) => b.deletedAt.localeCompare(a.deletedAt));
  }

  /** Finds an item by id (ids are server-generated UUIDs, validated by zod). */
  async locate(
    id: string,
  ): Promise<{ meta: TrashItem; itemDir: string; item: string; sidecar: string }> {
    const sftp = await this.files.sftp();
    for (const d of await sftp.readdir(this.files.trashDir).catch(() => [])) {
      if (!DATE_DIR.test(d.filename)) continue;
      const dayDir = posix.join(this.files.trashDir, d.filename);
      const sidecar = posix.join(dayDir, `${id}${TRASH_SIDECAR_SUFFIX}`);
      if (!(await sftp.exists(sidecar).catch(() => false))) continue;
      const meta = await this.readSidecar(sidecar);
      if (!meta || meta.id !== id) break;
      const itemDir = posix.join(dayDir, id);
      return { meta, itemDir, item: posix.join(itemDir, meta.name), sidecar };
    }
    throw new FsError(404, 'not_found', 'No such item in the trash');
  }

  /** Destination for a restore (validated against the roots); caller checks sudo. */
  async restoreTarget(id: string): Promise<string> {
    const { meta } = await this.locate(id);
    if (!insideAny(meta.originalPath, this.files.roots)) throw outsideRoots();
    return meta.originalPath;
  }

  async restore(
    id: string,
    policy: ConflictPolicy,
  ): Promise<{ meta: TrashItem; restoredTo: string }> {
    const loc = await this.locate(id);
    const f = this.files;
    const parent = posix.dirname(loc.meta.originalPath);
    if (!insideAny(parent, f.roots) && !f.roots.includes(loc.meta.originalPath))
      throw outsideRoots();
    await f.mkdirp(parent);
    const dest = await f.resolve(loc.meta.originalPath, 'nofollow');
    let target: string;
    try {
      target = await f.target(dest, policy);
    } catch (err) {
      if (err instanceof HttpError && err.status === 409) {
        throw new HttpError(
          409,
          'exists',
          `"${loc.meta.name}" already exists at its original place`,
        );
      }
      throw err;
    }
    await f.moveResolved(loc.item, target);
    const sftp = await f.sftp();
    await sftp.rmdir(loc.itemDir).catch(() => undefined);
    await sftp.unlink(loc.sidecar).catch(() => undefined);
    return { meta: loc.meta, restoredTo: target };
  }

  async deleteForever(id: string): Promise<TrashItem> {
    const loc = await this.locate(id);
    await this.files.removeTree(loc.itemDir);
    const sftp = await this.files.sftp();
    await sftp.unlink(loc.sidecar).catch(() => undefined);
    return loc.meta;
  }

  async empty(): Promise<number> {
    const items = await this.list();
    const sftp = await this.files.sftp();
    for (const d of await sftp.readdir(this.files.trashDir).catch(() => [])) {
      if (DATE_DIR.test(d.filename))
        await this.files.removeTree(posix.join(this.files.trashDir, d.filename));
    }
    return items.length;
  }
}
