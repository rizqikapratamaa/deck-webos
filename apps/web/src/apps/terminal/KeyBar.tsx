import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp } from 'lucide-react';
import type { ReactNode } from 'react';
import { ESC, TAB, type Arrow, type Mods } from './keys';
import styles from './Terminal.module.css';

/** Keys phones lack (ADR-0014). Buttons never take focus, so the on-screen keyboard stays open. */
export function KeyBar(props: {
  mods: Mods;
  onToggle: (m: keyof Mods) => void;
  onInput: (data: string) => void;
  onArrow: (dir: Arrow) => void;
}) {
  const key = (label: ReactNode, aria: string, run: () => void, pressed?: boolean) => (
    <button
      key={aria}
      type="button"
      className={styles.key}
      aria-label={aria}
      aria-pressed={pressed}
      onPointerDown={(e) => e.preventDefault()}
      onClick={run}
    >
      {label}
    </button>
  );
  const arrows: [Arrow, ReactNode][] = [
    ['left', <ArrowLeft key="l" size={16} aria-hidden />],
    ['up', <ArrowUp key="u" size={16} aria-hidden />],
    ['down', <ArrowDown key="d" size={16} aria-hidden />],
    ['right', <ArrowRight key="r" size={16} aria-hidden />],
  ];
  return (
    <div className={styles.keybar} role="toolbar" aria-label="Terminal keys">
      {key('Esc', 'Escape', () => props.onInput(ESC))}
      {key('Tab', 'Tab', () => props.onInput(TAB))}
      {key(
        'Ctrl',
        'Control (applies to the next key)',
        () => props.onToggle('ctrl'),
        props.mods.ctrl,
      )}
      {key('Alt', 'Alt (applies to the next key)', () => props.onToggle('alt'), props.mods.alt)}
      {arrows.map(([dir, icon]) => key(icon, `Arrow ${dir}`, () => props.onArrow(dir)))}
      {[
        ['|', 'Pipe'],
        ['~', 'Tilde'],
        ['/', 'Slash'],
        ['-', 'Minus'],
      ].map(([c, name]) => key(c, name!, () => props.onInput(c!)))}
    </div>
  );
}
