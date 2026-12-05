import { describe, expect, it } from 'vitest';
import {
  ipInCidr,
  ipInCidrs,
  normalizeIp,
  resolveProxyIdentity,
  stripProxyHeaders,
} from './proxy.js';

const SECRET = 's'.repeat(40);
const cfg = {
  trustedProxyCidrs: ['172.18.0.0/16', 'fd00::/8'],
  proxySecret: SECRET,
  allowedUsers: ['qika'],
  devAuth: null,
};
const good = {
  'remote-user': 'qika',
  'x-deck-proxy-secret': SECRET,
  'remote-groups': 'admins, ops',
};

describe('CIDR matching', () => {
  it.each([
    ['172.18.0.5', '172.18.0.0/16', true],
    ['172.19.0.5', '172.18.0.0/16', false],
    ['::ffff:172.18.3.4', '172.18.0.0/16', true],
    ['10.0.0.1', '10.0.0.1/32', true],
    ['10.0.0.2', '10.0.0.1/32', false],
    ['10.1.2.3', '0.0.0.0/0', true],
    ['fd00::1', 'fd00::/8', true],
    ['fe80::1', 'fd00::/8', false],
    ['2001:db8::1', '2001:db8::/32', true],
    ['::1', '::1/128', true],
    ['10.0.0.1', 'fd00::/8', false],
    ['not-an-ip', '10.0.0.0/8', false],
    ['10.0.0.1', '10.0.0.0/99', false],
  ])('%s in %s → %s', (ip, cidr, want) => {
    expect(ipInCidr(ip, cidr)).toBe(want);
  });

  it('handles empty input', () => {
    expect(ipInCidrs(undefined, ['0.0.0.0/0'])).toBe(false);
    expect(normalizeIp('::ffff:1.2.3.4')).toBe('1.2.3.4');
  });
});

describe('resolveProxyIdentity', () => {
  it('accepts a trusted peer with the right secret and an allowed user', () => {
    expect(resolveProxyIdentity('172.18.0.2', good, cfg)).toEqual({
      ok: true,
      user: 'qika',
      email: null,
      groups: ['admins', 'ops'],
    });
  });

  it('rejects forged headers from a non-proxy address even with the secret', () => {
    expect(resolveProxyIdentity('203.0.113.9', good, cfg)).toEqual({
      ok: false,
      reason: 'untrusted-peer',
    });
  });

  it('rejects a trusted peer without or with a wrong secret', () => {
    expect(resolveProxyIdentity('172.18.0.2', { 'remote-user': 'qika' }, cfg)).toMatchObject({
      reason: 'bad-secret',
    });
    expect(
      resolveProxyIdentity('172.18.0.2', { ...good, 'x-deck-proxy-secret': `${SECRET}x` }, cfg),
    ).toMatchObject({ reason: 'bad-secret' });
  });

  it('rejects users outside ALLOWED_USERS and missing users', () => {
    expect(
      resolveProxyIdentity('172.18.0.2', { ...good, 'remote-user': 'eve' }, cfg),
    ).toMatchObject({
      reason: 'user-not-allowed',
    });
    expect(
      resolveProxyIdentity('172.18.0.2', { 'x-deck-proxy-secret': SECRET }, cfg),
    ).toMatchObject({
      reason: 'no-user',
    });
  });

  it('uses DEV_AUTH only when configured (development)', () => {
    expect(resolveProxyIdentity('203.0.113.9', {}, { ...cfg, devAuth: 'dev' })).toMatchObject({
      ok: true,
      user: 'dev',
    });
  });

  it('strips identity headers', () => {
    const h: Record<string, string> = { ...good, other: 'x' };
    stripProxyHeaders(h);
    expect(h).toEqual({ other: 'x' });
  });
});
