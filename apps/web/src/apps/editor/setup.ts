import { closeBrackets, closeBracketsKeymap } from '@codemirror/autocomplete';
import { defaultKeymap, history, historyKeymap, indentWithTab } from '@codemirror/commands';
import {
  HighlightStyle,
  bracketMatching,
  defaultHighlightStyle,
  indentOnInput,
  syntaxHighlighting,
} from '@codemirror/language';
import {
  highlightSelectionMatches,
  openSearchPanel,
  search,
  searchKeymap,
} from '@codemirror/search';
import { Compartment, EditorState, type Extension } from '@codemirror/state';
import {
  EditorView,
  drawSelection,
  highlightActiveLine,
  highlightActiveLineGutter,
  highlightSpecialChars,
  keymap,
  lineNumbers,
} from '@codemirror/view';

/** Per-view settings, reconfigured whenever a tab's state is shown. */
export const langConf = new Compartment();
export const wrapConf = new Compartment();
export const fontConf = new Compartment();

export const wrapExt = (on: boolean): Extension => (on ? EditorView.lineWrapping : []);
export const fontExt = (px: number): Extension =>
  EditorView.theme({ '&': { fontSize: `${px}px` } });

/** Opens the search panel with the cursor in the replace field. */
function openReplace(view: EditorView): boolean {
  openSearchPanel(view);
  view.dom.querySelector<HTMLInputElement>('.cm-search input[name=replace]')?.focus();
  return true;
}

// The default style's colours are tuned for a white page: keep its tags, use theme tokens.
const TOKEN: Record<string, string> = {
  '#404740': 'var(--c-text-muted)',
  '#708': 'var(--c-accent-fg)',
  '#219': 'var(--c-danger)',
  '#164': 'var(--c-warn)',
  '#a11': 'var(--c-ok)',
  '#e40': 'var(--c-danger)',
  '#00f': 'var(--c-focus)',
  '#30a': 'var(--c-text)',
  '#085': 'var(--c-warn)',
  '#167': 'var(--c-warn)',
  '#256': 'var(--c-focus)',
  '#00c': 'var(--c-focus)',
  '#940': 'var(--c-text-muted)',
  '#f00': 'var(--c-danger)',
};
const highlight = HighlightStyle.define(
  defaultHighlightStyle.specs.map((s) =>
    s.color ? { ...s, color: TOKEN[s.color] ?? s.color } : s,
  ),
);

const theme = EditorView.theme({
  '&': { height: '100%', color: 'var(--c-text)', backgroundColor: 'var(--c-surface-1)' },
  '.cm-scroller': { fontFamily: 'var(--font-mono)', lineHeight: '1.5' },
  '.cm-content': { caretColor: 'var(--c-accent)' },
  '.cm-cursor, .cm-dropCursor': { borderLeftColor: 'var(--c-accent)' },
  '&.cm-focused': { outline: 'none' },
  '&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, .cm-selectionBackground, .cm-content ::selection':
    { backgroundColor: 'var(--c-selection)' },
  '.cm-gutters': {
    backgroundColor: 'var(--c-surface-2)',
    color: 'var(--c-text-faint)',
    borderRight: '1px solid var(--c-border)',
  },
  '.cm-activeLine': { backgroundColor: 'var(--c-accent-weak)' },
  '.cm-activeLineGutter': { backgroundColor: 'var(--c-surface-3)', color: 'var(--c-text)' },
  '&.cm-focused .cm-matchingBracket': {
    backgroundColor: 'var(--c-accent-weak)',
    outline: '1px solid var(--c-accent)',
  },
  '&.cm-focused .cm-nonmatchingBracket': { backgroundColor: 'var(--c-danger-weak)' },
  '.cm-searchMatch': { backgroundColor: 'var(--c-warn-weak)', outline: '1px solid var(--c-warn)' },
  '.cm-searchMatch.cm-searchMatch-selected': { backgroundColor: 'var(--c-selection)' },
  '.cm-selectionMatch': { backgroundColor: 'var(--c-accent-weak)' },
  '.cm-panels': {
    backgroundColor: 'var(--c-surface-2)',
    color: 'var(--c-text)',
    fontFamily: 'var(--font-ui)',
  },
  '.cm-panels.cm-panels-bottom': { borderTop: '1px solid var(--c-border)' },
  '.cm-panels.cm-panels-top': { borderBottom: '1px solid var(--c-border)' },
  '.cm-textfield': {
    backgroundColor: 'var(--c-surface-1)',
    color: 'var(--c-text)',
    border: '1px solid var(--c-border)',
    borderRadius: 'var(--r-1)',
    minHeight: 'var(--control-h)',
  },
  '.cm-button': {
    backgroundImage: 'none',
    backgroundColor: 'var(--c-surface-3)',
    color: 'var(--c-text)',
    border: '1px solid var(--c-border)',
    borderRadius: 'var(--r-1)',
    minHeight: 'var(--control-h)',
  },
  '.cm-panel.cm-search label': { fontSize: 'var(--text-sm)' },
});

export function createState(
  doc: string,
  o: { lang: Extension; wrap: boolean; fontSize: number },
): EditorState {
  return EditorState.create({
    doc,
    extensions: [
      lineNumbers(),
      highlightActiveLineGutter(),
      highlightSpecialChars(),
      history(),
      drawSelection(),
      EditorState.allowMultipleSelections.of(true),
      indentOnInput(),
      syntaxHighlighting(highlight),
      bracketMatching(),
      closeBrackets(),
      highlightActiveLine(),
      highlightSelectionMatches(),
      search({ top: true }),
      keymap.of([
        { key: 'Mod-h', run: openReplace, preventDefault: true },
        { key: 'Mod-Alt-f', run: openReplace, preventDefault: true },
        ...closeBracketsKeymap,
        ...defaultKeymap,
        ...searchKeymap,
        ...historyKeymap,
        indentWithTab,
      ]),
      theme,
      langConf.of(o.lang),
      wrapConf.of(wrapExt(o.wrap)),
      fontConf.of(fontExt(o.fontSize)),
    ],
  });
}
