import { isIP } from 'node:net';
import { timingSafeEqual } from 'node:crypto';
import { PROXY_SECRET_HEADER } from '@deck/shared';

/**
 * Proxy trust (ADR-0004). Authelia identity headers are believed only when the TCP peer
 * is inside TRUSTED_PROXY_CIDRS AND the request carries the shared secret Caddy injects.
 * Otherwise they are stripped. The user must also be in ALLOWED_USERS.
 */

function ipv4ToBigInt(ip: string): bigint {
  return ip.split('.').reduce((acc, o) => (acc << 8n) | BigInt(Number(o)), 0n);
}

function ipv6ToBigInt(ip: string): bigint {
  let s = ip;
  const v4 = s.match(/(\d+\.\d+\.\d+\.\d+)$/);
  if (v4) {
    const n = ipv4ToBigInt(v4[1]!);
    s = s.replace(v4[1]!, `${((n >> 16n) & 0xffffn).toString(16)}:${(n & 0xffffn).toString(16)}`);
  }
  const [head, tail] = s.split('::') as [string, string | undefined];
  const h = head ? head.split(':') : [];
  const t = tail !== undefined && tail !== '' ? tail.split(':') : [];
  const fill = tail !== undefined ? 8 - h.length - t.length : 0;
  const groups = [...h, ...Array<string>(fill).fill('0'), ...t];
  return groups.reduce((acc, g) => (acc << 16n) | BigInt(parseInt(g || '0', 16)), 0n);
}

/** Normalises IPv4-mapped IPv6 (::ffff:1.2.3.4) to IPv4. */
export function normalizeIp(ip: string): string {
  const m = ip.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/i);
  return m ? m[1]! : ip;
}

export function ipInCidr(ipRaw: string, cidr: string): boolean {
  const ip = normalizeIp(ipRaw);
  const [range, bitsStr] = cidr.split('/') as [string, string | undefined];
  const fam = isIP(ip);
  const rfam = isIP(range);
  if (!fam || fam !== rfam) return false;
  const width = fam === 4 ? 32 : 128;
  const bits = bitsStr === undefined ? width : Number(bitsStr);
  if (!Number.isInteger(bits) || bits < 0 || bits > width) return false;
  const conv = fam === 4 ? ipv4ToBigInt : ipv6ToBigInt;
  const shift = BigInt(width - bits);
  return conv(ip) >> shift === conv(range) >> shift;
}

export function ipInCidrs(ip: string | undefined, cidrs: readonly string[]): boolean {
  return !!ip && cidrs.some((c) => ipInCidr(ip, c));
}

function secretEquals(given: string, expected: string): boolean {
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

export interface ProxyTrustConfig {
  trustedProxyCidrs: readonly string[];
  proxySecret: string | null;
  allowedUsers: readonly string[];
  devAuth: string | null;
}

export type ProxyIdentity =
  | { ok: true; user: string; email: string | null; groups: string[] }
  | { ok: false; reason: 'untrusted-peer' | 'bad-secret' | 'no-user' | 'user-not-allowed' };

type HeaderBag = Record<string, string | string[] | undefined>;

function header(h: HeaderBag, name: string): string | undefined {
  const v = h[name];
  return Array.isArray(v) ? v[0] : v;
}

/**
 * Decides the proxy identity for a request. `peer` is the socket's remote address,
 * never X-Forwarded-For.
 */
export function resolveProxyIdentity(
  peer: string | undefined,
  headers: HeaderBag,
  cfg: ProxyTrustConfig,
): ProxyIdentity {
  if (cfg.devAuth) {
    return { ok: true, user: cfg.devAuth, email: null, groups: [] };
  }
  if (!ipInCidrs(peer, cfg.trustedProxyCidrs)) return { ok: false, reason: 'untrusted-peer' };
  const secret = header(headers, PROXY_SECRET_HEADER);
  if (!cfg.proxySecret || !secret || !secretEquals(secret, cfg.proxySecret))
    return { ok: false, reason: 'bad-secret' };
  const user = header(headers, 'remote-user')?.trim();
  if (!user) return { ok: false, reason: 'no-user' };
  if (!cfg.allowedUsers.includes(user)) return { ok: false, reason: 'user-not-allowed' };
  const email = header(headers, 'remote-email')?.trim() || null;
  const groups = (header(headers, 'remote-groups') ?? '')
    .split(',')
    .map((g) => g.trim())
    .filter(Boolean);
  return { ok: true, user, email, groups };
}

/** Removes identity headers and the proxy secret so nothing downstream can read them. */
export function stripProxyHeaders(headers: HeaderBag): void {
  delete headers['remote-user'];
  delete headers['remote-email'];
  delete headers['remote-groups'];
  delete headers['remote-name'];
  delete headers[PROXY_SECRET_HEADER];
}
