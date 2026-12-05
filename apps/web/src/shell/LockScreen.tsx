import { useRef, useState } from 'react';
import { Lock } from 'lucide-react';
import { useAuth } from '../stores/auth';
import { Logo } from './Logo';
import styles from './LockScreen.module.css';

/** Deck's own lock screen (Layer B, ADR-0004). Shown on 401, never Authelia's. */
export function LockScreen() {
  const st = useAuth((s) => s.state);
  const reason = useAuth((s) => s.lockReason);
  const login = useAuth((s) => s.login);
  const [username, setUsername] = useState(st?.username ?? st?.proxyUser ?? '');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const pw = useRef<HTMLInputElement>(null);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await login(username, password);
    } catch (err) {
      setError((err as Error).message);
      setPassword('');
      pw.current?.focus();
    } finally {
      setBusy(false);
    }
  };

  return (
    <main className={styles.lock}>
      <form className={styles.card} onSubmit={submit} aria-labelledby="lock-title">
        <div className={styles.brand}>
          <Logo size={40} />
          <h1 id="lock-title" className={styles.title}>
            Deck is locked
          </h1>
          {st?.proxyUser && <p className="muted">Signed in to the gateway as {st.proxyUser}</p>}
        </div>
        {reason && !error && (
          <p className={styles.info} role="status">
            {reason}
          </p>
        )}
        <div className="field">
          <label htmlFor="lock-user">Username</label>
          <input
            id="lock-user"
            className="input"
            autoComplete="username"
            autoCapitalize="none"
            spellCheck={false}
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            required
          />
        </div>
        <div className="field">
          <label htmlFor="lock-pass">Deck password</label>
          <input
            id="lock-pass"
            ref={pw}
            className="input"
            type="password"
            autoComplete="current-password"
            autoFocus
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            required
          />
        </div>
        {error && (
          <p className={styles.error} role="alert">
            {error}
          </p>
        )}
        <button className="btn btn-primary" type="submit" disabled={busy || !password}>
          <Lock size={15} aria-hidden /> {busy ? 'Unlocking…' : 'Unlock'}
        </button>
      </form>
    </main>
  );
}
