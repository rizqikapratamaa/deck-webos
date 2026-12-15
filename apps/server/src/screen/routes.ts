import { randomUUID } from 'node:crypto';
import type { FastifyPluginAsync } from 'fastify';
import type { WebSocket } from 'ws';
import { zScreenClientMessage, type ScreenServerMessage } from '@deck/shared';
import { auditReq, type Services } from '../http/app.js';

export const MAX_VIEWERS = 4;

/**
 * Second Screen (ADR-0025): one browser shares a screen, up to MAX_VIEWERS watch it.
 * This relay only forwards WebRTC signalling between them; the video never reaches Deck.
 */
export function screenRoutes(s: Services): FastifyPluginAsync {
  let sharer: WebSocket | null = null;
  const viewers = new Map<string, WebSocket>();
  const send = (ws: WebSocket | null | undefined, m: ScreenServerMessage) => {
    if (ws && ws.readyState === ws.OPEN) ws.send(JSON.stringify(m));
  };

  return async (app) => {
    app.get('/api/screen', { websocket: true }, (socket: WebSocket, req) => {
      const sess = req.deck.session;
      if (!sess) {
        socket.close(4401, 'locked');
        return;
      }
      const role = (req.query as { role?: string }).role;
      if (role !== 'share' && role !== 'watch') {
        socket.close(4400, 'bad role');
        return;
      }
      if (role === 'watch' && viewers.size >= MAX_VIEWERS) {
        socket.close(4429, 'too many viewers');
        return;
      }
      s.sockets.add(sess.id, socket);

      const id = randomUUID();
      if (role === 'share') {
        const old = sharer;
        sharer = socket;
        old?.close(4409, 'replaced');
        for (const v of viewers.keys()) send(socket, { t: 'join', id: v });
      } else {
        viewers.set(id, socket);
        if (sharer) send(sharer, { t: 'join', id });
        else send(socket, { t: 'idle' });
      }
      auditReq(s, req, { action: `screen.${role}` });

      socket.on('message', (raw: Buffer) => {
        let msg;
        try {
          msg = zScreenClientMessage.parse(JSON.parse(raw.toString('utf8')));
        } catch {
          return;
        }
        if (role === 'share' && msg.to) send(viewers.get(msg.to), { t: 'signal', data: msg.data });
        else if (role === 'watch') send(sharer, { t: 'signal', from: id, data: msg.data });
      });

      socket.on('close', () => {
        if (role === 'watch') {
          viewers.delete(id);
          send(sharer, { t: 'leave', id });
        } else if (sharer === socket) {
          sharer = null;
          for (const v of viewers.values()) send(v, { t: 'idle' });
        }
      });
    });
  };
}
