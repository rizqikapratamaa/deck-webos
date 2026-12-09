import { useEffect, useRef, useState } from 'react';
import { ExternalLink, RotateCw } from 'lucide-react';
import type { EmbedApp } from '@deck/shared';
import { useAuth } from '../../stores/auth';
import { wm } from '../../wm/store';
import { APPS } from '../registry';
import type { AppProps } from '../types';
import styles from './Frame.module.css';

const ENV: Record<EmbedApp, string> = {
  hermes: 'HERMES_URL',
  vscode: 'VSCODE_URL',
  opencode: 'OPENCODE_URL',
};

/**
 * An app on its own origin (Hermes, VS Code, OpenCode) in a window (ADR-0023). Each sits behind
 * Authelia and its own sign-in; Deck only frames it. The sandbox keeps it from navigating Deck.
 */
export default function FrameApp({ win, active }: AppProps) {
  const app = win.app as EmbedApp;
  const url = useAuth((s) => s.state?.embeds[app] ?? null);
  const frame = useRef<HTMLIFrameElement>(null);
  const [reload, setReload] = useState(0);
  const title = APPS[app].title;
  const [blocked, setBlocked] = useState(false);

  // Deck's CSP is fixed when the page loads: an app turned on later stays blocked until a reload.
  useEffect(() => {
    if (!url) return;
    const onViolation = (e: SecurityPolicyViolationEvent) => {
      if (e.effectiveDirective === 'frame-src' && e.blockedURI.startsWith(url)) setBlocked(true);
    };
    document.addEventListener('securitypolicyviolation', onViolation);
    return () => document.removeEventListener('securitypolicyviolation', onViolation);
  }, [url]);

  // A click inside the frame never reaches Deck; the window blurring onto the frame does.
  useEffect(() => {
    if (active) return;
    const onBlur = () =>
      setTimeout(() => {
        if (document.activeElement === frame.current) wm.focus(win.id);
      });
    window.addEventListener('blur', onBlur);
    return () => window.removeEventListener('blur', onBlur);
  }, [active, win.id]);

  if (!url)
    return (
      <div className={styles.root}>
        <p className={`${styles.empty} muted`}>
          {title} is not configured. Set {ENV[app]} in Deck&apos;s .env (docs/EMBEDDED-APPS.md).
        </p>
      </div>
    );

  if (blocked)
    return (
      <div className={styles.root}>
        <div className={`${styles.empty} muted`}>
          <p>
            {title} was turned on after Deck loaded.{' '}
            <button type="button" className="btn" onClick={() => location.reload()}>
              Reload Deck
            </button>
          </p>
        </div>
      </div>
    );

  return (
    <div className={styles.root}>
      <div className={styles.bar}>
        <span className={`${styles.origin} muted mono`}>{url}</span>
        <button
          type="button"
          className="icon-btn"
          aria-label={`Reload ${title}`}
          title="Reload"
          onClick={() => setReload((n) => n + 1)}
        >
          <RotateCw size={16} aria-hidden />
        </button>
        <a
          className="icon-btn"
          href={url}
          target="_blank"
          rel="noopener noreferrer"
          aria-label={`Open ${title} in a new tab`}
          title="Open in a new tab (for a first sign-in)"
        >
          <ExternalLink size={16} aria-hidden />
        </a>
      </div>
      <iframe
        key={reload}
        ref={frame}
        className={styles.frame}
        src={`${url}/`}
        title={title}
        sandbox="allow-scripts allow-same-origin allow-forms allow-popups allow-popups-to-escape-sandbox allow-downloads allow-modals"
        allow="clipboard-read; clipboard-write"
        referrerPolicy="no-referrer"
      />
    </div>
  );
}
