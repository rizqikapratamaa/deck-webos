import { useRef, useState } from 'react';
import { ShieldAlert } from 'lucide-react';
import { useAuth } from '../stores/auth';
import { Dialog } from './Dialog';

/** Step-up prompt (ADR-0005): opened by the API client when an action needs sudo mode. */
export function SudoDialog() {
  const enterSudo = useAuth((s) => s.enterSudo);
  const cancel = useAuth((s) => s.cancelSudo);
  const minutes = useAuth((s) => s.state?.idleMinutes);
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  void minutes;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await enterSudo(password);
    } catch (err) {
      setError((err as Error).message);
      setPassword('');
      input.current?.focus();
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog title="Confirm it is you" onClose={cancel} initialFocus={input} width={400}>
      <form onSubmit={submit} style={{ display: 'grid', gap: 'var(--s-3)' }}>
        <p style={{ margin: 0, display: 'flex', gap: 'var(--s-2)' }}>
          <ShieldAlert size={18} aria-hidden style={{ color: 'var(--c-warn)', flex: 'none' }} />
          <span>
            This action needs sudo mode. Enter your Deck password; sudo mode ends automatically
            after a few minutes.
          </span>
        </p>
        <div className="field">
          <label htmlFor="sudo-pass">Deck password</label>
          <input
            id="sudo-pass"
            ref={input}
            className="input"
            type="password"
            autoComplete="current-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            required
          />
        </div>
        {error && (
          <p
            role="alert"
            style={{ margin: 0, color: 'var(--c-danger)', fontSize: 'var(--text-sm)' }}
          >
            {error}
          </p>
        )}
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 'var(--s-2)' }}>
          <button type="button" className="btn" onClick={cancel}>
            Cancel
          </button>
          <button type="submit" className="btn btn-primary" disabled={busy || !password}>
            {busy ? 'Checking…' : 'Enter sudo mode'}
          </button>
        </div>
      </form>
    </Dialog>
  );
}
