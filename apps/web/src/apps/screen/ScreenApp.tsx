import { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowLeft, Maximize } from 'lucide-react';
import type { ScreenClientMessage, ScreenServerMessage, ScreenSignal } from '@deck/shared';
import { wsUrl } from '../../api/client';
import { useAuth } from '../../stores/auth';
import type { AppProps } from '../types';
import styles from './Screen.module.css';

// No ICE servers: only host candidates, so the video stays on the local network (ADR-0025).
const RTC: RTCConfiguration = { iceServers: [] };
const RETRY_MS = 2_000;
const MAX_BITRATE = 20_000_000;

/**
 * Second Screen (ADR-0025): one browser shares a screen (pick a virtual display to extend
 * the desktop), any other Deck browser on the same network shows it. Deck relays only the
 * WebRTC signalling over WS /api/screen.
 */
export default function ScreenApp({ mobile, signal }: AppProps) {
  const [mode, setMode] = useState<'choose' | 'watch'>('choose');
  const [stream, setStream] = useState<MediaStream | null>(null);
  const canShare = !!navigator.mediaDevices?.getDisplayMedia;

  // Closing the window, locking Deck or stopping ends the capture.
  useEffect(() => {
    if (!stream) return;
    return () => stream.getTracks().forEach((t) => t.stop());
  }, [stream]);

  const share = async () => {
    let st: MediaStream;
    try {
      st = await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: 30 }, audio: false });
    } catch {
      return; // picker cancelled
    }
    if (signal.aborted) return st.getTracks().forEach((t) => t.stop());
    const track = st.getVideoTracks()[0];
    if (track) {
      track.contentHint = 'detail'; // sharp text over smooth motion
      track.addEventListener('ended', () => setStream((cur) => (cur === st ? null : cur)));
    }
    setStream(st);
  };
  const stop = useCallback(() => setStream(null), []);

  if (stream) return <Share stream={stream} onStop={stop} mobile={mobile} />;
  if (mode === 'watch') return <Watch onBack={() => setMode('choose')} />;
  return (
    <div className={`${styles.root} ${styles.choose} ${mobile ? styles.mobile : ''}`}>
      <section className={styles.card}>
        <strong>Share this screen</strong>
        <p className="muted">
          To use another device as a second monitor, first add a virtual display on this computer
          (DeskPad, BetterDisplay or a dummy HDMI plug), then pick that display.
        </p>
        {!canShare && <p className="muted">This browser cannot share its screen.</p>}
        <button
          type="button"
          className="btn btn-primary"
          disabled={!canShare}
          onClick={() => void share()}
        >
          Share…
        </button>
      </section>
      <section className={styles.card}>
        <strong>Show a shared screen</strong>
        <p className="muted">
          Shows the screen another Deck browser shares. Both devices must be on the same network:
          the video goes straight between them, never through the server.
        </p>
        <button type="button" className="btn" onClick={() => setMode('watch')}>
          Watch
        </button>
      </section>
    </div>
  );
}

function parse(data: unknown): ScreenServerMessage | null {
  try {
    return JSON.parse(data as string) as ScreenServerMessage;
  } catch {
    return null;
  }
}

/**
 * Keeps WS /api/screen open, reconnecting after drops; messages are handled one at a time
 * because each WebRTC step is async and candidates must follow their description.
 */
function useRelay(
  role: 'share' | 'watch',
  onMessage: (m: ScreenServerMessage, send: (m: ScreenClientMessage) => void) => unknown,
  onState: (s: 'open' | 'reconnecting' | 'full' | 'replaced') => void,
) {
  useEffect(() => {
    let stopped = false;
    let ws: WebSocket | null = null;
    let retry: ReturnType<typeof setTimeout> | undefined;
    let chain: Promise<unknown> = Promise.resolve();
    const send = (m: ScreenClientMessage) => {
      if (ws?.readyState === WebSocket.OPEN) ws.send(JSON.stringify(m));
    };
    const connect = () => {
      const s = new WebSocket(wsUrl(`/api/screen?role=${role}`));
      ws = s;
      s.onopen = () => onState('open');
      s.onmessage = (e) => {
        const m = parse(e.data);
        if (m) chain = chain.then(() => onMessage(m, send)).catch(() => undefined);
      };
      s.onclose = (e) => {
        if (stopped || ws !== s) return;
        if (e.code === 4401) return void useAuth.getState().refresh();
        if (e.code === 4429) return onState('full');
        if (e.code === 4409) return onState('replaced');
        onState('reconnecting');
        retry = setTimeout(connect, RETRY_MS);
      };
    };
    connect();
    return () => {
      stopped = true;
      clearTimeout(retry);
      ws?.close();
    };
  }, [role, onMessage, onState]);
}

function Share({
  stream,
  onStop,
  mobile,
}: {
  stream: MediaStream;
  onStop: () => void;
  mobile: boolean;
}) {
  const [viewers, setViewers] = useState(0);
  const [conn, setConn] = useState<string>('Connecting…');
  const peers = useRef(new Map<string, RTCPeerConnection>());

  const drop = useCallback((id: string) => {
    peers.current.get(id)?.close();
    peers.current.delete(id);
    setViewers(peers.current.size);
  }, []);

  const onMessage = useCallback(
    async (m: ScreenServerMessage, send: (m: ScreenClientMessage) => void) => {
      if (m.t === 'leave') return drop(m.id);
      if (m.t === 'signal' && m.from) {
        const pc = peers.current.get(m.from);
        if (!pc) return;
        if ('description' in m.data) await pc.setRemoteDescription(m.data.description);
        else await pc.addIceCandidate(m.data.candidate);
        return;
      }
      if (m.t !== 'join') return;
      const id = m.id;
      drop(id);
      const pc = new RTCPeerConnection(RTC);
      peers.current.set(id, pc);
      setViewers(peers.current.size);
      // Browsers cap video near 2.5 Mbit/s, which blurs text; the local network takes far more.
      for (const t of stream.getTracks())
        pc.addTransceiver(t, {
          direction: 'sendonly',
          streams: [stream],
          sendEncodings: [{ maxBitrate: MAX_BITRATE }],
        });
      pc.onicecandidate = (e) => {
        if (e.candidate) send({ t: 'signal', to: id, data: { candidate: e.candidate.toJSON() } });
      };
      pc.onconnectionstatechange = () => {
        if (['failed', 'closed'].includes(pc.connectionState) && peers.current.get(id) === pc)
          drop(id);
      };
      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);
      send({ t: 'signal', to: id, data: { description: { type: 'offer', sdp: offer.sdp ?? '' } } });
    },
    [stream, drop],
  );

  const onState = useCallback(
    (s: 'open' | 'reconnecting' | 'full' | 'replaced') => {
      if (s === 'replaced') return onStop(); // another browser started sharing
      setConn(s === 'open' ? 'Sharing' : 'Reconnecting to Deck…');
    },
    [onStop],
  );

  useRelay('share', onMessage, onState);
  useEffect(() => {
    const map = peers.current;
    return () => {
      for (const pc of map.values()) pc.close();
      map.clear();
    };
  }, []);

  return (
    <div className={`${styles.root} ${styles.choose} ${mobile ? styles.mobile : ''}`}>
      <section className={styles.card}>
        <strong role="status">{conn}</strong>
        <p className="muted">
          {viewers === 0
            ? 'Nobody is watching yet. Open Second Screen on the other device and choose Watch.'
            : `${viewers} ${viewers === 1 ? 'device is' : 'devices are'} watching.`}
        </p>
        <button type="button" className="btn btn-danger" onClick={onStop}>
          Stop sharing
        </button>
      </section>
    </div>
  );
}

const WATCH_TEXT = {
  connecting: 'Connecting…',
  idle: 'Nobody is sharing a screen. Choose Share on the other device.',
  reconnecting: 'Reconnecting to Deck…',
  full: 'Too many devices are watching already.',
  failed: 'Could not reach the sharing device. Both must be on the same network.',
  live: '',
} as const;

function Watch({ onBack }: { onBack: () => void }) {
  const video = useRef<HTMLVideoElement>(null);
  const pc = useRef<RTCPeerConnection | null>(null);
  const [state, setState] = useState<keyof typeof WATCH_TEXT>('connecting');
  const [needsTap, setNeedsTap] = useState(false);

  const reset = useCallback(() => {
    pc.current?.close();
    pc.current = null;
    if (video.current) video.current.srcObject = null;
  }, []);

  const onMessage = useCallback(
    async (m: ScreenServerMessage, send: (m: ScreenClientMessage) => void) => {
      if (m.t === 'idle') {
        reset();
        return setState('idle');
      }
      if (m.t !== 'signal') return;
      const data: ScreenSignal = m.data;
      if (!('description' in data)) return pc.current?.addIceCandidate(data.candidate);
      if (data.description.type !== 'offer') return;
      reset(); // a new offer replaces any earlier connection
      const p = new RTCPeerConnection(RTC);
      pc.current = p;
      p.ontrack = (e) => {
        const v = video.current;
        if (!v) return;
        v.srcObject = e.streams[0] ?? new MediaStream([e.track]);
        setState('live');
        v.play().then(
          () => setNeedsTap(false),
          () => setNeedsTap(true), // autoplay blocked: wait for a click
        );
      };
      p.onicecandidate = (e) => {
        if (e.candidate) send({ t: 'signal', data: { candidate: e.candidate.toJSON() } });
      };
      p.onconnectionstatechange = () => {
        if (p.connectionState === 'failed' && pc.current === p) {
          reset();
          setState('failed');
        }
      };
      await p.setRemoteDescription(data.description);
      const answer = await p.createAnswer();
      await p.setLocalDescription(answer);
      send({ t: 'signal', data: { description: { type: 'answer', sdp: answer.sdp ?? '' } } });
    },
    [reset],
  );

  const onState = useCallback((s: 'open' | 'reconnecting' | 'full' | 'replaced') => {
    if (s === 'full') setState('full');
    else if (s === 'reconnecting') setState((cur) => (cur === 'live' ? cur : 'reconnecting'));
  }, []);

  useRelay('watch', onMessage, onState);
  useEffect(() => reset, [reset]);

  const fullscreen = () => {
    const v = video.current;
    if (!v) return;
    void v.play().then(
      () => setNeedsTap(false),
      () => undefined,
    );
    void v.requestFullscreen?.().catch(() => undefined);
  };

  return (
    <div className={`${styles.root} ${styles.watch}`}>
      <div className={styles.bar}>
        <button type="button" className="icon-btn" aria-label="Back" title="Back" onClick={onBack}>
          <ArrowLeft size={16} aria-hidden />
        </button>
        <span className={styles.grow} />
        <button
          type="button"
          className="icon-btn"
          aria-label="Full screen"
          title="Full screen"
          disabled={state !== 'live'}
          onClick={fullscreen}
        >
          <Maximize size={16} aria-hidden />
        </button>
      </div>
      <div className={styles.stage}>
        <video ref={video} className={styles.video} muted playsInline aria-label="Shared screen" />
        {state !== 'live' && (
          <p className={styles.overlay} role="status">
            {WATCH_TEXT[state]}
          </p>
        )}
        {state === 'live' && needsTap && (
          <button type="button" className={`btn btn-primary ${styles.tap}`} onClick={fullscreen}>
            Start
          </button>
        )}
      </div>
    </div>
  );
}
