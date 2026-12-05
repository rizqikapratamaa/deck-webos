import { parentPath, baseName, type FsEntry } from '@deck/shared';
import { download, rawUrl } from '../api/client';
import { appOpenArgs } from '../apps/registry';
import { wm } from '../wm/store';
import { kindFor } from './filetypes';

/** Opens Files at a folder (a new window each time, like a file manager). */
export function openFolder(path: string): void {
  wm.open(appOpenArgs('files', { path }, baseName(path) || '/'));
}

/** Double-click behaviour: opens an entry with the right app, or downloads it. */
export function openEntry(e: Pick<FsEntry, 'name' | 'path' | 'type' | 'targetType'>): void {
  const kind = kindFor(e);
  switch (kind) {
    case 'dir':
      return openFolder(e.path);
    case 'image':
    case 'image-unsupported':
      return wm.open(
        appOpenArgs('viewer', { path: e.path, dir: parentPath(e.path), seq: Date.now() }, e.name),
      );
    case 'video':
    case 'audio':
      return wm.open(appOpenArgs('media', { path: e.path, kind }, e.name, `media:${e.path}`));
    case 'text':
      return wm.open(appOpenArgs('editor', { path: e.path, seq: Date.now() }));
    default:
      return download(rawUrl(e.path, true));
  }
}
