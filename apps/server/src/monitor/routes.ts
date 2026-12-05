import type { FastifyPluginAsync } from 'fastify';
import type { WebSocket } from 'ws';
import type { Services } from '../http/app.js';

export function monitorRoutes(s: Services): FastifyPluginAsync {
  return async (app) => {
    app.get('/api/monitor', { websocket: true }, (socket: WebSocket, req) => {
      const sess = req.deck.session;
      if (!sess) {
        socket.close(4401, 'locked');
        return;
      }
      s.sockets.add(sess.id, socket);
      const off = s.monitor.subscribe((m) => {
        if (socket.readyState === socket.OPEN) socket.send(JSON.stringify(m));
      });
      socket.on('close', off);
      socket.on('message', () => undefined); // no client messages expected
    });
  };
}
