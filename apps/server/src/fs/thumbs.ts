import { createHash } from 'node:crypto';
import {
  mkdir,
  readdir,
  readFile,
  rename,
  stat,
  unlink,
  utimes,
  writeFile,
} from 'node:fs/promises';
import { join } from 'node:path';
import sharp from 'sharp';
import { extName, THUMB_MAX_SOURCE_BYTES } from '@deck/shared';
import { Semaphore } from '../ssh/connection.js';
import type { Log } from '../log.js';
import type { FileService } from './service.js';
import { magicMatches, mimeFor } from './mime.js';

/**
 * Thumbnails (ADR-0018): sharp, WebP output, disk cache keyed by sha256(path|mtime|size|thumb),
 * LRU eviction by file mtime (touched on hit), concurrency 2, per-request timeout.
 */

sharp.cache(false);
sharp.concurrency(1);

const RASTER = new Set(['jpg', 'jpeg', 'png', 'gif', 'webp', 'avif', 'bmp']);
const LIMIT_INPUT_PIXELS = 100_000_000;
const TIMEOUT_SECONDS = 15;

export class ThumbService {
  private sem = new Semaphore(2);
  private dir: string;
  private evicting = false;

  constructor(
    private readonly files: FileService,
    dataDir: string,
    private readonly maxBytes: number,
    private readonly log: Log,
  ) {
    this.dir = join(dataDir, 'thumbs');
  }

  static supported(name: string): boolean {
    return RASTER.has(extName(name));
  }

  /** Returns WebP bytes, or null when no thumbnail can be made (caller answers 204). */
  async get(input: unknown, size: number): Promise<Buffer | null> {
    const { path, st } = await this.files.openForRead(input);
    if (!ThumbService.supported(path) || st.size > THUMB_MAX_SOURCE_BYTES || st.size === 0)
      return null;
    const key = createHash('sha256').update(`${path}|${st.mtime}|${st.size}|${size}`).digest('hex');
    const file = join(this.dir, `${key}.webp`);
    try {
      const buf = await readFile(file);
      const now = new Date();
      await utimes(file, now, now).catch(() => undefined);
      return buf;
    } catch {
      /* cache miss */
    }
    const release = await this.sem.acquire();
    try {
      const src = await this.files.readAll(path, st.size);
      if (!magicMatches(mimeFor(path).type, src)) return null;
      const out = await sharp(src, {
        limitInputPixels: LIMIT_INPUT_PIXELS,
        failOn: 'error',
        animated: false,
      })
        .timeout({ seconds: TIMEOUT_SECONDS })
        .rotate()
        .resize(size, size, { fit: 'inside', withoutEnlargement: true })
        .webp({ quality: 75 })
        .toBuffer();
      await mkdir(this.dir, { recursive: true, mode: 0o700 });
      const tmp = `${file}.${process.pid}.tmp`;
      await writeFile(tmp, out, { mode: 0o600 });
      await rename(tmp, file);
      void this.evict();
      return out;
    } catch (err) {
      this.log.warn({ msg: (err as Error).message }, 'thumbnail failed');
      return null;
    } finally {
      release();
    }
  }

  /** Drops least-recently-used thumbnails until the cache fits THUMB_CACHE_MB. */
  async evict(): Promise<void> {
    if (this.evicting) return;
    this.evicting = true;
    try {
      const names = await readdir(this.dir).catch(() => []);
      const items = (
        await Promise.all(
          names
            .filter((n) => n.endsWith('.webp'))
            .map(async (n) => {
              const s = await stat(join(this.dir, n)).catch(() => null);
              return s ? { n, size: s.size, at: s.mtimeMs } : null;
            }),
        )
      ).filter((x): x is { n: string; size: number; at: number } => !!x);
      let total = items.reduce((a, b) => a + b.size, 0);
      items.sort((a, b) => a.at - b.at);
      for (const it of items) {
        if (total <= this.maxBytes) break;
        await unlink(join(this.dir, it.n)).catch(() => undefined);
        total -= it.size;
      }
    } finally {
      this.evicting = false;
    }
  }
}
