import { useEffect, useRef, useState } from 'react';
import { Download, Expand, Music, Repeat } from 'lucide-react';
import { baseName } from '@deck/shared';
import { download, rawUrl } from '../../api/client';
import { wm } from '../../wm/store';
import type { AppProps } from '../types';
import styles from './Media.module.css';

const SPEEDS = [0.5, 0.75, 1, 1.25, 1.5, 2];
const SEEK = 5;
const posKey = (path: string) => `deck.media.pos:${path}`;

const ERRORS: Record<number, string> = {
  2: 'A network error stopped the download.',
  3: 'The file could not be decoded. It may be damaged or use an unsupported codec.',
  4: 'Your browser does not support this format or codec.',
};

/** Media player (ADR-0018): native controls, streamed from /raw with Range requests. */
export default function MediaApp({ win, mobile }: AppProps) {
  const { path, kind } = win.props as { path: string; kind: 'video' | 'audio' };
  const name = baseName(path);
  const media = useRef<HTMLVideoElement & HTMLAudioElement>(null);
  const [rate, setRate] = useState(1);
  const [loop, setLoop] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const saved = useRef(0);

  useEffect(() => wm.setTitle(win.id, name), [win.id, name]);

  useEffect(() => {
    if (media.current) media.current.playbackRate = rate;
  }, [rate]);

  const restore = () => {
    const m = media.current!;
    const t = Number(sessionStorage.getItem(posKey(path)));
    if (t > 0 && t < m.duration - 2) m.currentTime = t;
  };
  const remember = () => {
    const t = media.current!.currentTime;
    if (Math.abs(t - saved.current) < 1) return;
    saved.current = t;
    try {
      sessionStorage.setItem(posKey(path), String(Math.floor(t)));
    } catch {
      /* storage full or disabled */
    }
  };

  const fullscreen = () => {
    const v = media.current as (HTMLVideoElement & { webkitEnterFullscreen?: () => void }) | null;
    if (!v) return;
    if (document.fullscreenElement) void document.exitFullscreen().catch(() => undefined);
    else if (v.requestFullscreen) void v.requestFullscreen().catch(() => undefined);
    else v.webkitEnterFullscreen?.();
  };

  // Capture phase so the keys work while the native controls have focus, without a second toggle.
  const onKeyDown = (e: React.KeyboardEvent) => {
    const m = media.current;
    const target = e.target as HTMLElement;
    if (!m || e.ctrlKey || e.metaKey || e.altKey || target.closest('button, select')) return;
    const act: Record<string, () => void> = {
      ' ': () => void (m.paused ? m.play().catch(() => undefined) : m.pause()),
      ArrowLeft: () => (m.currentTime = Math.max(0, m.currentTime - SEEK)),
      ArrowRight: () => (m.currentTime = Math.min(m.duration || 0, m.currentTime + SEEK)),
      m: () => (m.muted = !m.muted),
      M: () => (m.muted = !m.muted),
    };
    if (kind === 'video') act.f = act.F = fullscreen;
    const f = act[e.key];
    if (f) {
      e.preventDefault();
      e.stopPropagation();
      f();
    }
  };

  const Tag = kind === 'video' ? 'video' : 'audio';

  return (
    <div
      className={`${styles.root} ${mobile ? styles.mobile : ''}`}
      tabIndex={-1}
      data-autofocus
      onKeyDownCapture={onKeyDown}
    >
      {error ? (
        <div className={styles.error} role="alert">
          <p className={styles.title}>Cannot play {name}</p>
          <p className="muted">{error}</p>
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => download(rawUrl(path, true))}
          >
            <Download size={15} aria-hidden /> Download
          </button>
        </div>
      ) : (
        <div className={kind === 'video' ? styles.video : styles.audio}>
          {kind === 'audio' && (
            <>
              <Music size={48} aria-hidden className={styles.icon} />
              <p className={styles.title}>{name}</p>
            </>
          )}
          <Tag
            key={path}
            ref={media}
            className={styles.media}
            src={rawUrl(path)}
            controls
            preload="metadata"
            playsInline
            loop={loop}
            aria-label={name}
            onLoadedMetadata={() => {
              media.current!.playbackRate = rate;
              restore();
            }}
            onTimeUpdate={remember}
            onEnded={() => sessionStorage.removeItem(posKey(path))}
            onError={() =>
              setError(ERRORS[media.current?.error?.code ?? 0] ?? 'The file could not be played.')
            }
          />
        </div>
      )}
      <div className={styles.bar}>
        <label className={styles.speed}>
          Speed
          <select
            className="input"
            value={rate}
            onChange={(e) => setRate(Number(e.target.value))}
            disabled={!!error}
          >
            {SPEEDS.map((s) => (
              <option key={s} value={s}>
                {s}×
              </option>
            ))}
          </select>
        </label>
        <button
          type="button"
          className={`icon-btn ${styles.btn}`}
          aria-label="Loop"
          title="Loop"
          aria-pressed={loop}
          onClick={() => setLoop((l) => !l)}
        >
          <Repeat size={16} aria-hidden />
        </button>
        {kind === 'video' && !error && (
          <button
            type="button"
            className={`icon-btn ${styles.btn}`}
            aria-label="Full screen"
            title="Full screen (F)"
            onClick={fullscreen}
          >
            <Expand size={16} aria-hidden />
          </button>
        )}
        <span className={styles.hint}>Space play/pause · ←/→ 5 s · M mute</span>
      </div>
    </div>
  );
}
