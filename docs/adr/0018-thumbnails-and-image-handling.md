# ADR-0018: Thumbnails and image handling

## Status

Accepted

## Date

2026-12-05

## Related

ADR-0006 (path safety, `/raw` headers, magic bytes), ADR-0012 (lazy thumbnails in Files), ADR-0013 (`img-src`), ADR-0016 (memory limit), ADR-0017 (sharp pin)

## Context

Icon view and the image viewer's strip need small previews of images on the host. Image decoders are a classic attack surface (decompression bombs, parser bugs), and SVG can carry script.

## Decision

**Thumbnails (`GET /api/fs/thumb?path=&size=`).**

1. sharp pinned to 0.35.6. At startup: `sharp.cache(false)`, `sharp.concurrency(1)`. Every pipeline sets `limitInputPixels` to 100 megapixels.
2. Sources up to 40 MiB (`THUMB_MAX_SOURCE_BYTES`) are read over SFTP; larger ones get 204.
3. Output: WebP at 128, 256 or 512 px (default 256).
4. Cache on disk: `DATA_DIR/thumbs/<sha256(path|mtime|size|thumbSize)>.webp`. LRU by file mtime, touched on each hit, evicted down to `THUMB_CACHE_MB` (500).
5. At most 2 thumbnails generated at once; 15 s timeout per request.
6. Unsupported type, too large, or decode failure: 204, and the UI shows a type icon.
7. HEIC/HEIF and RAW are never converted.
8. In icon view, thumbnails load lazily via `IntersectionObserver`.

**Image Viewer.**

9. Formats the browser renders natively: JPEG, PNG, GIF, WebP, AVIF, SVG, BMP, loaded from `/api/fs/raw` via `<img>`. HEIC/HEIF and RAW show a "no preview, download" placeholder.
10. SVG is only ever displayed through `<img>` (scripts in SVG do not run there) and `/raw` sends a sandbox CSP (ADR-0006). It is never inlined into the DOM.
11. Zoom (wheel, pinch, buttons), pan, fit/100%, rotate view, previous/next in the folder (arrow keys), thumbnail strip, fullscreen.

**Media Player.** Native `<video>`/`<audio>` streaming from `/raw` with Range requests; no transcoding.

## Alternatives

- **Thumbnail with ImageMagick on the host over SSH.** Rejected: not guaranteed installed, and a much larger parser surface running as the host user.
- **Client-side thumbnails from full images.** Rejected: downloads every full image over mobile data.
- **A `thumb_index` table.** Rejected: file mtimes on disk are enough for LRU and cannot drift from the files.
- **libheif/RAW conversion.** Rejected by brief.

## Consequences

- A 100 MP image decodes to about 400 MB of RGBA in the worst case; with 2 concurrent jobs the container memory limit must allow for that or such images fail (204).
- The first view of a folder is slow while thumbnails are built; later views hit the cache.
- Thumbnails of files the user later loses access to stay in the cache until evicted; they are only served after `resolvePath` checks the source again.

## Where it lives

`apps/server/src/fs/thumbs.ts`, `apps/server/src/fs/mime.ts`, `apps/server/src/fs/routes.ts`, `packages/shared/src/constants.ts` (`THUMB_SIZES`, `THUMB_MAX_SOURCE_BYTES`), `apps/web/src/apps/viewer/`, `apps/web/src/apps/media/`, `apps/web/src/apps/files/`.

## How to verify

- `apps/server/src/fs/thumbs.test.ts`: cache key, LRU eviction, size and type rejection, timeout.
- `apps/server/test/integration/fs.test.ts`: thumbnail of a generated fixture image; 204 for oversized and unsupported.
- `e2e/tests/viewer.spec.ts`: double-click an image opens the viewer; next/previous; HEIC placeholder.

## Changelog

- 2026-12-05: Accepted.
- 2026-12-05: deviation from brief: no `thumb_index` table; LRU uses cache file mtimes. Sizes limited to 128/256/512.
