import { createHash, randomBytes } from 'node:crypto';
import type { ClientChannel } from 'ssh2';
import { TMUX_SESSION_PREFIX, TMUX_SOCKET_NAME, type TermInfo } from '@deck/shared';
import type { Db } from '../db/db.js';
import type { Log } from '../log.js';
import type { SshManager } from '../ssh/connection.js';
import { HttpError } from '../http/errors.js';

/**
 * Terminal sessions (ADR-0008). With tmux on the host each terminal is a tmux session
 * `deck-<id>` on the dedicated server socket `-L deck`; closing the WebSocket detaches.
 * Without tmux, the terminal is a plain login shell that lives as long as its WebSocket.
 */

const TICKET_TTL_MS = 30_000;
const ID_RE = /^[a-f0-9]{12}$/;

interface Ticket {
  termId: string;
  sessionId: string;
  expires: number;
}

export interface TmuxSessionRow {
  id: string;
  createdAt: number;
  attached: number;
  lastActivity: number;
}

/** Parses `tmux list-sessions -F '#{session_name}\t#{session_created}\t#{session_attached}\t#{session_activity}'`. */
export function parseTmuxList(out: string): TmuxSessionRow[] {
  const rows: TmuxSessionRow[] = [];
  for (const line of out.split('\n')) {
    const [name, created, attached, activity] = line.split('\t');
    if (!name?.startsWith(TMUX_SESSION_PREFIX)) continue;
    const id = name.slice(TMUX_SESSION_PREFIX.length);
    if (!ID_RE.test(id)) continue;
    rows.push({
      id,
      createdAt: Number(created) * 1000,
      attached: Number(attached) || 0,
      lastActivity: Number(activity) * 1000,
    });
  }
  return rows;
}

const tmuxBase = ['tmux', '-u', '-L', TMUX_SOCKET_NAME] as const;

export class TerminalGateway {
  tmuxAvailable = false;
  private tickets = new Map<string, Ticket>();
  /** Live channels per terminal (both modes); used for "attached" without tmux and for kill. */
  private live = new Map<string, Set<ClientChannel>>();
  private ephemeral = new Map<string, number>();

  constructor(
    private readonly ssh: SshManager,
    private readonly db: Db,
    private readonly maxSessions: number,
    private readonly orphanMs: number,
    private readonly log: Log,
    private readonly now: () => number = Date.now,
  ) {}

  /** Capability detection, run after each SSH connect. */
  async detect(): Promise<void> {
    const r = await this.ssh.exec(['tmux', '-V'], { timeoutMs: 10_000 }).catch(() => null);
    this.tmuxAvailable = r?.code === 0;
    this.log.info({ tmux: this.tmuxAvailable }, 'terminal capabilities');
  }

  private async tmuxSessions(): Promise<TmuxSessionRow[]> {
    const r = await this.ssh.exec(
      [
        ...tmuxBase,
        'list-sessions',
        '-F',
        '#{session_name}\t#{session_created}\t#{session_attached}\t#{session_activity}',
      ],
      { timeoutMs: 10_000 },
    );
    // Exit code 1 + "no server running" simply means there are no sessions.
    if (r.code !== 0) return [];
    return parseTmuxList(r.stdout.toString('utf8'));
  }

  async list(): Promise<TermInfo[]> {
    if (!this.tmuxAvailable) {
      return [...this.ephemeral].map(([id, createdAt]) => ({
        id,
        createdAt,
        attached: this.live.get(id)?.size ?? 0,
        lastActivity: createdAt,
        persistent: false,
      }));
    }
    return (await this.tmuxSessions()).map((s) => ({ ...s, persistent: true }));
  }

  async exists(id: string): Promise<boolean> {
    if (!ID_RE.test(id)) return false;
    if (!this.tmuxAvailable) return this.ephemeral.has(id);
    return (await this.tmuxSessions()).some((s) => s.id === id);
  }

  async create(): Promise<string> {
    const count = (await this.list()).length + this.pendingCreates();
    if (count >= this.maxSessions) {
      throw new HttpError(
        409,
        'too_many_terminals',
        `At most ${this.maxSessions} terminal sessions; close one first`,
      );
    }
    const id = randomBytes(6).toString('hex');
    this.db
      .prepare('INSERT INTO terminals (id, created_at, last_detach_at) VALUES (?, ?, NULL)')
      .run(id, this.now());
    if (!this.tmuxAvailable) this.ephemeral.set(id, this.now());
    this.pending.set(id, this.now());
    return id;
  }

  /** Terminals created but not attached yet (tmux creates the session on first attach). */
  private pending = new Map<string, number>();
  private pendingCreates(): number {
    for (const [id, at] of this.pending)
      if (this.now() - at > TICKET_TTL_MS * 2) this.pending.delete(id);
    return this.tmuxAvailable ? this.pending.size : 0;
  }

  isPending(id: string): boolean {
    return this.pending.has(id);
  }

  issueTicket(termId: string, sessionId: string): string {
    const t = randomBytes(32).toString('base64url');
    const n = this.now();
    for (const [k, v] of this.tickets) if (v.expires < n) this.tickets.delete(k);
    this.tickets.set(createHash('sha256').update(t).digest('hex'), {
      termId,
      sessionId,
      expires: n + TICKET_TTL_MS,
    });
    return t;
  }

  /** Single use: the ticket is deleted whether or not it matches. */
  consumeTicket(ticket: string | undefined, termId: string, sessionId: string): boolean {
    if (!ticket || ticket.length > 100) return false;
    const key = createHash('sha256').update(ticket).digest('hex');
    const t = this.tickets.get(key);
    this.tickets.delete(key);
    return !!t && t.termId === termId && t.sessionId === sessionId && t.expires >= this.now();
  }

  async attach(id: string, cols: number, rows: number): Promise<ClientChannel> {
    if (!ID_RE.test(id)) throw new HttpError(400, 'bad_request', 'Bad terminal id');
    const pty = { term: 'xterm-256color', cols, rows, width: 0, height: 0 };
    const ch = this.tmuxAvailable
      ? await this.ssh.ptyExec(
          [...tmuxBase, 'new-session', '-A', '-s', `${TMUX_SESSION_PREFIX}${id}`],
          pty,
        )
      : await this.ssh.shell(pty);
    this.pending.delete(id);
    let set = this.live.get(id);
    if (!set) this.live.set(id, (set = new Set()));
    set.add(ch);
    ch.once('close', () => {
      set.delete(ch);
      if (set.size === 0) {
        this.live.delete(id);
        if (!this.tmuxAvailable) {
          this.ephemeral.delete(id);
          this.db.prepare('DELETE FROM terminals WHERE id = ?').run(id);
        } else {
          this.db
            .prepare('UPDATE terminals SET last_detach_at = ? WHERE id = ?')
            .run(this.now(), id);
        }
      }
    });
    return ch;
  }

  async kill(id: string): Promise<boolean> {
    if (!ID_RE.test(id)) return false;
    for (const ch of this.live.get(id) ?? []) ch.close();
    this.pending.delete(id);
    this.db.prepare('DELETE FROM terminals WHERE id = ?').run(id);
    if (!this.tmuxAvailable) return this.ephemeral.delete(id);
    // `=name` makes tmux match the session name exactly.
    const r = await this.ssh.exec(
      [...tmuxBase, 'kill-session', '-t', `=${TMUX_SESSION_PREFIX}${id}`],
      { timeoutMs: 10_000 },
    );
    return r.code === 0;
  }

  /**
   * Kills tmux sessions without clients detached for longer than TERMINAL_ORPHAN_HOURS,
   * then the oldest detached ones above TERMINAL_MAX_SESSIONS. Returns killed ids.
   */
  async janitor(): Promise<string[]> {
    if (!this.tmuxAvailable) return [];
    const sessions = await this.tmuxSessions();
    const detachRows = new Map(
      (
        this.db.prepare('SELECT id, last_detach_at FROM terminals').all() as {
          id: string;
          last_detach_at: number | null;
        }[]
      ).map((r) => [r.id, r.last_detach_at]),
    );
    const t = this.now();
    const killed: string[] = [];
    const detached = sessions
      .filter((s) => s.attached === 0 && !this.live.has(s.id))
      .map((s) => ({ id: s.id, since: detachRows.get(s.id) ?? s.lastActivity }));
    for (const d of detached) {
      if (t - d.since > this.orphanMs && (await this.kill(d.id))) killed.push(d.id);
    }
    let remaining = sessions.length - killed.length;
    const oldest = detached.filter((d) => !killed.includes(d.id)).sort((a, b) => a.since - b.since);
    for (const d of oldest) {
      if (remaining <= this.maxSessions) break;
      if (await this.kill(d.id)) {
        killed.push(d.id);
        remaining--;
      }
    }
    // Forget rows for sessions that no longer exist in tmux.
    const alive = new Set(sessions.map((s) => s.id));
    for (const id of detachRows.keys()) {
      if (!alive.has(id) && !this.pending.has(id) && !this.live.has(id)) {
        this.db.prepare('DELETE FROM terminals WHERE id = ?').run(id);
      }
    }
    return killed;
  }
}
