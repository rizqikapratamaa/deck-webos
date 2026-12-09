import { lazy } from 'react';
import { EMBED_APPS, type EmbedApp, type Embeds } from '@deck/shared';
import {
  Activity,
  Bot,
  Code2,
  Container,
  FileText,
  Film,
  FolderOpen,
  Gamepad2,
  Image,
  ScrollText,
  Settings,
  SquareTerminal,
} from 'lucide-react';
import type { AppId } from '../wm/reducer';
import type { AppDef } from './types';

/** All apps; components are code-split and loaded on first open. */
export const APPS: Record<AppId, AppDef> = {
  files: {
    id: 'files',
    title: 'Files',
    icon: FolderOpen,
    component: lazy(() => import('./files/FilesApp')),
    singleton: false,
    size: { w: 900, h: 580 },
    min: { w: 360, h: 260 },
    inDock: true,
    description: 'Browse, upload and manage files',
  },
  terminal: {
    id: 'terminal',
    title: 'Terminal',
    icon: SquareTerminal,
    component: lazy(() => import('./terminal/TerminalApp')),
    singleton: false,
    size: { w: 820, h: 520 },
    min: { w: 360, h: 220 },
    inDock: true,
    description: 'Shell sessions that survive disconnects',
  },
  monitor: {
    id: 'monitor',
    title: 'System Monitor',
    icon: Activity,
    component: lazy(() => import('./monitor/MonitorApp')),
    singleton: true,
    size: { w: 860, h: 600 },
    min: { w: 360, h: 300 },
    inDock: true,
    description: 'CPU, memory, disks, network and processes',
  },
  editor: {
    id: 'editor',
    title: 'Text Editor',
    icon: FileText,
    component: lazy(() => import('./editor/EditorApp')),
    singleton: true,
    size: { w: 860, h: 600 },
    min: { w: 360, h: 260 },
    inDock: true,
    description: 'Edit text and code files',
  },
  viewer: {
    id: 'viewer',
    title: 'Image Viewer',
    icon: Image,
    component: lazy(() => import('./viewer/ViewerApp')),
    singleton: true,
    size: { w: 900, h: 640 },
    min: { w: 320, h: 260 },
    inDock: false,
    description: 'View images',
  },
  media: {
    id: 'media',
    title: 'Media Player',
    icon: Film,
    component: lazy(() => import('./media/MediaApp')),
    singleton: false,
    size: { w: 760, h: 480 },
    min: { w: 320, h: 200 },
    inDock: false,
    description: 'Play audio and video',
  },
  audit: {
    id: 'audit',
    title: 'Audit Log',
    icon: ScrollText,
    component: lazy(() => import('./audit/AuditApp')),
    singleton: true,
    size: { w: 980, h: 600 },
    min: { w: 360, h: 300 },
    inDock: true,
    description: 'Security events and chain verification',
  },
  settings: {
    id: 'settings',
    title: 'Settings',
    icon: Settings,
    component: lazy(() => import('./settings/SettingsApp')),
    singleton: true,
    size: { w: 640, h: 560 },
    min: { w: 320, h: 300 },
    inDock: true,
    description: 'Theme, wallpaper, session',
  },
  games: {
    id: 'games',
    title: 'Games',
    icon: Gamepad2,
    component: lazy(() => import('./games/GamesApp')),
    singleton: true,
    size: { w: 560, h: 680 },
    min: { w: 320, h: 420 },
    inDock: true,
    description: 'Snake, Sudoku, Bounce and Blockfall',
  },
  docker: {
    id: 'docker',
    title: 'Containers',
    icon: Container,
    component: lazy(() => import('./docker/DockerApp')),
    singleton: true,
    size: { w: 1040, h: 600 },
    min: { w: 340, h: 260 },
    inDock: true,
    description: 'Containers, their state and logs (read-only)',
  },
  hermes: {
    id: 'hermes',
    title: 'Hermes',
    icon: Bot,
    component: lazy(() => import('./frame/FrameApp')),
    singleton: true,
    size: { w: 1000, h: 680 },
    min: { w: 360, h: 300 },
    inDock: true,
    description: 'Hermes Agent workspace',
  },
  vscode: {
    id: 'vscode',
    title: 'VS Code',
    icon: Code2,
    component: lazy(() => import('./frame/FrameApp')),
    singleton: true,
    size: { w: 1200, h: 760 },
    min: { w: 360, h: 300 },
    inDock: true,
    description: 'Code editor on the server',
  },
};

/** A framed app shows only when the server has its URL (ADR-0023). */
export const appAvailable = (id: AppId, embeds: Embeds | undefined) =>
  !(EMBED_APPS as readonly string[]).includes(id) || Boolean(embeds?.[id as EmbedApp]);

export const DOCK_APPS = (Object.values(APPS) as AppDef[]).filter((a) => a.inDock);

/** Opens an app window (singletons focus their existing window). */
export function appOpenArgs(
  id: AppId,
  props?: Record<string, unknown>,
  title?: string,
  key?: string,
) {
  const def = APPS[id];
  return {
    app: id,
    title: title ?? def.title,
    props,
    key: key ?? (def.singleton ? id : null),
    size: def.size,
    min: def.min,
  };
}
