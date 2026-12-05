import type { FastifyPluginAsync } from 'fastify';
import type { WebSocket } from 'ws';
import type { ClientChannel } from 'ssh2';
import {
  zTermCreateBody,
  zTermId,
  type TermClientControl,
  type TermServerControl,
} from '@deck/shared';
import { auditReq, requireSession, requireSudo, type Services } from '../http/app.js';
import { HttpError } from '../http/errors.js';
import { TokenBucket } from '../auth/ratelimit.js';

const HIGH_WATER = 1024 * 1024;
const LOW_WATER = 256 * 1024;

export function termRoutes(s: Services): FastifyPluginAsync {
  const g = s.terminals;
  return async (app) => {
    app.get('/api/term', async (req) => {
      requireSession(req);
      return { sessions: await g.list(), tmux: g.tmuxAvailable, max: s.config.terminalMaxSessions };
    });

    // Creating a shell is the most powerful action in Deck: sudo mode (ADR-0005).
    app.post('/api/term', async (req) => {
      const sess = requireSudo(req, s);
      zTermCreateBody.parse(req.body ?? {});
      const id = await g.create();
      auditReq(s, req, {
        action: 'terminal.open',
        target: id,
        detail: { persistent: g.tmuxAvailable },
      });
      return { id, ticket: g.issueTicket(id, sess.id), persistent: g.tmuxAvailable };
    });

    // Reattaching needs a valid session only.
    app.post('/api/term/:id/ticket', async (req) => {
      const sess = requireSession(req);
      const id = zTermId.parse((req.params as { id: string }).id);
      if (!g.isPending(id) && !(await g.exists(id)))
        throw new HttpError(404, 'not_found', 'Terminal session not found');
      return { ticket: g.issueTicket(id, sess.id) };
    });

    app.delete('/api/term/:id', async (req) => {
      requireSession(req);
      const id = zTermId.parse((req.params as { id: string }).id);
      const ok = await g.kill(id);
      auditReq(s, req, { action: 'terminal.kill', target: id, result: ok ? 'ok' : 'fail' });
      return { ok };
    });

    app.get('/api/term/:id', { websocket: true }, async (socket: WebSocket, req) => {
      const sess = req.deck.session;
      const id = (req.params as { id: string }).id;
      const q = req.query as { ticket?: string; cols?: string; rows?: string };
      const send = (m: TermServerControl) =>
        socket.readyState === socket.OPEN && socket.send(JSON.stringify(m));
      if (!sess || !zTermId.safeParse(id).success || !g.consumeTicket(q.ticket, id, sess.id)) {
        auditReq(s, req, {
          action: 'terminal.attach',
          target: id,
          result: 'deny',
          detail: { reason: 'bad ticket' },
        });
        socket.close(4403, 'forbidden');
        return;
      }
      s.sockets.add(sess.id, socket);
      const cols = clamp(Number(q.cols) || 80, 10, 500);
      const rows = clamp(Number(q.rows) || 24, 5, 200);

      // Register listeners before any await so early input is queued, not lost.
      let ch: ClientChannel | null = null;
      let closed = false;
      const early: { data: Buffer; isBinary: boolean }[] = [];
      const input = new TokenBucket(1024 * 1024, 256 * 1024, s.now);
      let noticed = false;
      const handle = (data: Buffer, isBinary: boolean) => {
        if (!ch) {
          if (early.length < 256) early.push({ data, isBinary });
          return;
        }
        if (isBinary) {
          if (!input.take('in', data.length)) {
            if (!noticed)
              send({ t: 'notice', message: 'Input rate limit exceeded; some input was dropped.' });
            noticed = true;
            return;
          }
          ch.write(data);
          // Typing is user activity: keeps the Deck session from idling out.
          const live = s.sessions.byId(sess.id);
          if (live) s.sessions.touch(live);
          return;
        }
        let msg: TermClientControl;
        try {
          msg = JSON.parse(data.toString('utf8')) as TermClientControl;
        } catch {
          return;
        }
        if (msg.t === 'resize')
          ch.setWindow(clamp(msg.rows, 5, 200), clamp(msg.cols, 10, 500), 0, 0);
        else if (msg.t === 'ping') send({ t: 'pong' });
      };
      socket.on('message', handle);
      let resumeTimer: NodeJS.Timeout | undefined = undefined; // set after attach; close may fire first
      socket.on('close', () => {
        closed = true;
        clearInterval(resumeTimer);
        if (ch) {
          ch.close(); // detaches the tmux client; the session keeps running
          auditReq(s, req, { action: 'terminal.detach', target: id });
        }
      });

      let channel: ClientChannel;
      try {
        channel = await g.attach(id, cols, rows);
      } catch (err) {
        req.log.warn({ msg: (err as Error).message }, 'terminal attach failed');
        send({ t: 'exit', reason: 'Could not start the terminal on the server' });
        socket.close(1011, 'attach failed');
        return;
      }
      if (closed) {
        channel.close();
        return;
      }
      ch = channel;
      auditReq(s, req, { action: 'terminal.attach', target: id });
      send({ t: 'ready', persistent: g.tmuxAvailable });
      if (!g.tmuxAvailable)
        send({
          t: 'notice',
          message: 'tmux is not installed on the server: this session will not persist.',
        });

      let paused = false;
      resumeTimer = setInterval(() => {
        if (paused && socket.bufferedAmount < LOW_WATER) {
          paused = false;
          channel.resume();
        }
      }, 50);

      channel.on('data', (d: Buffer) => {
        if (socket.readyState !== socket.OPEN) return;
        socket.send(d, { binary: true });
        if (!paused && socket.bufferedAmount > HIGH_WATER) {
          paused = true;
          channel.pause();
        }
      });
      channel.stderr?.on(
        'data',
        (d: Buffer) => socket.readyState === socket.OPEN && socket.send(d, { binary: true }),
      );
      channel.on('close', () => {
        send({ t: 'exit', reason: 'The session ended' });
        socket.close(1000, 'ended');
      });
      for (const m of early.splice(0)) handle(m.data, m.isBinary);
    });
  };
}

function clamp(n: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, Math.round(Number.isFinite(n) ? n : lo)));
}
