import { createHash } from 'node:crypto';
import ssh2 from 'ssh2';
import { describe, expect, it } from 'vitest';
import { blobFromPublicKeyLine, fingerprintMatches, fingerprintSha256 } from './hostkey.js';

describe('host key fingerprints', () => {
  const { public: pub } = ssh2.utils.generateKeyPairSync('ed25519');
  const blob = blobFromPublicKeyLine(pub);

  it('matches the OpenSSH SHA256 format (unpadded base64)', () => {
    const fp = fingerprintSha256(blob);
    expect(fp).toHaveLength(43);
    expect(fp).toBe(createHash('sha256').update(blob).digest('base64').replace(/=+$/, ''));
  });

  it('accepts the pinned value with or without the SHA256: prefix', () => {
    const fp = fingerprintSha256(blob);
    expect(fingerprintMatches(blob, fp)).toBe(true);
    expect(fingerprintMatches(blob, `SHA256:${fp}`)).toBe(true);
  });

  it('rejects a different key', () => {
    const other = blobFromPublicKeyLine(ssh2.utils.generateKeyPairSync('ed25519').public);
    expect(fingerprintMatches(other, fingerprintSha256(blob))).toBe(false);
    expect(fingerprintMatches(blob, 'garbage')).toBe(false);
  });
});
