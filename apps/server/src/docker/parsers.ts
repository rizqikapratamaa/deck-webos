import { z } from 'zod';
import type { DockerContainer, DockerStat } from '@deck/shared';

/**
 * Read-only Docker view (ADR-0100). The host's docker CLI prints one JSON object per line in
 * these constant formats; values come from `{{json}}`, so names and labels stay quoted.
 */
export const PS_FORMAT =
  '{"id":{{json .ID}},"name":{{json .Names}},"image":{{json .Image}},"state":{{json .State}},' +
  '"status":{{json .Status}},"ports":{{json .Ports}},"created":{{json .CreatedAt}},' +
  '"project":{{json (.Label "com.docker.compose.project")}}}';

export const STATS_FORMAT =
  '{"id":{{json .ID}},"cpu":{{json .CPUPerc}},"mem":{{json .MemUsage}},"memPerc":{{json .MemPerc}}}';

/** Full container id as `docker ps --no-trunc` prints it; the only id the logs route accepts. */
export const CONTAINER_ID = /^[0-9a-f]{64}$/;

const zContainer = z.object({
  id: z.string().regex(CONTAINER_ID),
  name: z.string().max(256),
  image: z.string().max(512),
  state: z.string().max(32),
  status: z.string().max(256),
  ports: z.string().max(4096),
  created: z.string().max(64),
  project: z.string().max(256),
});

const zStat = z.object({
  id: z.string().regex(CONTAINER_ID),
  cpu: z.string().max(32),
  mem: z.string().max(64),
  memPerc: z.string().max(32),
});

/** One JSON object per line; lines that do not parse or match are skipped. */
function lines<T>(text: string, schema: z.ZodType<T>): T[] {
  const out: T[] = [];
  for (const line of text.split('\n')) {
    if (!line.trim()) continue;
    try {
      const r = schema.safeParse(JSON.parse(line));
      if (r.success) out.push(r.data);
    } catch {
      // not JSON: skip
    }
  }
  return out;
}

/** Containers, compose projects first (alphabetical), then by name. */
export function parseContainers(text: string): DockerContainer[] {
  return lines(text, zContainer).sort(
    (a, b) =>
      Number(!a.project) - Number(!b.project) ||
      a.project.localeCompare(b.project) ||
      a.name.localeCompare(b.name),
  );
}

export function parseStats(text: string): DockerStat[] {
  return lines(text, zStat);
}
