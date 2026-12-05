import type { FastifyPluginAsync } from 'fastify';
import { zSettingsBody, type ServerSettings } from '@deck/shared';
import type { Db } from '../db/db.js';
import { auditReq, requireSession, type Services } from '../http/app.js';

const DEFAULTS: ServerSettings = { theme: 'system', wallpaper: 'grid', fontSize: 14 };

export function readSettings(db: Db): ServerSettings {
  const out: Record<string, unknown> = { ...DEFAULTS };
  for (const r of db.prepare('SELECT key, value FROM settings').all() as {
    key: string;
    value: string;
  }[]) {
    if (r.key in DEFAULTS) out[r.key] = JSON.parse(r.value);
  }
  const parsed = zSettingsBody.safeParse(out);
  return parsed.success ? { ...DEFAULTS, ...parsed.data } : DEFAULTS;
}

export function settingsRoutes(s: Services): FastifyPluginAsync {
  return async (app) => {
    app.put('/api/settings', async (req) => {
      requireSession(req);
      const body = zSettingsBody.parse(req.body);
      const up = s.db.prepare(
        'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
      );
      s.db.transaction(() => {
        for (const [k, v] of Object.entries(body))
          if (v !== undefined) up.run(k, JSON.stringify(v));
      })();
      auditReq(s, req, { action: 'settings.update', detail: body });
      return readSettings(s.db);
    });
  };
}
