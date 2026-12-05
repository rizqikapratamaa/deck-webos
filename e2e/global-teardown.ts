import { existsSync, readFileSync, rmSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { PID_FILE } from './env.js';
import { stopStack } from './stack.js';

export default async function globalTeardown() {
  const file = fileURLToPath(PID_FILE);
  if (existsSync(file)) {
    const [pid, dataDir] = readFileSync(file, 'utf8').split('\n');
    try {
      process.kill(Number(pid), 'SIGTERM');
    } catch {
      /* already gone */
    }
    if (dataDir) rmSync(dataDir, { recursive: true, force: true });
    rmSync(file);
  }
  if (!process.env.DECK_KEEP_STACK) stopStack();
}
