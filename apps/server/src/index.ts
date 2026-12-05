import pino from 'pino';
import { ConfigError, loadConfig, loadSecrets, publicView } from './config.js';
import { buildApp } from './http/app.js';
import { openDb } from './db/db.js';
import { AuditLog } from './audit/audit.js';
import { createServices, startJobs } from './services.js';

const log = pino({ level: process.env.LOG_LEVEL ?? 'info', base: { app: 'deck' } });

/** Best effort: record a configuration failure in the audit log before exiting. */
function auditConfigFailure(issues: string[]) {
  try {
    const db = openDb(process.env.DATA_DIR ?? '/data');
    new AuditLog(db).append({ action: 'config.invalid', result: 'fail', detail: { issues } });
    db.close();
  } catch {
    /* data dir unusable too */
  }
}

async function main() {
  let config;
  let secrets;
  try {
    config = loadConfig();
    secrets = loadSecrets(config);
  } catch (err) {
    if (err instanceof ConfigError) {
      log.fatal({ issues: err.issues }, 'invalid configuration; refusing to start');
      auditConfigFailure(err.issues);
      process.exit(1);
    }
    throw err;
  }
  log.info({ config: publicView(config) }, 'starting deck');

  const services = createServices(config, secrets, log);
  const app = await buildApp(services);
  services.ssh.start();
  const stopJobs = startJobs(services, log);
  await app.listen({ host: config.host, port: config.port });

  let closing = false;
  const shutdown = async (signal: string) => {
    if (closing) return;
    closing = true;
    log.info({ signal }, 'shutting down');
    const force = setTimeout(() => process.exit(1), 10_000);
    force.unref();
    stopJobs();
    services.sockets.closeAll(1001, 'server shutting down');
    await app.close().catch(() => undefined);
    await services.ssh.stop().catch(() => undefined);
    services.db.close();
    process.exit(0);
  };
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
  process.on('SIGINT', () => void shutdown('SIGINT'));
}

main().catch((err: unknown) => {
  log.fatal({ msg: (err as Error).message }, 'fatal startup error');
  process.exit(1);
});
