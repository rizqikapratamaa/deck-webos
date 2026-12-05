import { EventEmitter } from 'node:events';
import type { ClientChannel, PseudoTtyOptions } from 'ssh2';
import ssh2 from 'ssh2';
import type { SshState } from '@deck/shared';
import { fingerprintMatches } from './hostkey.js';
import { buildCommand } from './quote.js';
import { wrapSftp, type Sftp } from './sftp.js';

const { Client } = ssh2;

/**
 * The single host channel (ADR-0003): one long-lived, keepalive'd SSH connection used for
 * SFTP, exec and terminals. Reconnects with exponential backoff; host key pinned.
 *
 * OpenSSH limits concurrent session channels per connection (MaxSessions, default 10).
 * Budget: 1 SFTP + up to TERMINAL_MAX_SESSIONS terminals + EXEC_CONCURRENCY execs.
 */

export interface SshOptions {
  host: string;
  port: number;
  username: string;
  privateKey: Buffer;
  hostKeySha256: string;
  keepaliveIntervalMs?: number;
  readyTimeoutMs?: number;
  maxBackoffMs?: number;
  logger: { info(o: object, m?: string): void; warn(o: object, m?: string): void };
}

export interface ExecResult {
  code: number | null;
  stdout: Buffer;
  stderr: Buffer;
  truncated: boolean;
}

export interface ExecOptions {
  timeoutMs?: number;
  maxBytes?: number;
}

export class SshUnavailableError extends Error {
  constructor(public readonly state: SshState) {
    super(`SSH connection is ${state}`);
  }
}

const EXEC_CONCURRENCY = 2;

/** Minimal counting semaphore. */
export class Semaphore {
  private queue: (() => void)[] = [];
  constructor(private free: number) {}
  async acquire(): Promise<() => void> {
    if (this.free > 0) {
      this.free--;
    } else {
      await new Promise<void>((r) => this.queue.push(r));
    }
    let released = false;
    return () => {
      if (released) return;
      released = true;
      const next = this.queue.shift();
      if (next) next();
      else this.free++;
    };
  }
}

export interface SshEvents {
  state: [SshState];
  connected: [];
  disconnected: [reason: string];
  hostkeyMismatch: [];
}

export class SshManager extends EventEmitter<SshEvents> {
  state: SshState = 'disconnected';
  home = '/';
  private client: InstanceType<typeof Client> | null = null;
  private sftpPromise: Promise<Sftp> | null = null;
  private attempt = 0;
  private timer: NodeJS.Timeout | null = null;
  private stopped = true;
  private readyHooks: (() => Promise<void>)[] = [];
  private execSem = new Semaphore(EXEC_CONCURRENCY);

  constructor(private readonly opts: SshOptions) {
    super();
  }

  /** Hooks run after each (re)connect, before the state becomes `connected`. */
  onReady(hook: () => Promise<void>): void {
    this.readyHooks.push(hook);
  }

  start(): void {
    this.stopped = false;
    this.connect();
  }

  async stop(): Promise<void> {
    this.stopped = true;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    const c = this.client;
    this.client = null;
    this.sftpPromise = null;
    if (c) {
      await new Promise<void>((resolve) => {
        c.once('close', () => resolve());
        c.end();
        setTimeout(resolve, 2000).unref();
      });
    }
    this.setState('disconnected');
  }

  private setState(s: SshState) {
    if (this.state === s) return;
    this.state = s;
    this.emit('state', s);
  }

  private connect() {
    if (this.stopped) return;
    this.setState(
      this.attempt === 0
        ? 'connecting'
        : this.state === 'hostkey-mismatch'
          ? 'hostkey-mismatch'
          : 'reconnecting',
    );
    const c = new Client();
    this.client = c;
    let mismatch = false;
    let ready = false;

    c.on('ready', () => {
      ready = true;
      void this.afterReady(c);
    });
    c.on('error', (err: Error & { level?: string }) => {
      // Never log err objects wholesale: they can carry key material in odd cases.
      this.opts.logger.warn({ level: err.level, msg: err.message }, 'ssh error');
    });
    c.on('close', () => {
      if (this.client !== c) return;
      this.client = null;
      this.sftpPromise = null;
      if (ready) this.emit('disconnected', 'connection closed');
      if (mismatch) {
        this.setState('hostkey-mismatch');
        this.emit('hostkeyMismatch');
      } else if (!this.stopped) {
        this.setState('reconnecting');
      }
      this.scheduleReconnect(mismatch);
    });

    c.connect({
      host: this.opts.host,
      port: this.opts.port,
      username: this.opts.username,
      privateKey: this.opts.privateKey,
      // Public key only: no password, no keyboard-interactive, no agent.
      authHandler: ['publickey'],
      tryKeyboard: false,
      agent: undefined,
      readyTimeout: this.opts.readyTimeoutMs ?? 20_000,
      keepaliveInterval: this.opts.keepaliveIntervalMs ?? 15_000,
      keepaliveCountMax: 3,
      hostVerifier: (key: Buffer) => {
        const ok = fingerprintMatches(key, this.opts.hostKeySha256);
        if (!ok) mismatch = true;
        return ok;
      },
    });
  }

  private async afterReady(c: InstanceType<typeof Client>) {
    try {
      const sftp = await this.openSftp(c);
      this.home = await sftp.realpath('.');
      for (const hook of this.readyHooks) await hook();
      this.attempt = 0;
      this.setState('connected');
      this.emit('connected');
      this.opts.logger.info({ host: this.opts.host }, 'ssh connected');
    } catch (err) {
      this.opts.logger.warn({ msg: (err as Error).message }, 'ssh post-connect setup failed');
      c.end();
    }
  }

  private scheduleReconnect(slow: boolean) {
    if (this.stopped || this.timer) return;
    const max = this.opts.maxBackoffMs ?? 60_000;
    const base = slow ? max : Math.min(max, 1000 * 2 ** this.attempt);
    const delay = Math.round(base * (0.8 + Math.random() * 0.4));
    this.attempt++;
    this.timer = setTimeout(() => {
      this.timer = null;
      this.connect();
    }, delay);
    this.timer.unref();
  }

  private openSftp(c: InstanceType<typeof Client>): Promise<Sftp> {
    const p = new Promise<Sftp>((resolve, reject) => {
      c.sftp((err, s) => {
        if (err) return reject(err);
        s.on('close', () => {
          if (this.sftpPromise === p) this.sftpPromise = null;
        });
        resolve(wrapSftp(s));
      });
    });
    this.sftpPromise = p;
    p.catch(() => {
      if (this.sftpPromise === p) this.sftpPromise = null;
    });
    return p;
  }

  private requireClient(): InstanceType<typeof Client> {
    if (
      !this.client ||
      (this.state !== 'connected' && this.state !== 'connecting' && this.state !== 'reconnecting')
    ) {
      throw new SshUnavailableError(this.state);
    }
    return this.client;
  }

  /** The shared SFTP subsystem handle, reopened after reconnects. */
  async sftp(): Promise<Sftp> {
    if (this.state !== 'connected' && !this.sftpPromise) throw new SshUnavailableError(this.state);
    if (this.sftpPromise) return this.sftpPromise;
    return this.openSftp(this.requireClient());
  }

  /** Runs argv (quoted with shQuote) and collects output, bounded in time and size. */
  async exec(argv: readonly string[], o: ExecOptions = {}): Promise<ExecResult> {
    return this.execRaw(buildCommand(argv), o);
  }

  /**
   * Runs a constant command string. Only for fixed strings defined in code (monitor);
   * anything containing runtime values must go through `exec(argv)`.
   */
  async execConstant(command: string, o: ExecOptions = {}): Promise<ExecResult> {
    return this.execRaw(command, o);
  }

  private async execRaw(command: string, o: ExecOptions): Promise<ExecResult> {
    const release = await this.execSem.acquire();
    try {
      const ch = await this.openExec(command);
      return await collect(ch, o.timeoutMs ?? 30_000, o.maxBytes ?? 4 * 1024 * 1024);
    } finally {
      release();
    }
  }

  /** Streaming exec for bounded readers (search). Caller must close the channel. */
  async execStream(argv: readonly string[]): Promise<{ channel: ClientChannel; done: () => void }> {
    const release = await this.execSem.acquire();
    try {
      const channel = await this.openExec(buildCommand(argv));
      channel.once('close', release);
      return { channel, done: release };
    } catch (err) {
      release();
      throw err;
    }
  }

  private openExec(command: string, pty?: PseudoTtyOptions): Promise<ClientChannel> {
    const c = this.requireClient();
    return new Promise((resolve, reject) => {
      const done = (err: Error | undefined, ch: ClientChannel) => (err ? reject(err) : resolve(ch));
      if (pty) c.exec(command, { pty }, done);
      else c.exec(command, done);
    });
  }

  /** Interactive command with a pty (terminal running tmux). */
  async ptyExec(argv: readonly string[], pty: PseudoTtyOptions): Promise<ClientChannel> {
    return this.openExec(buildCommand(argv), pty);
  }

  /** Plain login shell (fallback when tmux is missing). */
  shell(pty: PseudoTtyOptions): Promise<ClientChannel> {
    const c = this.requireClient();
    return new Promise((resolve, reject) =>
      c.shell(pty, (err, ch) => (err ? reject(err) : resolve(ch))),
    );
  }

  /** Waits for `connected`, up to `ms`. */
  async waitConnected(ms: number): Promise<void> {
    if (this.state === 'connected') return;
    await new Promise<void>((resolve, reject) => {
      const t = setTimeout(() => {
        this.off('state', on);
        reject(new SshUnavailableError(this.state));
      }, ms);
      const on = (s: SshState) => {
        if (s === 'connected') {
          clearTimeout(t);
          this.off('state', on);
          resolve();
        }
      };
      this.on('state', on);
    });
  }
}

function collect(ch: ClientChannel, timeoutMs: number, maxBytes: number): Promise<ExecResult> {
  return new Promise((resolve) => {
    const out: Buffer[] = [];
    const err: Buffer[] = [];
    let size = 0;
    let truncated = false;
    let code: number | null = null;
    const timer = setTimeout(() => {
      truncated = true;
      ch.close();
    }, timeoutMs);
    ch.on('data', (d: Buffer) => {
      if (truncated) return;
      size += d.length;
      if (size > maxBytes) {
        truncated = true;
        ch.close();
        return;
      }
      out.push(d);
    });
    ch.stderr.on('data', (d: Buffer) => {
      if (err.reduce((n, b) => n + b.length, 0) < 64 * 1024) err.push(d);
    });
    ch.on('exit', (c: number | null) => {
      code = c;
    });
    ch.on('close', () => {
      clearTimeout(timer);
      resolve({ code, stdout: Buffer.concat(out), stderr: Buffer.concat(err), truncated });
    });
  });
}
