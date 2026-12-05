/**
 * `npm run dev` (ADR-0015): fake SSH host in Docker, the API server in watch mode against
 * it with DEV_AUTH (no Authelia needed), and Vite with hot reload on http://localhost:5173.
 * Development only: DEV_AUTH is refused by the server outside NODE_ENV=development.
 */
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { dockerAvailable, ROOT, startStack, stopStack } from '../e2e/stack.js';

// Local development password for the fake setup only (also in docs/TESTING.md).
const DEV_PASSWORD = 'deck-dev-password';
const DATA_DIR = `${ROOT}.deck-dev`;

if (!dockerAvailable()) {
  console.error('Docker is not running: `npm run dev` needs it for the fake SSH host.');
  process.exit(1);
}

console.log('starting fake host…');
const stack = startStack();
mkdirSync(DATA_DIR, { recursive: true, mode: 0o700 });

const env = {
  ...process.env,
  NODE_ENV: 'development',
  DEV_AUTH: 'qika',
  ALLOWED_USERS: 'qika',
  COOKIE_SECURE: 'false',
  ORIGIN: 'http://localhost:5173',
  HOST: '127.0.0.1',
  PORT: '3000',
  DATA_DIR,
  STATIC_DIR: `${ROOT}apps/web/dist-none`,
  LOG_LEVEL: process.env.LOG_LEVEL ?? 'info',
  SSH_HOST: stack.host,
  SSH_PORT: String(stack.port),
  SSH_USER: stack.user,
  SSH_KEY_FILE: stack.keyFile,
  SSH_HOST_KEY_SHA256: stack.hostKeySha256,
  FS_ROOTS: '~,/srv/shared',
  SAFE_WRITE_ROOTS: '~',
};

const run = (args: string[], input?: string) =>
  spawnSync('npx', args, {
    cwd: ROOT,
    env,
    input,
    stdio: [input ? 'pipe' : 'ignore', 'inherit', 'inherit'],
  });

if (run(['tsc', '-b', 'packages/shared']).status !== 0) process.exit(1);
if (
  run(['tsx', 'apps/server/src/cli.ts', 'user:set-password', 'qika'], `${DEV_PASSWORD}\n`)
    .status !== 0
)
  process.exit(1);

const children: ChildProcess[] = [
  spawn('npx', ['tsx', 'watch', '--clear-screen=false', 'apps/server/src/index.ts'], {
    cwd: ROOT,
    env,
    stdio: 'inherit',
  }),
  spawn('npx', ['vite'], {
    cwd: `${ROOT}apps/web`,
    env: { ...process.env, DECK_API: 'http://127.0.0.1:3000' },
    stdio: 'inherit',
  }),
];

console.log(`\nDeck dev: http://localhost:5173  (user qika, password ${DEV_PASSWORD})\n`);

let stopping = false;
const stop = () => {
  if (stopping) return;
  stopping = true;
  for (const c of children) c.kill('SIGTERM');
  if (!process.env.DECK_KEEP_STACK) stopStack();
  process.exit(0);
};
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
for (const c of children) c.on('exit', stop);
