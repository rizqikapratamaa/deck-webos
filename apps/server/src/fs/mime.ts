import { extName } from '@deck/shared';

/**
 * Content-Type allowlist (ADR-0006). Only the kinds below may be served inline; anything
 * else (HTML, JS, PDF, archives, unknown) is `application/octet-stream` + attachment.
 */

export type Kind = 'image' | 'video' | 'audio' | 'text' | 'other';

interface MimeInfo {
  type: string;
  kind: Kind;
}

const IMAGE: Record<string, string> = {
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  gif: 'image/gif',
  webp: 'image/webp',
  avif: 'image/avif',
  svg: 'image/svg+xml',
  bmp: 'image/bmp',
  ico: 'image/x-icon',
};
const VIDEO: Record<string, string> = {
  mp4: 'video/mp4',
  m4v: 'video/mp4',
  webm: 'video/webm',
  mov: 'video/quicktime',
  ogv: 'video/ogg',
};
const AUDIO: Record<string, string> = {
  mp3: 'audio/mpeg',
  m4a: 'audio/mp4',
  aac: 'audio/aac',
  ogg: 'audio/ogg',
  oga: 'audio/ogg',
  opus: 'audio/ogg',
  wav: 'audio/wav',
  flac: 'audio/flac',
};
/** Extensions the editor opens; served as text/plain when downloaded raw. */
export const TEXT_EXTENSIONS = new Set(
  (
    'txt md markdown log csv tsv json jsonc json5 yaml yml toml ini conf cfg env properties xml ' +
    'html htm css scss less js mjs cjs jsx ts tsx vue svelte py rb go rs java kt c h cc cpp hpp cs ' +
    'php pl lua sh bash zsh fish ps1 sql graphql gql proto dockerfile makefile gitignore editorconfig ' +
    'service timer socket nginx caddyfile tf hcl r swift dart ex exs erl hs ml clj scala gradle lock'
  ).split(' '),
);

/** Names without an extension that are text. */
const TEXT_NAMES = new Set([
  'dockerfile',
  'makefile',
  'caddyfile',
  'readme',
  'license',
  'authorized_keys',
  'config',
]);

/** Formats we know but cannot preview (shown as "no preview, download"). */
export const NO_PREVIEW_IMAGES = new Set([
  'heic',
  'heif',
  'raw',
  'cr2',
  'cr3',
  'nef',
  'arw',
  'dng',
  'orf',
  'rw2',
  'raf',
  'tif',
  'tiff',
  'psd',
]);

export function mimeFor(name: string): MimeInfo {
  const ext = extName(name);
  if (IMAGE[ext]) return { type: IMAGE[ext], kind: 'image' };
  if (VIDEO[ext]) return { type: VIDEO[ext], kind: 'video' };
  if (AUDIO[ext]) return { type: AUDIO[ext], kind: 'audio' };
  if (
    TEXT_EXTENSIONS.has(ext) ||
    (!ext && TEXT_NAMES.has(name.toLowerCase())) ||
    name.startsWith('.')
  ) {
    return { type: 'text/plain; charset=utf-8', kind: 'text' };
  }
  return { type: 'application/octet-stream', kind: 'other' };
}

/** Mime shown in listings (null when unknown). */
export function listingMime(name: string): string | null {
  const m = mimeFor(name);
  return m.kind === 'other' ? null : m.type.split(';')[0]!;
}

/** Magic bytes for raster formats; SVG/text are not sniffed (they are sandboxed instead). */
export function magicMatches(type: string, head: Buffer): boolean {
  const starts = (...b: number[]) => b.every((x, i) => head[i] === x);
  const ascii = (off: number, s: string) =>
    head.subarray(off, off + s.length).toString('latin1') === s;
  switch (type) {
    case 'image/jpeg':
      return starts(0xff, 0xd8, 0xff);
    case 'image/png':
      return starts(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a);
    case 'image/gif':
      return ascii(0, 'GIF87a') || ascii(0, 'GIF89a');
    case 'image/webp':
      return ascii(0, 'RIFF') && ascii(8, 'WEBP');
    case 'image/avif':
      return ascii(4, 'ftyp') && (ascii(8, 'avif') || ascii(8, 'avis'));
    case 'image/bmp':
      return ascii(0, 'BM');
    case 'image/x-icon':
      return starts(0, 0, 1, 0);
    default:
      return true;
  }
}

/** How /raw serves a file: inline only for allowlisted kinds whose bytes look right. */
/** Web documents and scripts: attachment even though the editor treats them as text (ADR-0006). */
const ACTIVE_TEXT = new Set('html htm xml js mjs cjs jsx ts tsx vue svelte'.split(' '));

export function rawDisposition(
  name: string,
  head: Buffer | null,
): { type: string; inline: boolean } {
  const m = mimeFor(name);
  if (m.kind === 'other' || (m.kind === 'text' && ACTIVE_TEXT.has(extName(name))))
    return { type: 'application/octet-stream', inline: false };
  if (m.kind === 'image' && head && !magicMatches(m.type, head)) {
    return { type: 'application/octet-stream', inline: false };
  }
  return { type: m.type, inline: true };
}

/** RFC 6266 / 5987 filename parameter that survives any byte in the name. */
export function contentDisposition(kind: 'inline' | 'attachment', name: string): string {
  const ascii = name.replace(/[^\x20-\x7e]|["\\]/g, '_');
  return `${kind}; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(name)}`;
}
