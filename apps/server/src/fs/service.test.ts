import { describe, expect, it } from 'vitest';
import { FileService } from './service.js';

/** In-memory SFTP without posix-rename; `failTmpRename` breaks the final rename. */
function fakeSftp(files: Map<string, string>, failTmpRename = false) {
  const open = new Map<string, string>();
  return {
    open: async (p: string) => (open.set(p, ''), Buffer.from(p)),
    write: async (h: Buffer, d: Buffer) => void open.set(h.toString(), open.get(h.toString())! + d),
    fsync: async () => undefined,
    close: async (h: Buffer) => void files.set(h.toString(), open.get(h.toString())!),
    chmod: async () => undefined,
    chown: async () => undefined,
    posixRename: async () => {
      throw new Error('Operation not supported');
    },
    rename: async (a: string, b: string) => {
      if (!files.has(a) || files.has(b) || (failTmpRename && a.includes('deck-part')))
        throw new Error('rename failed');
      files.set(b, files.get(a)!);
      files.delete(a);
    },
    unlink: async (p: string) => void files.delete(p),
    exists: async (p: string) => files.has(p),
  };
}

function save(files: Map<string, string>, failTmpRename = false) {
  const sftp = fakeSftp(files, failTmpRename);
  const svc = new FileService({} as never, { sftp: async () => sftp } as never, {} as never);
  // writeAtomic is private; this drives its replace path directly.
  return (
    svc as unknown as {
      writeAtomic: (f: string, s: Buffer[], o: object) => Promise<number>;
    }
  ).writeAtomic('/h/a.txt', [Buffer.from('new')], { replace: true, maxBytes: 100 });
}

describe('atomic replace without posix-rename', () => {
  it('replaces the file and leaves nothing behind', async () => {
    const files = new Map([['/h/a.txt', 'old']]);
    await save(files);
    expect([...files]).toEqual([['/h/a.txt', 'new']]);
  });

  it('keeps the original when the final rename fails', async () => {
    const files = new Map([['/h/a.txt', 'old']]);
    await expect(save(files, true)).rejects.toThrow();
    expect([...files]).toEqual([['/h/a.txt', 'old']]);
  });
});
