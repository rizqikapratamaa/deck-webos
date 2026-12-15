import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import { CLEANUP_TARGETS, type CleanupResult, type CleanupState } from '@deck/shared';
import { auditReq, requireSudo, type Services } from '../http/app.js';
import { HttpError } from '../http/errors.js';
import { failed } from '../docker/routes.js';

const MiB = 1024 * 1024;

/** One row of `docker system df`; sizes stay as Docker prints them ("8.426GB (81%)"). */
const DF_FORMAT =
  '{"type":{{json .Type}},"size":{{json .Size}},"reclaimable":{{json .Reclaimable}}}';
const zDfRow = z.object({
  type: z.string().max(64),
  size: z.string().max(64),
  reclaimable: z.string().max(64),
});

/** What each target runs; constant argv, nothing from the request reaches the host. */
const PRUNE: Record<(typeof CLEANUP_TARGETS)[number], string[]> = {
  images: ['docker', 'image', 'prune', '--all', '--force'],
  'build-cache': ['docker', 'builder', 'prune', '--all', '--force'],
};

export function parseDockerDf(out: string): CleanupState['docker'] {
  return out.split('\n').flatMap((line) => {
    try {
      const r = zDfRow.safeParse(JSON.parse(line));
      return r.success ? [r.data] : [];
    } catch {
      return [];
    }
  });
}

/** `df -Pk /` (POSIX): a header, then filesystem, size, used, available in KiB. */
export function parseRootDf(out: string): CleanupState['disk'] {
  const [size, used, avail] = (out.trim().split('\n')[1] ?? '')
    .trim()
    .split(/\s+/)
    .slice(1, 4)
    .map((n) => Number(n) * 1024);
  if (![size, used, avail].every((n) => Number.isSafeInteger(n)))
    throw new HttpError(502, 'df_failed', 'Could not read the disk size.');
  return { size: size!, used: used!, avail: avail! };
}

/** "Total reclaimed space: 8.4GB" (images) or "Total:\t11.86GB" (build cache); "0B" if absent. */
export function parseReclaimed(out: string): string {
  const m = [...out.matchAll(/^Total(?: reclaimed space)?:\s*(\S{1,32})\s*$/gm)].pop();
  return m?.[1] ?? '0B';
}

/** Cleanup app (ADR-0024): what Docker can free on the host, and pruning it in sudo mode. */
export function cleanupRoutes(s: Services): FastifyPluginAsync {
  return async (app) => {
    app.get('/api/cleanup', async (): Promise<CleanupState> => {
      const [df, docker] = await Promise.all([
        s.ssh.exec(['df', '-Pk', '/'], { timeoutMs: 15_000 }),
        s.ssh.exec(['docker', 'system', 'df', '--format', DF_FORMAT], {
          timeoutMs: 60_000,
          maxBytes: 1 * MiB,
        }),
      ]);
      if (docker.code !== 0) throw failed(docker, '');
      return {
        disk: parseRootDf(df.stdout.toString('utf8')),
        docker: parseDockerDf(docker.stdout.toString('utf8')),
      };
    });

    app.post('/api/cleanup/:target', async (req): Promise<CleanupResult> => {
      const { target } = z.object({ target: z.enum(CLEANUP_TARGETS) }).parse(req.params);
      requireSudo(req, s);
      // Pruning gigabytes can take minutes; Docker finishes it even if this request gives up.
      const r = await s.ssh.exec(PRUNE[target], { timeoutMs: 600_000, maxBytes: 4 * MiB });
      const out = r.stdout.toString('utf8');
      if (r.code !== 0) {
        auditReq(s, req, { action: `cleanup.${target}`, result: 'fail' });
        throw failed(r, out);
      }
      const reclaimed = parseReclaimed(out);
      auditReq(s, req, { action: `cleanup.${target}`, detail: { reclaimed } });
      return { reclaimed };
    });
  };
}
