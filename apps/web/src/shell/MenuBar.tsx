import { useState } from 'react';
import { Lock, Search, Settings, ShieldCheck, User } from 'lucide-react';
import type { SshState } from '@deck/shared';
import { appOpenArgs } from '../apps/registry';
import { formatClock } from '../lib/format';
import { useNow } from '../lib/hooks';
import { sudoActive, useAuth } from '../stores/auth';
import { toast } from '../stores/toasts';
import { useWm, wm } from '../wm/store';
import { ContextMenu } from './ContextMenu';
import { Logo } from './Logo';
import { TransfersTray } from './TransfersTray';
import styles from './MenuBar.module.css';

const SSH_LABEL: Record<SshState, string> = {
  connected: 'Server connected',
  connecting: 'Connecting to server…',
  reconnecting: 'Reconnecting to server…',
  disconnected: 'Server disconnected',
  'hostkey-mismatch': 'Server host key mismatch: connection refused',
};

const mmss = (ms: number) => formatClock(Math.ceil(ms / 1000));

/** Top bar: brand, focused app, uploads, sudo badge, session warning, server LED, clock, user menu. */
export function MenuBar({ onPalette }: { onPalette: () => void }) {
  const st = useAuth((s) => s.state);
  const skewNow = useAuth((s) => s.now);
  const lock = useAuth((s) => s.lock);
  const dropSudo = useAuth((s) => s.dropSudo);
  const title = useWm((s) => s.windows.find((w) => w.id === s.focusedId)?.title ?? 'Deck');
  useNow(1000);
  const now = skewNow();
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);

  const sudo = sudoActive(st, now);
  const ends = [st?.expiresAt, st?.idleExpiresAt].filter((x): x is number => typeof x === 'number');
  const endsAt = ends.length ? Math.min(...ends) : null;
  const expiring = endsAt !== null && endsAt - now < 5 * 60_000;
  const ssh = st?.ssh ?? 'connecting';

  return (
    <header className={styles.bar}>
      <div className={styles.left}>
        <Logo size={18} />
        <span className={styles.appTitle}>{title}</span>
      </div>
      <div className={styles.right}>
        <button
          type="button"
          className={styles.item}
          onClick={onPalette}
          aria-label="Search apps and actions (Ctrl+K)"
        >
          <Search size={14} aria-hidden />
        </button>
        <TransfersTray />
        {sudo && st?.sudoUntil && (
          <button
            type="button"
            className={`${styles.item} ${styles.sudo}`}
            onClick={() => dropSudo().then(() => toast.info('Sudo mode ended'), toast.fail)}
            aria-label={`Sudo mode active, ${mmss(st.sudoUntil - now)} left. Click to end it now.`}
            title="Sudo mode: click to end now"
          >
            <ShieldCheck size={14} aria-hidden />
            <span className="mono">{mmss(st.sudoUntil - now)}</span>
          </button>
        )}
        {expiring && endsAt !== null && (
          <span className={`${styles.item} ${styles.warn}`} role="status">
            Locks in <span className="mono">{mmss(endsAt - now)}</span>
          </span>
        )}
        <span className={styles.item} role="img" aria-label={SSH_LABEL[ssh]} title={SSH_LABEL[ssh]}>
          <span className={styles.led} data-state={ssh} />
        </span>
        <time className={`${styles.item} ${styles.clock}`} dateTime={new Date(now).toISOString()}>
          {new Date(now).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })}
        </time>
        <button
          type="button"
          className={styles.item}
          aria-haspopup="menu"
          aria-expanded={!!menu}
          aria-label={`User menu (${st?.username ?? st?.proxyUser ?? ''})`}
          onClick={(e) => {
            const r = e.currentTarget.getBoundingClientRect();
            setMenu(menu ? null : { x: r.right - 200, y: r.bottom + 4 });
          }}
        >
          <User size={14} aria-hidden />
        </button>
      </div>
      {menu && (
        <ContextMenu
          x={menu.x}
          y={menu.y}
          label="User menu"
          onClose={() => setMenu(null)}
          items={[
            { label: 'Settings', icon: Settings, onSelect: () => wm.open(appOpenArgs('settings')) },
            'separator',
            { label: 'Lock now', icon: Lock, onSelect: () => void lock('Locked.') },
          ]}
        />
      )}
    </header>
  );
}
