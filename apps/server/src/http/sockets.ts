import type { WebSocket } from 'ws';

/** Tracks open WebSockets per Deck session so expiry/logout closes them at once (ADR-0005). */
export class SocketRegistry {
  private bySession = new Map<string, Set<WebSocket>>();

  add(sessionId: string, ws: WebSocket): void {
    let set = this.bySession.get(sessionId);
    if (!set) this.bySession.set(sessionId, (set = new Set()));
    set.add(ws);
    ws.once('close', () => {
      set.delete(ws);
      if (set.size === 0) this.bySession.delete(sessionId);
    });
  }

  closeSession(sessionId: string, code: number, reason: string): void {
    for (const ws of this.bySession.get(sessionId) ?? []) ws.close(code, reason);
  }

  closeAll(code: number, reason: string): void {
    for (const set of this.bySession.values()) for (const ws of set) ws.close(code, reason);
  }

  count(): number {
    let n = 0;
    for (const s of this.bySession.values()) n += s.size;
    return n;
  }
}
