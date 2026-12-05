import { create } from 'zustand';
import type { AuthState, ServerSettings } from '@deck/shared';
import { api, ApiError, setApiHooks } from '../api/client';

/**
 * Session state (ADR-0005). `status`:
 *  loading: first /api/auth/state in flight
 *  locked:  Deck password needed (lock screen)
 *  ok:      unlocked
 *  denied:  the proxy layer refused us (should not happen behind Authelia)
 */
export type AuthStatus = 'loading' | 'locked' | 'ok' | 'denied';

interface AuthStore {
  status: AuthStatus;
  state: AuthState | null;
  /** Server clock minus local clock, so countdowns are right on skewed devices. */
  skew: number;
  lockReason: string | null;
  sudoPrompt: { resolve: (ok: boolean) => void } | null;
  refresh(): Promise<void>;
  login(username: string, password: string): Promise<void>;
  lock(reason?: string): Promise<void>;
  requestSudo(): Promise<boolean>;
  enterSudo(password: string): Promise<void>;
  cancelSudo(): void;
  dropSudo(): Promise<void>;
  saveSettings(s: Partial<ServerSettings>): Promise<void>;
  now(): number;
}

export const useAuth = create<AuthStore>((set, get) => ({
  status: 'loading',
  state: null,
  skew: 0,
  lockReason: null,
  sudoPrompt: null,

  now: () => Date.now() + get().skew,

  async refresh() {
    try {
      const state = await api<AuthState>('/api/auth/state', { noLock: true });
      set({ state, skew: state.now - Date.now(), status: state.stage === 'ok' ? 'ok' : 'locked' });
    } catch (err) {
      if (err instanceof ApiError && err.status === 403) set({ status: 'denied' });
      else if (get().status === 'loading')
        set({ status: 'locked', lockReason: (err as Error).message });
    }
  },

  async login(username, password) {
    await api('/api/auth/login', { method: 'POST', json: { username, password }, noLock: true });
    set({ lockReason: null });
    await get().refresh();
  },

  async lock(reason) {
    await api('/api/auth/logout', { method: 'POST', noLock: true }).catch(() => undefined);
    set({ status: 'locked', lockReason: reason ?? null });
    await get().refresh();
  },

  requestSudo() {
    const pending = get().sudoPrompt;
    if (pending) pending.resolve(false);
    return new Promise<boolean>((resolve) => set({ sudoPrompt: { resolve } }));
  },

  async enterSudo(password) {
    await api('/api/auth/sudo', {
      method: 'POST',
      json: { password },
      noLock: true,
      noSudoRetry: true,
    });
    await get().refresh();
    get().sudoPrompt?.resolve(true);
    set({ sudoPrompt: null });
  },

  cancelSudo() {
    get().sudoPrompt?.resolve(false);
    set({ sudoPrompt: null });
  },

  async dropSudo() {
    await api('/api/auth/sudo/drop', { method: 'POST' });
    await get().refresh();
  },

  async saveSettings(s) {
    const settings = await api<ServerSettings>('/api/settings', { method: 'PUT', json: s });
    const st = get().state;
    if (st) set({ state: { ...st, settings } });
  },
}));

setApiHooks({
  onLocked: (message) => {
    const s = useAuth.getState();
    if (s.status === 'ok') useAuth.setState({ status: 'locked', lockReason: message });
    void s.refresh();
  },
  requestSudo: () => useAuth.getState().requestSudo(),
});

/** Sudo mode helper: true if active right now. */
export function sudoActive(st: AuthState | null, now: number): boolean {
  return !!st?.sudoUntil && st.sudoUntil > now;
}
