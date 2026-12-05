import type { FastifyPluginAsync } from 'fastify';
import { zAuditQuery } from '@deck/shared';
import { auditReq, requireSession, type Services } from '../http/app.js';
import { Readable } from 'node:stream';

export function auditRoutes(s: Services): FastifyPluginAsync {
  return async (app) => {
    app.get('/api/audit', async (req) => {
      requireSession(req);
      return s.audit.query(zAuditQuery.parse(req.query));
    });

    app.get('/api/audit/export.csv', async (req, reply) => {
      requireSession(req);
      const q = zAuditQuery.parse(req.query);
      auditReq(s, req, {
        action: 'audit.export',
        detail: { filter: { ...q, page: undefined, pageSize: undefined } },
      });
      reply
        .header('Content-Type', 'text/csv; charset=utf-8')
        .header('Content-Disposition', 'attachment; filename="deck-audit.csv"');
      return reply.send(Readable.from(s.audit.csv(q)));
    });

    app.post('/api/audit/verify', async (req) => {
      requireSession(req);
      const r = s.audit.verify();
      auditReq(s, req, {
        action: 'audit.verify',
        result: r.ok ? 'ok' : 'fail',
        detail: { checked: r.checked, firstBadId: r.firstBadId },
      });
      return r;
    });
  };
}
