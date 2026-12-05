import { useEffect } from 'react';
import { installZoomGuard } from './lib/zoomGuard';
import { useAuth } from './stores/auth';
import { Desktop } from './shell/Desktop';
import { LockScreen } from './shell/LockScreen';
import { Logo } from './shell/Logo';
import { SudoDialog } from './shell/SudoDialog';
import { Toasts } from './shell/Toasts';

/** Auth gate: lock screen until Deck's own password is entered (ADR-0004, ADR-0005). */
export function App() {
  const status = useAuth((s) => s.status);
  const refresh = useAuth((s) => s.refresh);
  const theme = useAuth((s) => s.state?.settings.theme ?? 'system');
  const fontSize = useAuth((s) => s.state?.settings.fontSize ?? 14);
  const sudoPrompt = useAuth((s) => s.sudoPrompt);

  useEffect(() => installZoomGuard(), []);

  useEffect(() => {
    void refresh();
    // Keeps the server LED, sudo badge and expiry warning current; a 401 locks the UI.
    const t = setInterval(() => void refresh(), 30_000);
    const onVisible = () => document.visibilityState === 'visible' && void refresh();
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      clearInterval(t);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [refresh]);

  useEffect(() => {
    const root = document.documentElement;
    if (theme === 'system') delete root.dataset.theme;
    else root.dataset.theme = theme;
    root.style.setProperty('--app-font-size', `${fontSize}px`);
  }, [theme, fontSize]);

  return (
    <>
      {status === 'loading' && (
        <main className="splash" aria-busy="true">
          <Logo size={48} title="Deck is loading" />
        </main>
      )}
      {status === 'denied' && (
        <main className="splash">
          <Logo size={48} />
          <p>Access denied.</p>
        </main>
      )}
      {status === 'locked' && <LockScreen />}
      {status === 'ok' && <Desktop />}
      {sudoPrompt && <SudoDialog />}
      <Toasts />
    </>
  );
}
