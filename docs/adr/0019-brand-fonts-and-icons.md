# ADR-0019: Brand, fonts and icons (no third-party origins)

## Status

Accepted

## Date

2026-12-05

## Related

ADR-0012 (tokens, wallpapers), ADR-0013 (`font-src 'self'`, `img-src`), ADR-0014 (PWA icons), ADR-0017 (license allowlist)

## Context

Deck must make no request to any third-party origin at runtime: no CDNs, web fonts, analytics, telemetry or remote icons. It must not use copyrighted or trademarked names, logos or OS look-alikes.

## Decision

1. **Name and mark.** The product is "Deck". The mark is an original stacked-panels glyph drawn as SVG in this repo.
2. **Derived icons.** `scripts/icons.mjs` (sharp) derives from the SVG: favicon, apple-touch icon 180 px, PWA icons 192 and 512 px, and a maskable 512 px icon. Run with `npm run icons`.
3. **Fonts.** Inter (UI) and JetBrains Mono (terminal, editor) from `@fontsource/inter` and `@fontsource/jetbrains-mono`, OFL-1.1, latin subset woff2 only, bundled by Vite and served from Deck's origin. The OFL license texts are included in the repo (`docs/LICENSES.md`).
4. **Icons.** `lucide-react` (ISC), tree-shaken and bundled at build time.
5. **Wallpapers.** 3 wallpapers generated with CSS; no image assets from third parties.
6. **No OS or brand names.** UI text never uses names or marks of existing operating systems or products (for example "Finder", "Windows", Apple, Microsoft, Ubuntu). Apps are named by function: Files, Terminal, Monitor, Editor, Viewer, Media, Audit Log, Settings.
7. **Colors.** One accent color with WCAG AA contrast in both themes, defined in `tokens.css`.
8. **No third-party origins** at runtime: enforced by CSP (`default-src 'self'`, ADR-0013) and by the E2E fixture that fails on any off-origin request.

## Alternatives

- **Google Fonts or a CDN.** Rejected: third-party origin, leaks visits.
- **Icon fonts.** Rejected: worse accessibility; SVG components tree-shake better.
- **`lucide-static` SVG files.** Rejected: `lucide-react` fits React and bundles only used icons.
- **Photo wallpapers.** Rejected: licensing and size.

## Consequences

- Fonts add a few hundred KB to the first load, cached immutably afterwards.
- Changing the mark means re-running `npm run icons` and committing the outputs.

## Where it lives

`apps/web/public/` (mark SVG, generated icons, manifest), `scripts/icons.mjs`, `apps/web/src/styles/tokens.css`, `apps/web/src/main.tsx` (font imports), `docs/LICENSES.md`.

## How to verify

- `e2e/tests/csp.spec.ts`: zero requests to other origins on every app.
- `npm run icons` regenerates every derived icon from the committed SVG without network access.
- `npm run licenses:check` (OFL-1.1 and ISC allowed).

## Changelog

- 2026-12-05: Accepted.
- 2026-12-05: deviation from brief: fonts come from the `@fontsource` packages rather than hand-subset files; only their latin woff2 files are bundled.
