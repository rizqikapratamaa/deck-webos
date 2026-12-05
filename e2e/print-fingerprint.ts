/** Prints the fake host's SSH host key fingerprint (creates the test keys if needed). */
import { ensureKeys } from './stack.js';

console.log(`SHA256:${ensureKeys().hostKeySha256}`);
