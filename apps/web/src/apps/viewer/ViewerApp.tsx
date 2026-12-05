import { useEffect, useRef, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Download,
  Expand,
  Image as ImageIcon,
  ImageOff,
  RotateCcw,
  RotateCw,
  Shrink,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { baseName, type FsEntry, type ListResponse } from '@deck/shared';
import { api, apiFetch, download, enc, rawUrl } from '../../api/client';
import { kindFor, kindForName } from '../../lib/filetypes';
import { wm } from '../../wm/store';
import type { AppProps } from '../types';
import { clampPan, fitScale, zoomAt, type Size, type View } from './logic';
import styles from './Viewer.module.css';

const STEP = 1.25;
const SWIPE_PX = 60;
const thumbUrl = (path: string) => `/api/fs/thumb?path=${enc(path)}&size=128`;
const isImage = (e: FsEntry) => ['image', 'image-unsupported'].includes(kindFor(e));

/** Image viewer (ADR-0018): zoom, pan, rotate, previous/next in the folder, thumbnails. */
export default function ViewerApp({ win, mobile, signal }: AppProps) {
  const { path, dir } = win.props as { path: string; dir: string };
  const name = baseName(path);
  const supported = kindForName(name) === 'image';
  const [siblings, setSiblings] = useState<FsEntry[]>([]);
  const [noThumb, setNoThumb] = useState<Set<string>>(() => new Set());
  // Keyed by path so a new image never shows with the previous one's size or error.
  const [loaded, setLoaded] = useState<{ path: string; size: Size } | null>(null);
  const [failed, setFailed] = useState<{ path: string; reason: string } | null>(null);
  const [stage, setStage] = useState<Size>({ w: 0, h: 0 });
  const [fit, setFit] = useState(true);
  const [view, setView] = useState<View>({ scale: 1, x: 0, y: 0 });
  const [rot, setRot] = useState(0);
  const [full, setFull] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const stageEl = useRef<HTMLDivElement>(null);
  const strip = useRef<HTMLDivElement>(null);

  const nat = loaded?.path === path ? loaded.size : null;
  const error = failed?.path === path ? failed.reason : null;
  const placeholder = !supported || error !== null;
  const img = nat ?? { w: 0, h: 0 };
  const fitS = fitScale(img, stage, rot);
  const v = fit ? { scale: fitS, x: 0, y: 0 } : clampPan(view, img, stage, rot);
  const zoomed = v.scale > fitS + 1e-6;
  const index = siblings.findIndex((e) => e.path === path);

  const show = (next: View) => {
    setFit(false);
    setView(clampPan(next, img, stage, rot));
  };
  const zoomTo = (scale: number, p = { x: 0, y: 0 }) => show(zoomAt(v, scale, p));
  const go = (delta: number) => {
    const next = siblings[index + delta];
    if (index >= 0 && next) wm.setProps(win.id, { path: next.path });
  };
  const rotate = (deg: number) => setRot((r) => (r + deg + 360) % 360);
  const toggleFull = () => {
    const p = document.fullscreenElement
      ? document.exitFullscreen()
      : root.current?.requestFullscreen();
    p?.catch(() => undefined);
  };

  // Latest values for native listeners and pointer gestures.
  const live = useRef({ v, zoomed, show, zoomTo });
  live.current = { v, zoomed, show, zoomTo };

  useEffect(() => {
    wm.setTitle(win.id, name);
    setFit(true);
    setRot(0);
  }, [win.id, name, path]);

  useEffect(() => {
    strip.current
      ?.querySelector('[aria-current="true"]')
      ?.scrollIntoView({ block: 'nearest', inline: 'center' });
  }, [path, siblings]);

  useEffect(() => {
    api<ListResponse>(`/api/fs/list?path=${enc(dir)}`, { signal })
      .then((r) =>
        setSiblings(
          r.entries
            .filter(isImage)
            .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true })),
        ),
      )
      .catch(() => setSiblings([]));
  }, [dir, signal]);

  useEffect(() => {
    const el = stageEl.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setStage({ w: el.clientWidth, h: el.clientHeight }));
    ro.observe(el);
    // Ctrl+wheel is also what trackpad pinch sends; it must not zoom the whole page.
    const onWheel = (e: WheelEvent) => {
      const l = live.current;
      const r = el.getBoundingClientRect();
      if (e.ctrlKey) {
        e.preventDefault();
        const p = { x: e.clientX - r.left - r.width / 2, y: e.clientY - r.top - r.height / 2 };
        l.zoomTo(l.v.scale * Math.exp(-e.deltaY * 0.01), p);
      } else if (l.zoomed) {
        e.preventDefault();
        l.show({ ...l.v, x: l.v.x - e.deltaX, y: l.v.y - e.deltaY });
      }
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => {
      ro.disconnect();
      el.removeEventListener('wheel', onWheel);
    };
  }, [placeholder]);

  useEffect(() => {
    const on = () => setFull(document.fullscreenElement === root.current);
    document.addEventListener('fullscreenchange', on);
    return () => document.removeEventListener('fullscreenchange', on);
  }, []);

  // Pointer gestures: one pointer pans when zoomed or swipes when not; two pointers pinch.
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const gesture = useRef<{ v: View; start: { x: number; y: number }; dist: number } | null>(null);
  const local = (e: React.PointerEvent) => {
    const r = stageEl.current!.getBoundingClientRect();
    return { x: e.clientX - r.left - r.width / 2, y: e.clientY - r.top - r.height / 2 };
  };
  const beginGesture = () => {
    const pts = [...pointers.current.values()];
    const [a, b] = pts;
    if (!a) return void (gesture.current = null);
    gesture.current = b
      ? {
          v: live.current.v,
          start: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 },
          dist: Math.hypot(a.x - b.x, a.y - b.y),
        }
      : { v: live.current.v, start: a, dist: 0 };
  };
  const onPointerDown = (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    pointers.current.set(e.pointerId, local(e));
    beginGesture();
  };
  const onPointerMove = (e: React.PointerEvent) => {
    const g = gesture.current;
    if (!g || !pointers.current.has(e.pointerId)) return;
    pointers.current.set(e.pointerId, local(e));
    const [a, b] = [...pointers.current.values()];
    const l = live.current;
    if (a && b && g.dist > 0) {
      const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
      const z = zoomAt(g.v, (g.v.scale * Math.hypot(a.x - b.x, a.y - b.y)) / g.dist, g.start);
      l.show({ ...z, x: z.x + mid.x - g.start.x, y: z.y + mid.y - g.start.y });
    } else if (a && l.zoomed) {
      l.show({ ...g.v, x: g.v.x + a.x - g.start.x, y: g.v.y + a.y - g.start.y });
    }
  };
  const onPointerUp = (e: React.PointerEvent) => {
    const g = gesture.current;
    const p = pointers.current.get(e.pointerId);
    if (g && p && g.dist === 0 && e.pointerType === 'touch' && !live.current.zoomed) {
      const dx = p.x - g.start.x;
      const dy = p.y - g.start.y;
      if (Math.abs(dx) > SWIPE_PX && Math.abs(dx) > Math.abs(dy) * 1.5) go(dx < 0 ? 1 : -1);
    }
    pointers.current.delete(e.pointerId);
    beginGesture();
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const act: Record<string, () => void> = {
      ArrowLeft: () => go(-1),
      ArrowRight: () => go(1),
      '+': () => zoomTo(v.scale * STEP),
      '=': () => zoomTo(v.scale * STEP),
      '-': () => zoomTo(v.scale / STEP),
      '0': () => setFit(true),
      '1': () => zoomTo(1),
      r: () => rotate(90),
      R: () => rotate(-90),
      f: toggleFull,
      F: toggleFull,
    };
    const f = act[e.key];
    if (f) {
      e.preventDefault();
      f();
    }
  };

  const btn = `icon-btn ${styles.btn}`;

  return (
    <div
      ref={root}
      className={`${styles.root} ${mobile ? styles.mobile : ''}`}
      tabIndex={-1}
      data-autofocus
      onKeyDown={onKeyDown}
    >
      <div className={styles.toolbar} role="toolbar" aria-label="Image tools">
        <button
          type="button"
          className={btn}
          aria-label="Previous image"
          disabled={index <= 0}
          onClick={() => go(-1)}
        >
          <ChevronLeft size={16} aria-hidden />
        </button>
        <button
          type="button"
          className={btn}
          aria-label="Next image"
          disabled={index < 0 || index >= siblings.length - 1}
          onClick={() => go(1)}
        >
          <ChevronRight size={16} aria-hidden />
        </button>
        {siblings.length > 0 && index >= 0 && (
          <span className={styles.count}>
            {index + 1} / {siblings.length}
          </span>
        )}
        <span className={styles.spacer} />
        {!placeholder && (
          <>
            <button
              type="button"
              className={btn}
              aria-label="Zoom out"
              onClick={() => zoomTo(v.scale / STEP)}
            >
              <ZoomOut size={16} aria-hidden />
            </button>
            <span className={styles.zoom} aria-live="polite">
              {Math.round(v.scale * 100)}%
            </span>
            <button
              type="button"
              className={btn}
              aria-label="Zoom in"
              onClick={() => zoomTo(v.scale * STEP)}
            >
              <ZoomIn size={16} aria-hidden />
            </button>
            <button
              type="button"
              className={`btn btn-ghost ${styles.btn}`}
              aria-pressed={fit}
              onClick={() => setFit(true)}
            >
              Fit
            </button>
            <button
              type="button"
              className={`btn btn-ghost ${styles.btn}`}
              onClick={() => zoomTo(1)}
            >
              100%
            </button>
            <button
              type="button"
              className={btn}
              aria-label="Rotate left"
              onClick={() => rotate(-90)}
            >
              <RotateCcw size={16} aria-hidden />
            </button>
            <button
              type="button"
              className={btn}
              aria-label="Rotate right"
              onClick={() => rotate(90)}
            >
              <RotateCw size={16} aria-hidden />
            </button>
          </>
        )}
        {document.fullscreenEnabled && (
          <button
            type="button"
            className={btn}
            aria-label={full ? 'Exit full screen' : 'Full screen'}
            onClick={toggleFull}
          >
            {full ? <Shrink size={16} aria-hidden /> : <Expand size={16} aria-hidden />}
          </button>
        )}
      </div>

      {placeholder ? (
        <div className={styles.placeholder} role="status">
          <ImageOff size={40} aria-hidden />
          <p className={styles.phTitle}>Preview not available for this format</p>
          <p className="muted">{error ?? `${name} cannot be shown in the browser.`}</p>
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => download(rawUrl(path, true))}
          >
            <Download size={15} aria-hidden /> Download
          </button>
        </div>
      ) : (
        <div
          ref={stageEl}
          className={`${styles.stage} ${zoomed ? styles.grab : ''}`}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerUp}
        >
          <img
            key={path}
            className={styles.img}
            src={rawUrl(path)}
            alt={name}
            draggable={false}
            onLoad={(e) =>
              setLoaded({
                path,
                // SVGs without width/height report 0: use the CSS default object size.
                size: {
                  w: e.currentTarget.naturalWidth || 300,
                  h: e.currentTarget.naturalHeight || 150,
                },
              })
            }
            onError={() =>
              // <img> hides the HTTP status: ask for one byte to tell "missing" from "undecodable".
              apiFetch(rawUrl(path), { headers: { Range: 'bytes=0-0' }, signal }).then(
                () => setFailed({ path, reason: 'Your browser cannot decode this image.' }),
                (err: Error) =>
                  err.name !== 'AbortError' && setFailed({ path, reason: err.message }),
              )
            }
            style={{
              width: img.w || undefined,
              height: img.h || undefined,
              visibility: nat ? 'visible' : 'hidden',
              transform: `translate(-50%, -50%) translate(${v.x}px, ${v.y}px) rotate(${rot}deg) scale(${v.scale})`,
            }}
          />
          {!nat && <span className={styles.loading}>Loading…</span>}
        </div>
      )}

      {siblings.length > 1 && (
        <div ref={strip} className={styles.strip} role="list" aria-label="Images in this folder">
          {siblings.map((e) => (
            <div role="listitem" key={e.path}>
              <button
                type="button"
                className={styles.thumb}
                aria-label={e.name}
                aria-current={e.path === path}
                title={e.name}
                onClick={() => wm.setProps(win.id, { path: e.path })}
              >
                {kindFor(e) === 'image' && !noThumb.has(e.path) ? (
                  <img
                    src={thumbUrl(e.path)}
                    alt=""
                    loading="lazy"
                    draggable={false}
                    onError={() => setNoThumb((s) => new Set(s).add(e.path))}
                  />
                ) : (
                  <ImageIcon size={22} aria-hidden />
                )}
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
