import type { FastifyPluginAsync, FastifyReply } from 'fastify';
import { zLoginBody, zSudoBody, type AuthState } from '@deck/shared';
import { auditReq, cookieName, requireSession, type Services } from '../http/app.js';
import { HttpError } from '../http/errors.js';
import { verifyPassword } from './password.js';
import { Backoff } from './ratelimit.js';
import { getUser, soleUser } from './users.js';
import { readSettings } from '../settings/routes.js';

const MAX_SUDO_FAILURES = 5;

export function authRoutes(s: Services): FastifyPluginAsync {
  const cfg = s.config;
  const name = cookieName(cfg);
  const loginByIp = new Backoff(
    { free: 3, baseMs: 1000, maxMs: 15 * 60_000, forgetMs: 3_600_000 },
    s.now,
  );
  const loginByUser = new Backoff(
    { free: 3, baseMs: 1000, maxMs: 15 * 60_000, forgetMs: 3_600_000 },
    s.now,
  );
  const sudoBySession = new Backoff(
    { free: 0, baseMs: 2000, maxMs: 5 * 60_000, forgetMs: 3_600_000 },
    s.now,
  );

  const setCookie = (reply: FastifyReply, token: string) =>
    reply.setCookie(name, token, {
      httpOnly: true,
      secure: cfg.cookieSecure,
      sameSite: 'strict',
      path: '/',
      // Survives a browser restart; the server still enforces idle and absolute expiry (ADR-0005).
      maxAge: Math.floor(cfg.sessionAbsoluteMs / 1000),
    });
  const clearCookie = (reply: FastifyReply) =>
    reply.clearCookie(name, {
      httpOnly: true,
      secure: cfg.cookieSecure,
      sameSite: 'strict',
      path: '/',
    });

  const throttled = (reply: FastifyReply, ms: number) => {
    const sec = Math.ceil(ms / 1000);
    reply.header('Retry-After', String(sec));
    return reply.code(429).send({
      error: 'rate_limited',
      message: `Too many attempts. Try again in ${sec} s.`,
      retryAfter: sec,
    });
  };

  const plugin: FastifyPluginAsync = async (app) => {
    app.get('/api/auth/state', async (req): Promise<AuthState> => {
      const sess = req.deck.session;
      const roots = s.files.roots;
      return {
        stage: sess ? 'ok' : 'login',
        proxyUser: req.deck.proxyUser,
        username: sess?.user ?? soleUser(s.db)?.username ?? null,
        now: s.now(),
        expiresAt: sess?.expiresAt ?? null,
        idleExpiresAt: sess ? sess.lastSeen + cfg.sessionIdleMs : null,
        sudoUntil: sess && s.sessions.isSudo(sess) ? sess.sudoUntil : null,
        idleMinutes: cfg.sessionIdleMs / 60_000,
        ssh: s.ssh.state,
        capabilities: { tmux: s.terminals.tmuxAvailable },
        roots: sess ? roots : [],
        home: sess ? s.ssh.home : '/',
        trashDir: sess ? s.files.trashDir : '',
        maxUploadBytes: cfg.maxUploadBytes,
        maxEditBytes: cfg.maxEditBytes,
        settings: readSettings(s.db),
        embeds: sess ? cfg.embeds : {},
      };
    });

    app.post('/api/auth/login', async (req, reply) => {
      const body = zLoginBody.parse(req.body);
      const ip = req.deck.ip;
      const wait = Math.max(loginByIp.retryAfter(ip), loginByUser.retryAfter(body.username));
      if (wait > 0) {
        auditReq(s, req, {
          action: 'auth.login',
          result: 'deny',
          user: body.username,
          detail: { reason: 'throttled' },
        });
        return throttled(reply, wait);
      }
      const user = getUser(s.db, body.username);
      const ok = await verifyPassword(user?.pw_hash ?? null, body.password);
      if (!ok || !user) {
        loginByIp.fail(ip);
        loginByUser.fail(body.username);
        auditReq(s, req, {
          action: 'auth.login',
          result: 'fail',
          user: body.username,
          detail: { proxyUser: req.deck.proxyUser },
        });
        throw new HttpError(401, 'invalid_credentials', 'Invalid credentials');
      }
      loginByIp.reset(ip);
      loginByUser.reset(body.username);
      const old = req.deck.session;
      if (old) {
        s.sessions.revoke(old.id);
        s.sockets.closeSession(old.id, 4401, 'replaced');
      }
      const { token } = s.sessions.create(user.username, ip, req.deck.ua);
      setCookie(reply, token);
      auditReq(s, req, {
        action: 'auth.login',
        user: user.username,
        detail: { proxyUser: req.deck.proxyUser },
      });
      return { ok: true };
    });

    app.post('/api/auth/logout', async (req, reply) => {
      const sess = req.deck.session;
      if (sess) {
        s.sessions.revoke(sess.id);
        s.sockets.closeSession(sess.id, 4401, 'logged out');
        auditReq(s, req, { action: 'auth.logout' });
      }
      clearCookie(reply);
      return { ok: true };
    });

    app.post('/api/auth/sudo', async (req, reply) => {
      const sess = requireSession(req);
      const body = zSudoBody.parse(req.body);
      const wait = sudoBySession.retryAfter(sess.id);
      if (wait > 0) {
        auditReq(s, req, { action: 'sudo.enter', result: 'deny', detail: { reason: 'throttled' } });
        return throttled(reply, wait);
      }
      const user = getUser(s.db, sess.user);
      if (!(await verifyPassword(user?.pw_hash ?? null, body.password))) {
        sudoBySession.fail(sess.id);
        const n = s.sessions.sudoFailed(sess);
        auditReq(s, req, { action: 'sudo.enter', result: 'fail', detail: { failures: n } });
        if (n >= MAX_SUDO_FAILURES) {
          s.sessions.revoke(sess.id);
          s.sockets.closeSession(sess.id, 4401, 'locked');
          clearCookie(reply);
          auditReq(s, req, {
            action: 'session.revoke',
            result: 'deny',
            detail: { reason: 'sudo failures' },
          });
          throw new HttpError(401, 'locked', 'Too many wrong passwords. Deck is locked.');
        }
        throw new HttpError(401, 'invalid_credentials', 'Wrong password');
      }
      sudoBySession.reset(sess.id);
      const token = s.sessions.enterSudo(sess);
      setCookie(reply, token);
      auditReq(s, req, {
        action: 'sudo.enter',
        detail: { until: new Date(sess.sudoUntil!).toISOString() },
      });
      return { sudoUntil: sess.sudoUntil };
    });

    app.post('/api/auth/sudo/drop', async (req) => {
      const sess = requireSession(req);
      s.sessions.dropSudo(sess);
      auditReq(s, req, { action: 'sudo.drop' });
      return { ok: true };
    });
  };
  return plugin;
}
