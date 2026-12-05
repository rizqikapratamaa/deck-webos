import type { Stats } from 'ssh2';
import type { OpenMode, SFTPWrapper } from 'ssh2';

/**
 * Promise wrappers over ssh2's callback SFTP API, plus error mapping (ADR-0003, ADR-0006).
 * SFTP status codes: 2 NO_SUCH_FILE, 3 PERMISSION_DENIED, 4 FAILURE, 8 OP_UNSUPPORTED.
 */

export class FsError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

export function mapSftpError(err: unknown): FsError {
  if (err instanceof FsError) return err;
  const code = (err as { code?: unknown })?.code;
  switch (code) {
    case 2:
    case 'ENOENT':
      return new FsError(404, 'not_found', 'No such file or directory');
    case 3:
    case 'EACCES':
    case 'EPERM':
      return new FsError(403, 'permission_denied', 'Permission denied on the server');
    case 8:
      return new FsError(501, 'unsupported', 'Operation not supported by the server');
    default:
      return new FsError(500, 'io_error', 'File operation failed');
  }
}

export interface Sftp {
  raw: SFTPWrapper;
  realpath(p: string): Promise<string>;
  lstat(p: string): Promise<Stats>;
  stat(p: string): Promise<Stats>;
  readdir(p: string): Promise<{ filename: string; longname: string; attrs: Stats }[]>;
  readlink(p: string): Promise<string>;
  mkdir(p: string, mode?: number): Promise<void>;
  rmdir(p: string): Promise<void>;
  unlink(p: string): Promise<void>;
  rename(from: string, to: string): Promise<void>;
  /** Atomic rename that replaces an existing target (posix-rename@openssh.com). */
  posixRename(from: string, to: string): Promise<void>;
  symlink(target: string, linkPath: string): Promise<void>;
  chmod(p: string, mode: number): Promise<void>;
  chown(p: string, uid: number, gid: number): Promise<void>;
  open(p: string, flags: OpenMode, mode?: number): Promise<Buffer>;
  close(h: Buffer): Promise<void>;
  write(h: Buffer, data: Buffer, position: number): Promise<void>;
  read(h: Buffer, len: number, position: number): Promise<Buffer>;
  fsync(h: Buffer): Promise<boolean>;
  exists(p: string): Promise<boolean>;
}

function cb<T>(fn: (done: (err: unknown, v?: T) => void) => void): Promise<T> {
  return new Promise((resolve, reject) => fn((err, v) => (err ? reject(err) : resolve(v as T))));
}

export function wrapSftp(s: SFTPWrapper): Sftp {
  const api: Sftp = {
    raw: s,
    realpath: (p) => cb((d) => s.realpath(p, d)),
    lstat: (p) => cb((d) => s.lstat(p, d)),
    stat: (p) => cb((d) => s.stat(p, d)),
    readdir: (p) =>
      cb<{ filename: string; longname: string; attrs: Stats }[]>((d) =>
        s.readdir(p, (err, list) =>
          d(
            err,
            list?.map((e) => ({ filename: e.filename, longname: e.longname, attrs: e.attrs })),
          ),
        ),
      ),
    readlink: (p) => cb((d) => s.readlink(p, d)),
    mkdir: (p, mode) => cb((d) => (mode === undefined ? s.mkdir(p, d) : s.mkdir(p, { mode }, d))),
    rmdir: (p) => cb((d) => s.rmdir(p, d)),
    unlink: (p) => cb((d) => s.unlink(p, d)),
    rename: (from, to) => cb((d) => s.rename(from, to, d)),
    posixRename: (from, to) => cb((d) => s.ext_openssh_rename(from, to, d)),
    // ssh2 swaps the arguments itself for OpenSSH servers (lib/protocol/SFTP.js symlink()).
    symlink: (target, linkPath) => cb((d) => s.symlink(target, linkPath, d)),
    chmod: (p, mode) => cb((d) => s.chmod(p, mode, d)),
    chown: (p, uid, gid) => cb((d) => s.chown(p, uid, gid, d)),
    open: (p, flags, mode) =>
      cb((d) => (mode === undefined ? s.open(p, flags, d) : s.open(p, flags, { mode }, d))),
    close: (h) => cb((d) => s.close(h, d)),
    write: async (h, data, position) => {
      await cb((d) => s.write(h, data, 0, data.length, position, d));
    },
    read: (h, len, position) =>
      new Promise((resolve, reject) => {
        const buf = Buffer.alloc(len);
        s.read(h, buf, 0, len, position, (err, bytesRead) => {
          if (err) {
            // EOF is reported as an error with code 1 by some servers.
            if ((err as { code?: unknown }).code === 1) return resolve(Buffer.alloc(0));
            return reject(err);
          }
          resolve(buf.subarray(0, bytesRead));
        });
      }),
    fsync: (h) =>
      new Promise((resolve) => {
        try {
          s.ext_openssh_fsync(h, (err) => resolve(!err));
        } catch {
          resolve(false); // server lacks fsync@openssh.com
        }
      }),
    exists: async (p) => {
      try {
        await api.lstat(p);
        return true;
      } catch (err) {
        if ((err as { code?: unknown }).code === 2) return false;
        throw err;
      }
    },
  };
  return api;
}
