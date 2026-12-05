import { useEffect, useRef, useState, type ReactNode } from 'react';
import { isValidName, type FsEntry } from '@deck/shared';
import { api, enc } from '../../api/client';
import { Dialog } from '../../shell/Dialog';
import { formatBytes, formatDate, modeString } from '../../lib/format';
import { toast } from '../../stores/toasts';
import { isDir, parseOctal, toOctal } from './logic';
import styles from './Files.module.css';

export type ConflictChoice = { policy: 'overwrite' | 'rename' | 'skip' | 'cancel'; all: boolean };

/** Replace / Keep both / Skip prompt as an awaitable function plus the element to render. */
export function useConflictPrompt(): {
  ask: (name: string, multi: boolean) => Promise<ConflictChoice>;
  element: ReactNode;
} {
  const [req, setReq] = useState<{
    name: string;
    multi: boolean;
    resolve: (c: ConflictChoice) => void;
  } | null>(null);
  const [all, setAll] = useState(false);
  const ask = (name: string, multi: boolean) =>
    new Promise<ConflictChoice>((resolve) => {
      setAll(false);
      setReq({ name, multi, resolve });
    });
  const pick = (policy: ConflictChoice['policy']) => {
    req?.resolve({ policy, all: policy !== 'cancel' && all });
    setReq(null);
  };
  const element = req && (
    <Dialog
      title="Name conflict"
      role="alertdialog"
      width={440}
      onClose={() => pick('cancel')}
      footer={
        <>
          <button type="button" className="btn" onClick={() => pick('skip')}>
            Skip
          </button>
          <button type="button" className="btn" onClick={() => pick('rename')}>
            Keep both
          </button>
          <button type="button" className="btn btn-primary" onClick={() => pick('overwrite')}>
            Replace
          </button>
        </>
      }
    >
      <p className={styles.dlgText}>
        <strong>{req.name}</strong> already exists here. Replace moves the existing item to the
        Trash; Keep both adds a number to the new name.
      </p>
      {req.multi && (
        <label className={styles.check}>
          <input type="checkbox" checked={all} onChange={(e) => setAll(e.target.checked)} />
          Apply to all remaining conflicts
        </label>
      )}
    </Dialog>
  );
  return { ask, element };
}

/** Name prompt for new folders and files. */
export function NameDialog(props: {
  title: string;
  confirmLabel: string;
  taken: Set<string>;
  /** Starting value (rename). */
  initial?: string;
  onSubmit: (name: string) => void;
  onClose: () => void;
}) {
  const [name, setName] = useState(props.initial ?? '');
  const input = useRef<HTMLInputElement>(null);
  const error = !name
    ? null
    : !isValidName(name)
      ? 'Names cannot be "." or "..", or contain "/".'
      : props.taken.has(name)
        ? 'Something with that name already exists.'
        : null;
  const ok = !!name && !error;
  return (
    <Dialog
      title={props.title}
      onClose={props.onClose}
      width={400}
      initialFocus={input}
      footer={
        <>
          <button type="button" className="btn" onClick={props.onClose}>
            Cancel
          </button>
          <button type="submit" form="files-name-form" className="btn btn-primary" disabled={!ok}>
            {props.confirmLabel}
          </button>
        </>
      }
    >
      <form
        id="files-name-form"
        className="field"
        onSubmit={(e) => {
          e.preventDefault();
          if (ok) props.onSubmit(name);
        }}
      >
        <label htmlFor="files-name-input">Name</label>
        <input
          ref={input}
          id="files-name-input"
          className="input"
          value={name}
          autoComplete="off"
          spellCheck={false}
          aria-invalid={!!error}
          aria-describedby="files-name-error"
          onChange={(e) => setName(e.target.value)}
        />
        <span id="files-name-error" className={styles.err} role="status">
          {error}
        </span>
      </form>
    </Dialog>
  );
}

const WHO = [
  ['Owner', 6],
  ['Group', 3],
  ['Others', 0],
] as const;
const PERM = [
  ['Read', 4],
  ['Write', 2],
  ['Execute', 1],
] as const;

/** Stat details plus a chmod editor (octal text and rwx checkboxes kept in sync). */
export function PropertiesDialog(props: {
  path: string;
  signal: AbortSignal;
  onClose: () => void;
  onChanged: () => void;
}) {
  const { path, signal, onClose } = props;
  const [st, setSt] = useState<FsEntry | null>(null);
  const [octal, setOctal] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const ctrl = new AbortController();
    api<FsEntry>(`/api/fs/stat?path=${enc(path)}`, {
      signal: AbortSignal.any([signal, ctrl.signal]),
    })
      .then((e) => {
        setSt(e);
        setOctal(toOctal(e.mode));
      })
      .catch((err: unknown) => {
        if ((err as Error).name === 'AbortError') return;
        toast.fail(err);
        onClose();
      });
    return () => ctrl.abort();
  }, [path, signal, onClose]);

  const mode = parseOctal(octal);
  const apply = async () => {
    if (mode === null || !st) return;
    setBusy(true);
    try {
      await api('/api/fs/chmod', { method: 'POST', json: { path, mode }, signal });
      setSt({ ...st, mode });
      toast.ok(`Permissions of ${st.name} set to ${toOctal(mode)}`);
      props.onChanged();
    } catch (err) {
      toast.fail(err);
    } finally {
      setBusy(false);
    }
  };

  const row = (k: string, v: ReactNode) => (
    <>
      <dt>{k}</dt>
      <dd>{v}</dd>
    </>
  );
  const canChmod = st && st.type !== 'symlink';

  return (
    <Dialog
      title={st ? `${st.name} properties` : 'Properties'}
      onClose={onClose}
      width={460}
      footer={
        <>
          <button type="button" className="btn" onClick={onClose}>
            Close
          </button>
          {canChmod && (
            <button
              type="button"
              className="btn btn-primary"
              disabled={busy || mode === null || mode === st.mode}
              onClick={() => void apply()}
            >
              Apply permissions
            </button>
          )}
        </>
      }
    >
      {!st ? (
        <p className="muted">Loading…</p>
      ) : (
        <>
          <dl className={styles.props}>
            {row('Path', <span className="mono">{st.path}</span>)}
            {row(
              'Type',
              st.type === 'symlink'
                ? `symlink to ${st.targetType ?? 'unknown or outside roots'}`
                : st.type,
            )}
            {row('Size', isDir(st) ? 'Not computed for folders' : formatBytes(st.size))}
            {row('Modified', formatDate(st.mtime))}
            {row('Owner', `${st.user ?? st.uid} (${st.uid})`)}
            {row('Group', `${st.group ?? st.gid} (${st.gid})`)}
            {row(
              'Mode',
              <span className="mono">
                {toOctal(st.mode)} {modeString(st.mode)}
              </span>,
            )}
            {st.target !== null && row('Target', <span className="mono">{st.target}</span>)}
          </dl>
          {canChmod && (
            <fieldset className={styles.chmod}>
              <legend>Permissions</legend>
              <div className="field">
                <label htmlFor="files-octal">Octal mode</label>
                <input
                  id="files-octal"
                  className="input mono"
                  value={octal}
                  inputMode="numeric"
                  maxLength={4}
                  aria-invalid={mode === null}
                  onChange={(e) => setOctal(e.target.value)}
                />
              </div>
              <table className={styles.bits}>
                <thead>
                  <tr>
                    <th scope="col">
                      <span className="sr-only">Who</span>
                    </th>
                    {PERM.map(([p]) => (
                      <th key={p} scope="col">
                        {p}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {WHO.map(([who, shift]) => (
                    <tr key={who}>
                      <th scope="row">{who}</th>
                      {PERM.map(([p, bit]) => (
                        <td key={p}>
                          <input
                            type="checkbox"
                            aria-label={`${who} ${p.toLowerCase()}`}
                            disabled={mode === null}
                            checked={mode !== null && (mode & (bit << shift)) !== 0}
                            onChange={() => setOctal(toOctal((mode ?? 0) ^ (bit << shift)))}
                          />
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
              <p className="muted">Changing permissions needs sudo mode.</p>
            </fieldset>
          )}
        </>
      )}
    </Dialog>
  );
}
