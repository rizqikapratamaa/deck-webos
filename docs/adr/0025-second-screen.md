# ADR-0025: Second Screen (screen sharing between Deck browsers)

## Status

Accepted

## Date

2026-12-15

## Related

ADR-0001 (scope), ADR-0002 (trust boundaries), ADR-0005 (sessions, WebSocket Origin check, closing on lock), ADR-0010 (audit), ADR-0012 (app registry), ADR-0013 (Permissions-Policy), ADR-0019 (no third-party origins)

## Context

The owner wants to use an old iMac (macOS 10.15 Catalina, 2013) as a second monitor for a laptop, over Wi-Fi, from any device that can open Deck. The iMac cannot receive AirPlay: AirPlay to a Mac needs macOS 12 and a 2018 or newer Mac. Target Display Mode needs a cable. A browser cannot create a display, so the laptop needs a virtual display first: DeskPad (open source), BetterDisplay or a dummy HDMI plug. A browser can then capture that display with `getDisplayMedia` and send it with WebRTC. Deskreen does the same outside Deck. The owner chose to have it in Deck.

## Decision

Deviation from brief: the owner asked for this feature on 2026-12-15.

1. A **Second Screen** app (`screen` app id, dock icon `Cast`, singleton). It has two modes:
   - **Share**: `getDisplayMedia` (video only, 30 fps, `contentHint = 'detail'`), started from a click.
   - **Watch**: a `<video>` element with a full-screen button.
2. **Signalling relay:** `WS /api/screen?role=share|watch`. The relay needs a Deck session, and the Origin check applies (ADR-0005). It only forwards WebRTC offers, answers and ICE candidates, validated by `zScreenClientMessage`: SDP at most 32,000 characters, a candidate at most 1,024. The video never reaches Deck.
   - There is one sharer. A new sharer replaces the old one, whose socket closes with code 4409.
   - At most 4 viewers (`MAX_VIEWERS`). A fifth watch socket closes with code 4429.
   - The sharer receives `join` and `leave` with a random viewer id. Viewers receive `idle` when nobody shares.
3. **Media path:** `RTCPeerConnection`, with video sent at a `maxBitrate` of 20 Mbit/s (`MAX_BITRATE`): the browser default, measured at about 2.1 Mbit/s in Chromium, blurred text. It uses no ICE servers, so only host candidates are used. The video goes directly between the two browsers, encrypted with DTLS-SRTP, and only within the same local network. No STUN or TURN server is used, so there is no third-party origin (ADR-0019).
4. **Permissions-Policy:** `display-capture=(self)` instead of `display-capture=()` (ADR-0013).
5. **Audit:** `screen.share` and `screen.watch` when a relay socket opens.
6. **When sharing ends:**
   - Closing the window, locking Deck (ADR-0005 closes the session's sockets and the desktop unmounts), or the browser's own Stop button ends the capture.
   - The sharer sees how many devices are watching.
7. **Not built:**
   - Input from the viewer back to the sharer. It is view only; the mouse and keyboard stay on the sharing computer.
   - Audio.
   - Watching from outside the local network (that would need a TURN relay).
   - A keepalive: an idle-timed-out session stops the screen like any other window. The owner's idle timeout is 12 hours (ADR-0005).

## Alternatives

- **Deskreen.** Same result without Deck. Rejected by the owner, who wants it in Deck.
- **macOS Screen Sharing (VNC) or Sunshine with Moonlight.** These mirror only; an extended display needs a virtual display either way. Not in Deck.
- **Relay the video through Deck.** Rejected: it adds latency and costs bandwidth on the server's uplink, for video that only needs to cross the local network.

## Consequences

- Any Deck session can watch while a screen is shared. All sessions are the owner's (one user), and the sharer sees the number of viewers.
- The laptop needs a virtual display to extend the desktop rather than mirror it.
- Watching stops working across networks, and on networks that block traffic between devices (client isolation). The viewer then shows "Could not reach the sharing device".
- iPhone and iPad browsers can watch but cannot share: iOS has no `getDisplayMedia`.

## Where it lives

- `apps/server/src/screen/routes.ts` (relay), `apps/server/src/http/app.ts` (registration), `apps/server/src/http/security.ts` (`display-capture=(self)`)
- `packages/shared/src/api.ts` (`zScreenSignal`, `zScreenClientMessage`), `packages/shared/src/ws.ts` (`ScreenServerMessage`)
- `apps/web/src/apps/screen/`, `apps/web/src/apps/registry.ts`

## How to verify

- `apps/server/test/integration/screen.test.ts`:
  - a watch socket gets `idle` with nobody sharing;
  - the sharer gets `join`, then signals are relayed both ways;
  - invalid messages are dropped;
  - a new sharer replaces the old one (4409);
  - a fifth viewer is refused (4429);
  - `leave` reaches the sharer, and `screen.share` and `screen.watch` are audited.
- `apps/server/test/unit/http.test.ts`: `Permissions-Policy` contains `display-capture=(self)`.
- `e2e/tests/csp.spec.ts`: the app opens with no CSP violation.
- `e2e/tests/screen.spec.ts`: a canvas stream shared in one tab plays in another over real WebRTC, and the viewer shows "Nobody is sharing" after Stop sharing.

## Changelog

- 2026-12-15: Created.
- 2026-12-15: video `maxBitrate` raised to 20 Mbit/s after the owner found the picture blurred at the default rate.
