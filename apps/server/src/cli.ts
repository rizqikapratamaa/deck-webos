import { ConfigError, loadConfig, loadSecrets, publicView } from './config.js';
import { openDb } from './db/db.js';
import { AuditLog } from './audit/audit.js';
import { SessionStore } from './auth/sessions.js';
import { hashPassword, passwordProblems } from './auth/password.js';
import { soleUser, upsertUser } from './auth/users.js';

/**
 * Deck CLI (ADR-0005). Passwords are read from an interactive prompt with echo off or
 * from stdin, never from argv.
 *   node dist/cli.js user:set-password [username]
 *   node dist/cli.js user:show | sessions:list | sessions:revoke-all | audit:verify | config:check
 */

const USAGE = `usage: deck <command>
  user:set-password [username]   set the Deck password (prompt, or first line of stdin)
  user:show                      show the Deck user
  sessions:list                  list active sessions
  sessions:revoke-all            sign out every session
  audit:verify                   verify the audit hash chain
  config:check                   validate configuration and print non-secret values`;

function readHidden(prompt: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const stdin = process.stdin;
    process.stderr.write(prompt);
    stdin.setRawMode(true);
    stdin.resume();
    stdin.setEncoding('utf8');
    let buf = '';
    const onData = (ch: string) => {
      for (const c of ch) {
        if (c === '\r' || c === '\n') {
          cleanup();
          process.stderr.write('\n');
          return resolve(buf);
        }
        if (c === '\u0003') {
          cleanup();
          process.stderr.write('\n');
          return reject(new Error('cancelled'));
        }
        if (c === '\u007f' || c === '\b') buf = buf.slice(0, -1);
        else buf += c;
      }
    };
    const cleanup = () => {
      stdin.off('data', onData);
      stdin.setRawMode(false);
      stdin.pause();
    };
    stdin.on('data', onData);
  });
}

async function readStdinLine(): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const c of process.stdin) chunks.push(c as Buffer);
  return Buffer.concat(chunks).toString('utf8').split(/\r?\n/)[0] ?? '';
}

async function readPassword(): Promise<string> {
  if (!process.stdin.isTTY) return readStdinLine();
  const a = await readHidden('New Deck password: ');
  const b = await readHidden('Repeat password: ');
  if (a !== b) throw new Error('passwords do not match');
  return a;
}

const dataDir = () => process.env.DATA_DIR ?? '/data';

async function main(argv: string[]): Promise<number> {
  const [cmd, ...args] = argv;
  if (!cmd || cmd === '--help' || cmd === '-h') {
    console.log(USAGE);
    return cmd ? 0 : 2;
  }

  if (cmd === 'config:check') {
    try {
      const cfg = loadConfig();
      loadSecrets(cfg);
      console.log(JSON.stringify(publicView(cfg), null, 2));
      console.log('configuration OK');
      const db = openDb(cfg.dataDir);
      new AuditLog(db).append({ action: 'cli.config_check', user: 'cli' });
      return 0;
    } catch (err) {
      if (err instanceof ConfigError) {
        console.error(err.message);
        try {
          new AuditLog(openDb(dataDir())).append({
            action: 'config.invalid',
            result: 'fail',
            user: 'cli',
            detail: { issues: err.issues },
          });
        } catch {
          /* ignore */
        }
        return 1;
      }
      throw err;
    }
  }

  const db = openDb(dataDir());
  const audit = new AuditLog(db);

  switch (cmd) {
    case 'user:set-password': {
      const username = args[0] ?? soleUser(db)?.username ?? process.env.SSH_USER;
      if (!username || !/^[a-z_][a-z0-9_.-]{0,63}$/i.test(username)) {
        console.error('give a username: user:set-password <username>');
        return 2;
      }
      const pw = await readPassword();
      const problem = passwordProblems(pw);
      if (problem) {
        console.error(`password rejected: ${problem}`);
        return 1;
      }
      const r = upsertUser(db, username, await hashPassword(pw));
      const revoked = new SessionStore(db, { idleMs: 1, absoluteMs: 1, sudoMs: 1 }).revokeAll();
      audit.append({
        action: 'cli.user_set_password',
        user: 'cli',
        target: username,
        detail: { result: r, sessionsRevoked: revoked },
      });
      console.log(`password ${r} for ${username}; ${revoked} session(s) signed out`);
      return 0;
    }
    case 'user:show': {
      const u = soleUser(db);
      audit.append({ action: 'cli.user_show', user: 'cli' });
      console.log(
        u
          ? `${u.username} (created ${new Date(u.created_at).toISOString()}, updated ${new Date(u.updated_at).toISOString()})`
          : 'no user yet: run user:set-password',
      );
      return 0;
    }
    case 'sessions:list': {
      const store = new SessionStore(db, { idleMs: 1, absoluteMs: 1, sudoMs: 1 });
      audit.append({ action: 'cli.sessions_list', user: 'cli' });
      for (const s of store.list()) {
        console.log(
          `${s.id}  ${s.user}  ip=${s.ip ?? '-'}  created=${new Date(s.createdAt).toISOString()}  last=${new Date(s.lastSeen).toISOString()}  expires=${new Date(s.expiresAt).toISOString()}${s.sudoUntil && s.sudoUntil > Date.now() ? '  SUDO' : ''}`,
        );
      }
      return 0;
    }
    case 'sessions:revoke-all': {
      const n = new SessionStore(db, { idleMs: 1, absoluteMs: 1, sudoMs: 1 }).revokeAll();
      audit.append({ action: 'cli.sessions_revoke_all', user: 'cli', detail: { revoked: n } });
      console.log(`revoked ${n} session(s); open WebSockets close within 15 s`);
      return 0;
    }
    case 'audit:verify': {
      const r = audit.verify();
      audit.append({
        action: 'cli.audit_verify',
        user: 'cli',
        result: r.ok ? 'ok' : 'fail',
        detail: { checked: r.checked },
      });
      console.log(
        r.ok
          ? `audit chain OK (${r.checked} rows)`
          : `audit chain BROKEN at row ${r.firstBadId}: ${r.reason}`,
      );
      return r.ok ? 0 : 1;
    }
    default:
      console.error(`unknown command: ${cmd}\n${USAGE}`);
      return 2;
  }
}

main(process.argv.slice(2)).then(
  (code) => process.exit(code),
  (err: unknown) => {
    console.error(`error: ${(err as Error).message}`);
    process.exit(1);
  },
);
