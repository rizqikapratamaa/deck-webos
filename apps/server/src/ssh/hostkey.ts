import { createHash, timingSafeEqual } from 'node:crypto';

/**
 * Host key pinning (ADR-0003). ssh2 calls `hostVerifier(key)` with the raw host key blob
 * when `hostHash` is not set (node_modules/ssh2/lib/client.js, hostVerifier wrapper).
 * OpenSSH prints `SHA256:` + unpadded base64 of sha256(blob); we compute the same.
 */
export function fingerprintSha256(keyBlob: Buffer): string {
  return createHash('sha256').update(keyBlob).digest('base64').replace(/=+$/, '');
}

export function normalizeFingerprint(fp: string): string {
  return fp
    .trim()
    .replace(/^SHA256:/, '')
    .replace(/=+$/, '');
}

export function fingerprintMatches(keyBlob: Buffer, expected: string): boolean {
  const a = Buffer.from(fingerprintSha256(keyBlob));
  const b = Buffer.from(normalizeFingerprint(expected));
  return a.length === b.length && timingSafeEqual(a, b);
}

/** Key blob from an OpenSSH public key line (`ssh-ed25519 AAAA... comment`). */
export function blobFromPublicKeyLine(line: string): Buffer {
  const b64 = line.trim().split(/\s+/)[1];
  if (!b64) throw new Error('not an OpenSSH public key line');
  return Buffer.from(b64, 'base64');
}
