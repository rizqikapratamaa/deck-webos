import { extName, type FsEntry } from '@deck/shared';

/** What double-click does, by type (ADR-0012). */
export const IMAGE_EXT = new Set([
  'jpg',
  'jpeg',
  'png',
  'gif',
  'webp',
  'avif',
  'svg',
  'bmp',
  'ico',
]);
/** Images browsers cannot render: the viewer shows "no preview, download" (no converter). */
export const NO_PREVIEW_IMAGE_EXT = new Set([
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
export const VIDEO_EXT = new Set(['mp4', 'm4v', 'webm', 'mov', 'ogv']);
export const AUDIO_EXT = new Set(['mp3', 'm4a', 'aac', 'ogg', 'oga', 'opus', 'wav', 'flac']);
export const TEXT_EXT = new Set(
  (
    'txt md markdown log csv tsv json jsonc json5 yaml yml toml ini conf cfg env properties xml ' +
    'html htm css scss less js mjs cjs jsx ts tsx vue svelte py rb go rs java kt c h cc cpp hpp cs ' +
    'php pl lua sh bash zsh fish ps1 sql graphql gql proto dockerfile makefile gitignore editorconfig ' +
    'service timer socket nginx caddyfile tf hcl r swift dart ex exs erl hs ml clj scala gradle lock'
  ).split(' '),
);
const TEXT_NAMES = new Set([
  'dockerfile',
  'makefile',
  'caddyfile',
  'readme',
  'license',
  'authorized_keys',
  'config',
  'known_hosts',
]);

export type OpenKind =
  'dir' | 'image' | 'image-unsupported' | 'video' | 'audio' | 'text' | 'download';

export function kindForName(name: string): Exclude<OpenKind, 'dir'> {
  const ext = extName(name);
  if (IMAGE_EXT.has(ext)) return 'image';
  if (NO_PREVIEW_IMAGE_EXT.has(ext)) return 'image-unsupported';
  if (VIDEO_EXT.has(ext)) return 'video';
  if (AUDIO_EXT.has(ext)) return 'audio';
  if (
    TEXT_EXT.has(ext) ||
    (!ext && TEXT_NAMES.has(name.toLowerCase())) ||
    (name.startsWith('.') && !ext.includes('deck-part'))
  )
    return 'text';
  return 'download';
}

export function kindFor(e: Pick<FsEntry, 'name' | 'type' | 'targetType'>): OpenKind {
  const t = e.type === 'symlink' ? e.targetType : e.type;
  if (t === 'dir') return 'dir';
  if (t !== 'file') return 'download';
  return kindForName(e.name);
}
