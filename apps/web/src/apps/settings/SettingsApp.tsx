import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Info, LayoutGrid, Lock, Monitor, Palette, Server, type LucideIcon } from 'lucide-react';
import type { AuthState, ServerSettings, SshState } from '@deck/shared';
import { version } from '../../../package.json';
import { formatBytes, formatClock, formatDate } from '../../lib/format';
import { useNow } from '../../lib/hooks';
import { ConfirmDialog } from '../../shell/Dialog';
import { sudoActive, useAuth } from '../../stores/auth';
import { toast } from '../../stores/toasts';
import { wm } from '../../wm/store';
import type { AppProps } from '../types';
import styles from './Settings.module.css';

type SectionId = 'appearance' | 'session' | 'server' | 'desktop' | 'about';

const SECTIONS: { id: SectionId; label: string; icon: LucideIcon }[] = [
  { id: 'appearance', label: 'Appearance', icon: Palette },
  { id: 'session', label: 'Session', icon: Lock },
  { id: 'server', label: 'Server', icon: Server },
  { id: 'desktop', label: 'Desktop', icon: LayoutGrid },
  { id: 'about', label: 'About', icon: Info },
];

const THEMES: { value: ServerSettings['theme']; label: string }[] = [
  { value: 'dark', label: 'Dark' },
  { value: 'light', label: 'Light' },
  { value: 'system', label: 'System' },
];

const WALLPAPERS: { value: ServerSettings['wallpaper']; label: string }[] = [
  { value: 'grid', label: 'Grid' },
  { value: 'dusk', label: 'Dusk' },
  { value: 'plain', label: 'Plain' },
];

const SSH_TEXT: Record<SshState, string> = {
  connected: 'Connected',
  connecting: 'Connecting…',
  reconnecting: 'Reconnecting…',
  disconnected: 'Disconnected',
  'hostkey-mismatch': 'Refused: host key mismatch',
};

/** Applies settings locally at once, then saves; on failure reloads the server's values. */
function saveSettings(patch: Partial<ServerSettings>): void {
  const st = useAuth.getState().state;
  if (st) useAuth.setState({ state: { ...st, settings: { ...st.settings, ...patch } } });
  useAuth
    .getState()
    .saveSettings(patch)
    .catch((err) => {
      toast.fail(err);
      void useAuth.getState().refresh();
    });
}

/** Settings (ADR-0012): appearance, session and sudo status, server facts, layout reset, about. */
export default function SettingsApp({ mobile }: AppProps) {
  const st = useAuth((s) => s.state);
  const [section, setSection] = useState<SectionId>('appearance');
  if (!st) return <div className={styles.app}>Loading…</div>;

  const render = (id: SectionId): ReactNode => {
    switch (id) {
      case 'appearance':
        return <Appearance st={st} />;
      case 'session':
        return <Session st={st} />;
      case 'server':
        return <ServerInfo st={st} />;
      case 'desktop':
        return <Desktop />;
      case 'about':
        return <About />;
    }
  };

  if (mobile)
    return (
      <div className={`${styles.app} ${styles.stacked}`}>
        {SECTIONS.map((s) => (
          <section key={s.id} className={styles.section} aria-labelledby={`settings-${s.id}`}>
            <h2 id={`settings-${s.id}`} className={styles.h2}>
              {s.label}
            </h2>
            {render(s.id)}
          </section>
        ))}
      </div>
    );

  const current = SECTIONS.find((s) => s.id === section)!;
  return (
    <div className={`${styles.app} ${styles.split}`}>
      <nav className={styles.nav} aria-label="Settings sections">
        <ul>
          {SECTIONS.map((s) => (
            <li key={s.id}>
              <button
                type="button"
                className={styles.navItem}
                aria-current={s.id === section ? 'page' : undefined}
                onClick={() => setSection(s.id)}
              >
                <s.icon size={16} aria-hidden />
                {s.label}
              </button>
            </li>
          ))}
        </ul>
      </nav>
      <section className={styles.content} aria-labelledby="settings-current">
        <h2 id="settings-current" className={styles.h2}>
          {current.label}
        </h2>
        {render(section)}
      </section>
    </div>
  );
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className={styles.row}>
      <dt>{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}

function Appearance({ st }: { st: AuthState }) {
  const { theme, wallpaper, fontSize } = st.settings;
  const [fontText, setFontText] = useState<string | null>(null); // number input while typing
  const pending = useRef<{ timer: ReturnType<typeof setTimeout>; size: number } | null>(null);

  // Font size applies live; the save waits until the slider settles (each save is audited).
  const setFont = (n: number) => {
    if (!Number.isInteger(n) || n < 10 || n > 24) return;
    const cur = useAuth.getState().state;
    if (cur) useAuth.setState({ state: { ...cur, settings: { ...cur.settings, fontSize: n } } });
    if (pending.current) clearTimeout(pending.current.timer);
    pending.current = {
      size: n,
      timer: setTimeout(() => {
        pending.current = null;
        saveSettings({ fontSize: n });
      }, 400),
    };
  };
  useEffect(
    () => () => {
      if (!pending.current) return;
      clearTimeout(pending.current.timer);
      saveSettings({ fontSize: pending.current.size });
    },
    [],
  );

  return (
    <div className={styles.stack}>
      <fieldset className={styles.fieldset}>
        <legend className="label">Theme</legend>
        <div className={styles.radios}>
          {THEMES.map((t) => (
            <label key={t.value} className={styles.radio}>
              <input
                type="radio"
                name="deck-theme"
                value={t.value}
                checked={theme === t.value}
                onChange={() => saveSettings({ theme: t.value })}
              />
              {t.label}
            </label>
          ))}
        </div>
      </fieldset>

      <fieldset className={styles.fieldset}>
        <legend className="label">Wallpaper</legend>
        <div className={styles.wallpapers}>
          {WALLPAPERS.map((w) => (
            <label key={w.value} className={styles.wpOption}>
              <input
                type="radio"
                className="sr-only"
                name="deck-wallpaper"
                value={w.value}
                checked={wallpaper === w.value}
                onChange={() => saveSettings({ wallpaper: w.value })}
              />
              <span className={styles.thumbBox}>
                <span className={`wallpaper ${styles.thumb}`} data-wallpaper={w.value} />
              </span>
              {w.label}
            </label>
          ))}
        </div>
      </fieldset>

      <div className="field">
        <label htmlFor="deck-font-size">Font size (px)</label>
        <div className={styles.font}>
          <input
            type="range"
            className={styles.range}
            min={10}
            max={24}
            step={1}
            value={fontSize}
            onChange={(e) => setFont(Number(e.target.value))}
            aria-label="Font size slider"
          />
          <input
            id="deck-font-size"
            className={`input ${styles.number}`}
            type="number"
            min={10}
            max={24}
            step={1}
            value={fontText ?? String(fontSize)}
            onChange={(e) => {
              setFontText(e.target.value);
              setFont(Number(e.target.value));
            }}
            onBlur={() => setFontText(null)}
          />
        </div>
      </div>
    </div>
  );
}

function Countdown({ at, now }: { at: number | null; now: number }) {
  if (at === null) return <>—</>;
  return (
    <>
      {formatDate(at)} <span className="muted">(in </span>
      <span className="mono">{formatClock((at - now) / 1000)}</span>
      <span className="muted">)</span>
    </>
  );
}

function Session({ st }: { st: AuthState }) {
  useNow(1000);
  const now = useAuth.getState().now();
  const sudo = sudoActive(st, now);
  return (
    <div className={styles.stack}>
      <dl className={styles.dl}>
        <Row label="Signed in through proxy as">{st.proxyUser}</Row>
        <Row label="Deck user">{st.username ?? '—'}</Row>
        <Row label="Session ends at">
          <Countdown at={st.expiresAt} now={now} />
        </Row>
        <Row label="Idle lock">
          <span>
            after {st.idleMinutes} min without activity, next at{' '}
            <Countdown at={st.idleExpiresAt} now={now} />
          </span>
        </Row>
        <Row label="Sudo mode">
          {sudo && st.sudoUntil ? (
            <span className={styles.sudo}>
              Active, ends at <Countdown at={st.sudoUntil} now={now} />
            </span>
          ) : (
            <span className="muted">
              Off. Deck asks for your password before dangerous actions.
            </span>
          )}
        </Row>
      </dl>
      <div className={styles.buttons}>
        {sudo && (
          <button
            type="button"
            className="btn"
            onClick={() =>
              useAuth
                .getState()
                .dropSudo()
                .then(() => toast.info('Sudo mode ended'), toast.fail)
            }
          >
            End sudo mode
          </button>
        )}
        <button
          type="button"
          className="btn btn-primary"
          onClick={() => void useAuth.getState().lock('Locked.')}
        >
          <Lock size={14} aria-hidden />
          Lock now
        </button>
      </div>
    </div>
  );
}

function ServerInfo({ st }: { st: AuthState }) {
  return (
    <dl className={styles.dl}>
      <Row label="SSH connection">
        <span className={styles.ssh} data-state={st.ssh}>
          {SSH_TEXT[st.ssh]}
        </span>
      </Row>
      <Row label="tmux">
        {st.capabilities.tmux ? 'Available (terminals persist)' : 'Not available'}
      </Row>
      <Row label="Roots">
        <ul className={styles.paths}>
          {st.roots.map((r) => (
            <li key={r} className="mono">
              {r}
            </li>
          ))}
        </ul>
      </Row>
      <Row label="Home">
        <span className="mono">{st.home}</span>
      </Row>
      <Row label="Trash folder">
        <span className="mono">{st.trashDir}</span>
      </Row>
      <Row label="Upload limit">{formatBytes(st.maxUploadBytes)}</Row>
      <Row label="Editable file limit">{formatBytes(st.maxEditBytes)}</Row>
    </dl>
  );
}

function Desktop() {
  const [confirm, setConfirm] = useState(false);
  return (
    <div className={styles.stack}>
      <p className={styles.p}>
        Forget the saved window positions and sizes on this device and reload Deck.
      </p>
      <div className={styles.buttons}>
        <button type="button" className="btn" onClick={() => setConfirm(true)}>
          <Monitor size={14} aria-hidden />
          Reset window layout
        </button>
      </div>
      {confirm && (
        <ConfirmDialog
          title="Reset window layout?"
          message="All windows close and Deck reloads. Unsaved changes in open editors are lost."
          confirmLabel="Reset and reload"
          danger
          onCancel={() => setConfirm(false)}
          onConfirm={() => {
            wm.clearSaved();
            location.reload();
          }}
        />
      )}
    </div>
  );
}

function About() {
  return (
    <div className={styles.stack}>
      <p className={styles.p}>
        Deck <span className="mono">{version}</span>. A private desktop for one server.
      </p>
      <p className={styles.p}>Fonts are bundled with Deck under the SIL Open Font License:</p>
      <ul className={styles.links}>
        <li>
          <a href="/licenses/Inter-OFL.txt" target="_blank" rel="noopener">
            Inter licence
          </a>
        </li>
        <li>
          <a href="/licenses/JetBrainsMono-OFL.txt" target="_blank" rel="noopener">
            JetBrains Mono licence
          </a>
        </li>
      </ul>
    </div>
  );
}
