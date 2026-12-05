import { useEffect, useRef, useState } from 'react';
import { ExternalLink, RotateCw } from 'lucide-react';
import { useAuth } from '../../stores/auth';
import { wm } from '../../wm/store';
import type { AppProps } from '../types';
import styles from './Hermes.module.css';

/**
 * Hermes Agent's Webapp in a window (ADR-0023). It is its own origin behind Authelia and its
 * own sign-in; Deck only frames it. The sandbox keeps it from navigating Deck's page.
 */
export default function HermesApp({ win, active }: AppProps) {
  const url = useAuth((s) => s.state?.hermesUrl ?? null);
  const frame = useRef<HTMLIFrameElement>(null);
  const [reload, setReload] = useState(0);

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
          Hermes is not configured. Set HERMES_URL in Deck's .env (docs/HERMES.md).
        </p>
      </div>
    );

  return (
    <div className={styles.root}>
      <div className={styles.bar}>
        <span className={`${styles.origin} muted mono`}>{url}</span>
        <button
          type="button"
          className="icon-btn"
          aria-label="Reload Hermes"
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
          aria-label="Open Hermes in a new tab"
          title="Open in a new tab"
        >
          <ExternalLink size={16} aria-hidden />
        </a>
      </div>
      <iframe
        key={reload}
        ref={frame}
        className={styles.frame}
        src={`${url}/`}
        title="Hermes Agent"
        sandbox="allow-scripts allow-same-origin allow-forms allow-popups allow-popups-to-escape-sandbox allow-downloads allow-modals"
        allow="clipboard-read; clipboard-write"
        referrerPolicy="no-referrer"
      />
    </div>
  );
}
