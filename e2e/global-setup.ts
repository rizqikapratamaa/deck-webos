/**
 * Starts the fake host and the built Deck server (NODE_ENV=development + DEV_AUTH, so no
 * Authelia is needed) and sets the Deck password; each test signs in on its own
 * (fixtures.ts). Requires `npm run build` first.
 */
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, openSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { BASE_URL, PASSWORD, PID_FILE, PORT, USER } from './env.js';
import { dockerAvailable, ROOT, startStack } from './stack.js';

export default async function globalSetup() {
  if (!dockerAvailable()) throw new Error('E2E needs Docker for the fake SSH host.');
  if (!existsSync(join(ROOT, 'apps/web/dist/index.html')))
    throw new Error('Run `npm run build` before the E2E suite.');
  const stack = startStack({ fresh: true });
  const dataDir = mkdtempSync(join(tmpdir(), 'deck-e2e-'));
  const env = {
    ...process.env,
    NODE_ENV: 'development',
    DEV_AUTH: USER,
    ALLOWED_USERS: USER,
    COOKIE_SECURE: 'false',
    ORIGIN: BASE_URL,
    HOST: '127.0.0.1',
    PORT: String(PORT),
    DATA_DIR: dataDir,
    LOG_LEVEL: 'warn',
    SESSION_IDLE_MINUTES: '120',
    SSH_HOST: stack.host,
    SSH_PORT: String(stack.port),
    SSH_USER: stack.user,
    SSH_KEY_FILE: stack.keyFile,
    SSH_HOST_KEY_SHA256: stack.hostKeySha256,
    FS_ROOTS: '~,/srv/shared',
    SAFE_WRITE_ROOTS: '~',
  };
  const cli = spawnSync('node', ['apps/server/dist/cli.js', 'user:set-password', USER], {
    cwd: ROOT,
    env,
    input: `${PASSWORD}\n`,
    encoding: 'utf8',
  });
  if (cli.status !== 0) throw new Error(`set-password failed: ${cli.stderr}`);

  const log = openSync(join(ROOT, '.deck-test/e2e-server.log'), 'w');
  const server = spawn('node', ['apps/server/dist/index.js'], {
    cwd: ROOT,
    env,
    stdio: ['ignore', log, log],
    detached: true,
  });
  server.unref();
  writeFileSync(PID_FILE, `${server.pid}\n${dataDir}\n`);

  const deadline = Date.now() + 60_000;
  for (;;) {
    const ok = await fetch(`${BASE_URL}/api/auth/state`, { headers: { 'x-deck': '1' } })
      .then(async (r) => r.ok && ((await r.json()) as { ssh: string }).ssh === 'connected')
      .catch(() => false);
    if (ok) break;
    if (Date.now() > deadline) throw new Error('Deck did not start; see .deck-test/e2e-server.log');
    await new Promise((r) => setTimeout(r, 500));
  }

  rmSync(join(ROOT, 'test-results'), { recursive: true, force: true });
}
