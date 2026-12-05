import type { FastifyReply, FastifyRequest } from 'fastify';
import { CSRF_HEADER, CSRF_HEADER_VALUE } from '@deck/shared';
import type { Config } from '../config.js';

/**
 * Browser-side hardening headers (ADR-0013). style-src needs 'unsafe-inline' because
 * xterm.js injects <style> elements without nonce support
 * (node_modules/@xterm/xterm/lib/xterm.mjs: DomRenderer _injectCss / viewport _styleElement).
 */
export function contentSecurityPolicy(cfg: Config): string {
  const wsOrigin = `${cfg.origin.startsWith('https:') ? 'wss' : 'ws'}://${cfg.originHost}`;
  return [
    "default-src 'self'",
    "script-src 'self'",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "media-src 'self' blob:",
    `connect-src 'self' ${wsOrigin}`,
    "font-src 'self'",
    "worker-src 'self' blob:",
    "manifest-src 'self'",
    "object-src 'none'",
    "base-uri 'none'",
    "frame-ancestors 'none'",
    "form-action 'self'",
  ].join('; ');
}

export const PERMISSIONS_POLICY = [
  'accelerometer=()',
  'autoplay=()',
  'camera=()',
  'display-capture=()',
  'encrypted-media=()',
  'fullscreen=(self)',
  'geolocation=()',
  'gyroscope=()',
  'hid=()',
  'idle-detection=()',
  'magnetometer=()',
  'microphone=()',
  'midi=()',
  'payment=()',
  'picture-in-picture=(self)',
  'publickey-credentials-get=()',
  'screen-wake-lock=()',
  'serial=()',
  'usb=()',
  'xr-spatial-tracking=()',
  'clipboard-read=(self)',
  'clipboard-write=(self)',
].join(', ');

export function securityHeaders(cfg: Config) {
  const csp = contentSecurityPolicy(cfg);
  return (req: FastifyRequest, reply: FastifyReply) => {
    reply.header('Content-Security-Policy', csp);
    reply.header('Strict-Transport-Security', 'max-age=63072000; includeSubDomains');
    reply.header('X-Content-Type-Options', 'nosniff');
    reply.header('Referrer-Policy', 'no-referrer');
    reply.header('Permissions-Policy', PERMISSIONS_POLICY);
    reply.header('Cross-Origin-Opener-Policy', 'same-origin');
    reply.header('Cross-Origin-Resource-Policy', 'same-origin');
    reply.header('X-Frame-Options', 'DENY');
    if (req.url.startsWith('/api/') || req.url === '/healthz')
      reply.header('Cache-Control', 'no-store');
  };
}

const UNSAFE = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

/** CSRF (ADR-0005): custom header AND exact Origin for every state-changing request. */
export function csrfViolation(req: FastifyRequest, origin: string): string | null {
  if (!UNSAFE.has(req.method)) return null;
  if (req.headers[CSRF_HEADER] !== CSRF_HEADER_VALUE) return 'missing X-Deck header';
  if (req.headers.origin !== origin) return 'bad Origin';
  return null;
}

/** WebSocket upgrades are GETs: check Origin explicitly. */
export function wsOriginOk(req: FastifyRequest, origin: string): boolean {
  return req.headers.origin === origin;
}
