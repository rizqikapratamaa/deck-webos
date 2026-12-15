import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import {
  DOCKER_LOG_TAILS,
  type DockerContainer,
  type DockerLogs,
  type DockerStat,
} from '@deck/shared';
import { auditReq, type Services } from '../http/app.js';
import { HttpError } from '../http/errors.js';
import type { ExecResult } from '../ssh/connection.js';
import { CONTAINER_ID, parseContainers, parseStats, PS_FORMAT, STATS_FORMAT } from './parsers.js';

const MiB = 1024 * 1024;

const zLogsQuery = z.object({
  id: z.string().regex(CONTAINER_ID, 'id must be a full container id'),
  tail: z.coerce
    .number()
    .int()
    .refine((n) => (DOCKER_LOG_TAILS as readonly number[]).includes(n), 'unsupported tail')
    .default(500),
});

/** Maps a failed docker run to an HTTP error; the CLI's message goes to the user, not the logs. */
export function failed(r: ExecResult, out: string): HttpError {
  if (r.code === 127)
    return new HttpError(
      503,
      'docker_unavailable',
      'The docker CLI is not available on the server.',
    );
  const msg = (out || r.stderr.toString('utf8')).trim().split('\n').pop()?.slice(0, 300);
  if (msg && /No such container/i.test(msg))
    return new HttpError(404, 'not_found', 'That container no longer exists.');
  return new HttpError(502, 'docker_failed', msg || 'docker failed.');
}

/** Read-only Docker view over the SSH channel (ADR-0100): list, stats, logs. Nothing changes containers. */
export function dockerRoutes(s: Services): FastifyPluginAsync {
  return async (app) => {
    app.get('/api/docker/containers', async (): Promise<DockerContainer[]> => {
      const r = await s.ssh.exec(['docker', 'ps', '-a', '--no-trunc', '--format', PS_FORMAT], {
        timeoutMs: 15_000,
        maxBytes: 4 * MiB,
      });
      if (r.code !== 0) throw failed(r, '');
      return parseContainers(r.stdout.toString('utf8'));
    });

    app.get('/api/docker/stats', async (): Promise<DockerStat[]> => {
      const r = await s.ssh.exec(
        ['docker', 'stats', '--no-stream', '--no-trunc', '--format', STATS_FORMAT],
        { timeoutMs: 20_000, maxBytes: 1 * MiB },
      );
      if (r.code !== 0) throw failed(r, '');
      return parseStats(r.stdout.toString('utf8'));
    });

    app.get('/api/docker/logs', async (req): Promise<DockerLogs> => {
      const q = zLogsQuery.parse(req.query);
      // stdout and stderr in one stream, in order; id and tail are positional arguments.
      const r = await s.ssh.exec(
        [
          'sh',
          '-c',
          'exec docker logs --timestamps --tail "$1" "$2" 2>&1',
          'sh',
          String(q.tail),
          q.id,
        ],
        { timeoutMs: 20_000, maxBytes: 2 * MiB },
      );
      const text = r.stdout.toString('utf8');
      if (r.code !== 0 && !r.truncated) throw failed(r, text);
      auditReq(s, req, { action: 'docker.logs', target: q.id, detail: { tail: q.tail } });
      return { text, truncated: r.truncated };
    });
  };
}
