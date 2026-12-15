import { existsSync } from 'node:fs';
import { join } from 'node:path';
import Fastify, { type FastifyInstance, type FastifyRequest } from 'fastify';
import fastifyCookie from '@fastify/cookie';
import fastifyStatic from '@fastify/static';
import fastifyWebsocket from '@fastify/websocket';
import { ZodError } from 'zod';
import { SESSION_COOKIE_INSECURE, SESSION_COOKIE_SECURE, WS_MAX_PAYLOAD } from '@deck/shared';
import type { Config, Secrets } from '../config.js';
import type { Db } from '../db/db.js';
import type { AuditEvent, AuditLog } from '../audit/audit.js';
import { resolveProxyIdentity, stripProxyHeaders } from '../auth/proxy.js';
import { TokenBucket } from '../auth/ratelimit.js';
import type { Session, SessionStore } from '../auth/sessions.js';
import { SshUnavailableError, type SshManager } from '../ssh/connection.js';
import { FsError } from '../ssh/sftp.js';
import { loggerOptions } from '../log.js';
import { HttpError, sudoRequired } from './errors.js';
import { csrfViolation, securityHeaders, wsOriginOk } from './security.js';
import { SocketRegistry } from './sockets.js';
import { authRoutes } from '../auth/routes.js';
import { auditRoutes } from '../audit/routes.js';
import { settingsRoutes } from '../settings/routes.js';
import { fsRoutes } from '../fs/routes.js';
import type { FileService } from '../fs/service.js';
import type { ThumbService } from '../fs/thumbs.js';
import { termRoutes } from '../term/routes.js';
import type { TerminalGateway } from '../term/gateway.js';
import { monitorRoutes } from '../monitor/routes.js';
import { cleanupRoutes } from '../cleanup/routes.js';
import { dockerRoutes } from '../docker/routes.js';
import { screenRoutes } from '../screen/routes.js';
import type { MonitorPoller } from '../monitor/poller.js';

export interface Services {
  config: Config;
  secrets: Secrets;
  db: Db;
  audit: AuditLog;
  sessions: SessionStore;
  ssh: SshManager;
  files: FileService;
  thumbs: ThumbService;
  terminals: TerminalGateway;
  monitor: MonitorPoller;
  sockets: SocketRegistry;
  now: () => number;
}

export interface DeckContext {
  proxyUser: string;
  session: Session | null;
  ip: string;
  ua: string | null;
}

declare module 'fastify' {
  interface FastifyRequest {
    deck: DeckContext;
  }
}

/** Routes reachable with a proxy identity but without a Deck session. */
const SESSIONLESS = new Set([
  'GET /api/auth/state',
  'POST /api/auth/login',
  'POST /api/auth/logout',
]);

export function cookieName(cfg: Config): string {
  return cfg.cookieSecure ? SESSION_COOKIE_SECURE : SESSION_COOKIE_INSECURE;
}

export async function buildApp(s: Services): Promise<FastifyInstance> {
  const cfg = s.config;
  const app = Fastify({
    logger: loggerOptions(cfg.logLevel),
    trustProxy: cfg.trustedProxyCidrs.length ? cfg.trustedProxyCidrs : false,
    bodyLimit: Math.max(cfg.maxEditBytes * 2, 1024 * 1024),
    requestIdHeader: false,
    return503OnClosing: true,
  });

  await app.register(fastifyCookie);
  await app.register(fastifyWebsocket, { options: { maxPayload: WS_MAX_PAYLOAD } });

  app.decorateRequest('deck', null as unknown as DeckContext);

  const headers = securityHeaders(cfg);
  const globalLimit = new TokenBucket(300, 20, s.now);
  const cookie = cookieName(cfg);

  app.addHook('onRequest', async (req, reply) => {
    headers(req, reply);
    if (req.url === '/healthz') return;

    if (!globalLimit.take(req.ip)) {
      reply.header('Retry-After', '5');
      return reply
        .code(429)
        .send({ error: 'rate_limited', message: 'Too many requests', retryAfter: 5 });
    }

    // Layer A: proxy identity (ADR-0004). Headers are stripped no matter what.
    const ident = resolveProxyIdentity(req.socket.remoteAddress, req.headers, {
      trustedProxyCidrs: cfg.trustedProxyCidrs,
      proxySecret: s.secrets.proxySecret,
      allowedUsers: cfg.allowedUsers,
      devAuth: cfg.devAuth,
    });
    stripProxyHeaders(req.headers);
    if (!ident.ok) {
      req.log.warn({ reason: ident.reason }, 'request rejected by proxy trust');
      return reply.code(403).type('text/plain').send('Forbidden');
    }

    const bad = csrfViolation(req, cfg.origin);
    if (bad) return reply.code(403).send({ error: 'csrf', message: `Request blocked (${bad})` });
    if (req.headers.upgrade && !wsOriginOk(req, cfg.origin)) {
      return reply.code(403).send({ error: 'csrf', message: 'Request blocked (bad Origin)' });
    }

    const ua = req.headers['user-agent'] ?? null;
    req.deck = { proxyUser: ident.user, session: null, ip: req.ip, ua };

    if (!req.url.startsWith('/api/')) return;
    const look = s.sessions.lookup(req.cookies[cookie]);
    if (look.status === 'ok') {
      req.deck.session = look.session;
    } else if (look.status !== 'missing') {
      s.sessions.revoke(look.session.id);
      s.sockets.closeSession(look.session.id, 4401, 'session expired');
      s.audit.append({
        action: 'session.expire',
        user: look.session.user,
        ip: req.ip,
        ua,
        detail: { reason: look.status },
      });
    }
    const key = `${req.method} ${req.url.split('?')[0]}`;
    if (!req.deck.session && !SESSIONLESS.has(key)) {
      return reply
        .code(401)
        .send({ error: 'locked', message: 'Deck is locked. Sign in to continue.' });
    }
    if (req.deck.session && key !== 'GET /api/auth/state') s.sessions.touch(req.deck.session);
  });

  app.setErrorHandler((error, req, reply) => {
    const err = error as Error & { statusCode?: number };
    if (err instanceof HttpError) {
      return reply.code(err.status).send({ error: err.code, message: err.message, ...err.extra });
    }
    if (err instanceof FsError)
      return reply.code(err.status).send({ error: err.code, message: err.message });
    if (err instanceof ZodError) {
      return reply
        .code(400)
        .send({ error: 'bad_request', message: err.issues.map((i) => i.message).join('; ') });
    }
    if (err instanceof SshUnavailableError) {
      return reply
        .code(503)
        .send({ error: 'ssh_unavailable', message: 'The server connection is not available.' });
    }
    const status = (err as { statusCode?: number }).statusCode;
    if (status && status >= 400 && status < 500) {
      return reply.code(status).send({ error: 'bad_request', message: err.message });
    }
    req.log.error({ msg: err.message, stack: err.stack }, 'unhandled error');
    return reply.code(500).send({ error: 'internal', message: 'Internal error' });
  });

  app.setNotFoundHandler((req, reply) => {
    if (req.url.startsWith('/api/'))
      return reply.code(404).send({ error: 'not_found', message: 'Not found' });
    return reply.code(404).type('text/plain').send('Not found');
  });

  app.get('/healthz', async () => ({ ok: true }));

  await app.register(authRoutes(s));
  await app.register(settingsRoutes(s));
  await app.register(auditRoutes(s));
  await app.register(fsRoutes(s));
  await app.register(termRoutes(s));
  await app.register(monitorRoutes(s));
  await app.register(dockerRoutes(s));
  await app.register(cleanupRoutes(s));
  await app.register(screenRoutes(s));

  if (existsSync(join(cfg.staticDir, 'index.html'))) {
    await app.register(fastifyStatic, {
      root: cfg.staticDir,
      prefix: '/',
      index: false,
      setHeaders(res, path) {
        res.header(
          'Cache-Control',
          path.includes('/assets/')
            ? 'public, max-age=31536000, immutable'
            : 'no-cache, no-transform',
        );
      },
    });
    app.get('/', (_req, reply) =>
      reply.header('Cache-Control', 'no-cache, no-transform').sendFile('index.html'),
    );
  } else {
    app.log.warn({ dir: cfg.staticDir }, 'web build not found; serving API only');
  }

  return app;
}

/* --------------------------------------------------------------------------
 * Helpers shared by route modules.
 * ------------------------------------------------------------------------ */

export function requireSession(req: FastifyRequest): Session {
  const sess = req.deck?.session;
  if (!sess) throw new HttpError(401, 'locked', 'Deck is locked. Sign in to continue.');
  return sess;
}

export function requireSudo(req: FastifyRequest, s: Services): Session {
  const sess = requireSession(req);
  if (!s.sessions.isSudo(sess)) throw sudoRequired();
  return sess;
}

/** Audit helper that fills user/ip/ua from the request. */
export function auditReq(s: Services, req: FastifyRequest, e: AuditEvent) {
  return s.audit.append({
    user: req.deck?.session?.user ?? req.deck?.proxyUser ?? null,
    ip: req.deck?.ip ?? req.ip,
    ua: req.deck?.ua ?? null,
    ...e,
  });
}
