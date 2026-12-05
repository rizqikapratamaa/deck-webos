import type { ComponentType, LazyExoticComponent } from 'react';
import type { LucideIcon } from 'lucide-react';
import type { AppId, Win } from '../wm/reducer';

/** Props every app component receives from its window (ADR-0012). */
export interface AppProps {
  win: Win;
  /** True when this window has focus. */
  active: boolean;
  /** Single full-screen window mode (< 768 px). */
  mobile: boolean;
  /** Aborted when the window closes: pass it to every fetch. */
  signal: AbortSignal;
}

export interface AppDef {
  id: AppId;
  title: string;
  icon: LucideIcon;
  component: LazyExoticComponent<ComponentType<AppProps>>;
  /** Only one window: opening again focuses it. */
  singleton: boolean;
  size: { w: number; h: number };
  min: { w: number; h: number };
  inDock: boolean;
  description: string;
}
