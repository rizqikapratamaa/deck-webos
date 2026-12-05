import type { Config, Secrets } from './config.js';
import { openDb } from './db/db.js';
import { AuditLog } from './audit/audit.js';
import { SessionStore } from './auth/sessions.js';
import { SshManager } from './ssh/connection.js';
import { FileService } from './fs/service.js';
import { ThumbService } from './fs/thumbs.js';
import { TerminalGateway } from './term/gateway.js';
import { MonitorPoller } from './monitor/poller.js';
import { SocketRegistry } from './http/sockets.js';
import type { Services } from './http/app.js';
import type { Log } from './log.js';

/** Wires every long-lived service; shared by the entry point and integration tests. */
export function createServices(
  config: Config,
  secrets: Secrets,
  log: Log,
  dataDir: string | ':memory:' = config.dataDir,
): Services {
  const now = Date.now;
  const db = openDb(dataDir);
  const audit = new AuditLog(db);
  const sessions = new SessionStore(
    db,
    {
      idleMs: config.sessionIdleMs,
      absoluteMs: config.sessionAbsoluteMs,
      sudoMs: config.sudoModeMs,
    },
    now,
  );
  const ssh = new SshManager({
    host: config.ssh.host,
    port: config.ssh.port,
    username: config.ssh.user,
    privateKey: secrets.sshPrivateKey,
    hostKeySha256: config.ssh.hostKeySha256,
    logger: log,
  });
  const files = new FileService(config, ssh, log);
  const thumbs = new ThumbService(files, config.dataDir, config.thumbCacheBytes, log);
  const terminals = new TerminalGateway(
    ssh,
    db,
    config.terminalMaxSessions,
    config.terminalOrphanMs,
    log,
    now,
  );
  const monitor = new MonitorPoller(ssh);
  const sockets = new SocketRegistry();

  ssh.onReady(() => files.init());
  ssh.onReady(() => terminals.detect());

  ssh.on('connected', () =>
    audit.append({
      action: 'ssh.connect',
      target: `${config.ssh.user}@${config.ssh.host}:${config.ssh.port}`,
    }),
  );
  ssh.on('disconnected', (reason) =>
    audit.append({ action: 'ssh.disconnect', result: 'fail', detail: { reason } }),
  );
  ssh.on('hostkeyMismatch', () =>
    audit.append({
      action: 'ssh.hostkey_mismatch',
      result: 'deny',
      target: `${config.ssh.host}:${config.ssh.port}`,
    }),
  );

  return {
    config,
    secrets,
    db,
    audit,
    sessions,
    ssh,
    files,
    thumbs,
    terminals,
    monitor,
    sockets,
    now,
  };
}

/** Background jobs: session expiry, terminal janitor, audit retention. Returns a stopper. */
export function startJobs(s: Services, log: Log): () => void {
  const timers: NodeJS.Timeout[] = [];
  const every = (ms: number, fn: () => unknown) => {
    const t = setInterval(() => {
      Promise.resolve()
        .then(fn)
        .catch((err: unknown) =>
          log.warn({ msg: (err as Error).message }, 'background job failed'),
        );
    }, ms);
    t.unref();
    timers.push(t);
  };
  every(15_000, () => {
    for (const { session, reason } of s.sessions.expireStale()) {
      s.sockets.closeSession(session.id, 4401, 'session expired');
      s.audit.append({
        action: 'session.expire',
        user: session.user,
        ip: session.ip,
        detail: { reason },
      });
    }
  });
  every(5 * 60_000, async () => {
    if (s.ssh.state !== 'connected') return;
    for (const id of await s.terminals.janitor()) {
      s.audit.append({ action: 'terminal.kill', target: id, detail: { by: 'janitor' } });
    }
  });
  const retention = () => {
    const n = s.audit.prune(s.config.auditRetentionDays);
    if (n > 0)
      s.audit.append({
        action: 'audit.prune',
        detail: { rows: n, days: s.config.auditRetentionDays },
      });
  };
  retention();
  every(24 * 3_600_000, retention);
  return () => timers.forEach(clearInterval);
}
