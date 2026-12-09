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

1. **Name and mark.** The product is "Deck". The mark is an original code glyph, `</>` in round teal strokes, drawn as SVG in this repo (`brand/mark.svg`).
2. **Derived icons.** `scripts/icons.mjs` (sharp) derives from the SVG, into `apps/web/public/`: `favicon.svg`, a 32 px PNG favicon, apple-touch icon 180 px, PWA icons 192 and 512 px, and a maskable 512 px icon with the mark inside the central 80 % safe zone. Run with `npm run icons`.
3. **Fonts.** Inter (UI; weights 400, 500, 600) and JetBrains Mono (terminal, editor; weights 400, 700) from `@fontsource/inter` and `@fontsource/jetbrains-mono`, OFL-1.1, latin subset woff2 only, declared in `apps/web/src/styles/fonts.css`, bundled by Vite and served from Deck's origin. The OFL licence texts ship with the app as `/licenses/Inter-OFL.txt` and `/licenses/JetBrainsMono-OFL.txt` (`apps/web/public/licenses/`), and `docs/LICENSES.md` points to them.
4. **Icons.** `lucide-react` (ISC), tree-shaken and bundled at build time.
5. **Wallpapers.** 3 wallpapers generated with CSS (`grid`, `dusk`, `plain` in `styles/base.css`); no image assets from third parties.
6. **No OS or brand names.** UI text never uses names or marks of existing operating systems or products (for example "Finder", "Windows", Apple, Microsoft, Ubuntu). Apps are named by function: Files, Terminal, System Monitor, Text Editor, Image Viewer, Media Player, Audit Log, Settings, Games, Containers. Exception: the framed apps Hermes and VS Code (ADR-0023) are each named after the tool they show, with a generic icon and none of that tool's marks.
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

`brand/mark.svg`, `apps/web/public/` (generated `favicon.svg` and `icons/`, manifest, `licenses/`), `scripts/icons.mjs`, `apps/web/src/styles/tokens.css`, `apps/web/src/styles/base.css` (wallpapers), `apps/web/src/styles/fonts.css` (imported by `apps/web/src/main.tsx`), `apps/web/src/apps/registry.ts` (app names, lucide icons), `docs/LICENSES.md`.

## How to verify

- `e2e/fixtures.ts` (`guard` fixture): every E2E test fails on a request to another origin; `e2e/tests/csp.spec.ts` opens Files, System Monitor, Audit Log and Settings under that guard.
- `npm run icons` regenerates every derived icon from the committed SVG without network access.
- `npm run licenses:check` (OFL-1.1 and ISC allowed).

## Changelog

- 2026-12-05: Accepted.
- 2026-12-05: deviation from brief: fonts come from the `@fontsource` packages rather than hand-subset files; only their latin woff2 files are bundled.
- 2026-12-05: the mark lives in `brand/mark.svg`; generated files, font weights, OFL text location, wallpaper names and app titles match the code.
- 2026-12-06: Games added to the app names; the Hermes window is the one app named after another product, the owner's own Hermes Agent (ADR-0023). Its frame is the owner's origin, allowed by `frame-src` only.
- 2026-12-06: Containers added to the app names (the Docker view is named by function, ADR-0100).
- 2026-12-09: VS Code and OpenCode join Hermes as the exception: each window is named after the product it frames, on the owner's own origin (ADR-0023). The icons stay generic lucide icons (`Code2`, `Sparkles`), not the products' marks.
- 2026-12-09: at the owner's request the mark changed from three stacked panels to a `</>` code glyph (simpler, more casual). `npm run icons` regenerated the derived icons; `Logo.tsx` has the same geometry.
- 2026-12-09: OpenCode removed from the app names (ADR-0023).
- 2026-12-09: the `grid` wallpaper gains two soft glows (teal and violet tokens) and a grid that fades towards the edges (owner's request).
