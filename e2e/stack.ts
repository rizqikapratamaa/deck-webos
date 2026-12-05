/**
 * Test stack helper (ADR-0015): generates throwaway SSH keys with ssh2 (no ssh-keygen
 * needed), starts the fake host with Docker Compose and returns connection settings.
 * Used by the integration tests, the Playwright global setup and `npm run dev`.
 */
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import ssh2 from 'ssh2';

export const ROOT = fileURLToPath(new URL('..', import.meta.url));
const KEYS = `${ROOT}.deck-test/keys/`;
const COMPOSE = `${ROOT}e2e/docker-compose.yml`;

export interface StackInfo {
  host: string;
  port: number;
  user: string;
  keyFile: string;
  hostKeySha256: string;
}

export function dockerAvailable(): boolean {
  const r = spawnSync('docker', ['info', '--format', '{{.ServerVersion}}'], {
    stdio: 'ignore',
    timeout: 15_000,
  });
  return r.status === 0;
}

function fingerprint(pubLine: string): string {
  const blob = Buffer.from(pubLine.trim().split(/\s+/)[1]!, 'base64');
  return createHash('sha256').update(blob).digest('base64').replace(/=+$/, '');
}

export function ensureKeys(): { keyFile: string; hostKeySha256: string } {
  mkdirSync(KEYS, { recursive: true, mode: 0o700 });
  if (!existsSync(`${KEYS}client_ed25519`)) {
    const client = ssh2.utils.generateKeyPairSync('ed25519', { comment: 'deck-test' });
    const host = ssh2.utils.generateKeyPairSync('ed25519', { comment: 'deck-test-host' });
    writeFileSync(`${KEYS}client_ed25519`, client.private, { mode: 0o600 });
    // Same options as production (docs/DEPLOY.md), minus from= (Docker port mapping).
    writeFileSync(`${KEYS}authorized_keys`, `restrict,pty ${client.public}\n`, { mode: 0o644 });
    writeFileSync(`${KEYS}host_ed25519`, host.private, { mode: 0o644 });
    writeFileSync(`${KEYS}host_ed25519.pub`, `${host.public}\n`, { mode: 0o644 });
  }
  return {
    keyFile: `${KEYS}client_ed25519`,
    hostKeySha256: fingerprint(readFileSync(`${KEYS}host_ed25519.pub`, 'utf8')),
  };
}

export function startStack(opts: { fresh?: boolean } = {}): StackInfo {
  const keys = ensureKeys();
  const port = Number(process.env.DECK_FAKEHOST_PORT ?? 2222);
  const args = ['compose', '-f', COMPOSE, 'up', '-d', '--build', '--wait'];
  if (opts.fresh) args.push('--force-recreate');
  execFileSync('docker', args, {
    stdio: ['ignore', 'ignore', 'inherit'],
    env: { ...process.env, DECK_FAKEHOST_PORT: String(port) },
  });
  return { host: '127.0.0.1', port, user: 'deck', ...keys };
}

export function stopStack(): void {
  spawnSync('docker', ['compose', '-f', COMPOSE, 'down', '-t', '1'], { stdio: 'ignore' });
}
