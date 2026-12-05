import type { Extension } from '@codemirror/state';
import { StreamLanguage, type StreamParser } from '@codemirror/language';
import { baseName, extName } from '@deck/shared';

export interface Lang {
  label: string;
  /** Lazily imports the language pack (one chunk per pack). */
  load: () => Promise<Extension>;
}

const legacy = (label: string, parser: () => Promise<StreamParser<unknown>>): Lang => ({
  label,
  load: async () => StreamLanguage.define(await parser()),
});

const js = (label: string, jsx: boolean, typescript: boolean): Lang => ({
  label,
  load: async () => (await import('@codemirror/lang-javascript')).javascript({ jsx, typescript }),
});

const shell = legacy(
  'Shell',
  async () => (await import('@codemirror/legacy-modes/mode/shell')).shell,
);
const ini = legacy(
  'INI',
  async () => (await import('@codemirror/legacy-modes/mode/properties')).properties,
);
const nginx = legacy(
  'Nginx',
  async () => (await import('@codemirror/legacy-modes/mode/nginx')).nginx,
);
const docker = legacy(
  'Dockerfile',
  async () => (await import('@codemirror/legacy-modes/mode/dockerfile')).dockerFile,
);
const clike = (
  label: string,
  pick: (m: typeof import('@codemirror/legacy-modes/mode/clike')) => StreamParser<unknown>,
) => legacy(label, async () => pick(await import('@codemirror/legacy-modes/mode/clike')));

const BY_EXT: Record<string, Lang> = {
  js: js('JavaScript', false, false),
  mjs: js('JavaScript', false, false),
  cjs: js('JavaScript', false, false),
  jsx: js('JSX', true, false),
  ts: js('TypeScript', false, true),
  tsx: js('TSX', true, true),
  json: { label: 'JSON', load: async () => (await import('@codemirror/lang-json')).json() },
  css: { label: 'CSS', load: async () => (await import('@codemirror/lang-css')).css() },
  scss: legacy('SCSS', async () => (await import('@codemirror/legacy-modes/mode/css')).sCSS),
  less: legacy('Less', async () => (await import('@codemirror/legacy-modes/mode/css')).less),
  html: { label: 'HTML', load: async () => (await import('@codemirror/lang-html')).html() },
  md: {
    label: 'Markdown',
    load: async () => (await import('@codemirror/lang-markdown')).markdown(),
  },
  py: { label: 'Python', load: async () => (await import('@codemirror/lang-python')).python() },
  yaml: { label: 'YAML', load: async () => (await import('@codemirror/lang-yaml')).yaml() },
  xml: { label: 'XML', load: async () => (await import('@codemirror/lang-xml')).xml() },
  sql: { label: 'SQL', load: async () => (await import('@codemirror/lang-sql')).sql() },
  rs: { label: 'Rust', load: async () => (await import('@codemirror/lang-rust')).rust() },
  go: { label: 'Go', load: async () => (await import('@codemirror/lang-go')).go() },
  sh: shell,
  toml: legacy('TOML', async () => (await import('@codemirror/legacy-modes/mode/toml')).toml),
  dockerfile: docker,
  ini,
  nginx,
  rb: legacy('Ruby', async () => (await import('@codemirror/legacy-modes/mode/ruby')).ruby),
  lua: legacy('Lua', async () => (await import('@codemirror/legacy-modes/mode/lua')).lua),
  pl: legacy('Perl', async () => (await import('@codemirror/legacy-modes/mode/perl')).perl),
  ps1: legacy(
    'PowerShell',
    async () => (await import('@codemirror/legacy-modes/mode/powershell')).powerShell,
  ),
  diff: legacy('Diff', async () => (await import('@codemirror/legacy-modes/mode/diff')).diff),
  proto: legacy(
    'Protobuf',
    async () => (await import('@codemirror/legacy-modes/mode/protobuf')).protobuf,
  ),
  swift: legacy('Swift', async () => (await import('@codemirror/legacy-modes/mode/swift')).swift),
  c: clike('C', (m) => m.c),
  cpp: clike('C++', (m) => m.cpp),
  java: clike('Java', (m) => m.java),
  kt: clike('Kotlin', (m) => m.kotlin),
  cs: clike('C#', (m) => m.csharp),
  scala: clike('Scala', (m) => m.scala),
  dart: clike('Dart', (m) => m.dart),
};
const ALIAS: Record<string, string> = {
  jsonc: 'json',
  json5: 'json',
  htm: 'html',
  vue: 'html',
  svelte: 'html',
  markdown: 'md',
  yml: 'yaml',
  svg: 'xml',
  bash: 'sh',
  zsh: 'sh',
  env: 'sh',
  conf: 'ini',
  cfg: 'ini',
  properties: 'ini',
  service: 'ini',
  timer: 'ini',
  socket: 'ini',
  editorconfig: 'ini',
  gitconfig: 'ini',
  patch: 'diff',
  h: 'c',
  cc: 'cpp',
  hpp: 'cpp',
};
const BY_NAME: Record<string, Lang> = {
  dockerfile: docker,
  '.bashrc': shell,
  '.bash_profile': shell,
  '.profile': shell,
  '.zshrc': shell,
  '.env': shell,
  '.gitconfig': ini,
};

/** Language for a path, or null for plain text. */
export function langFor(path: string): Lang | null {
  const name = baseName(path).toLowerCase();
  if (BY_NAME[name]) return BY_NAME[name];
  if (name.startsWith('dockerfile.')) return docker;
  if (path.includes('/nginx/') && !name.endsWith('.md')) return nginx;
  const ext = extName(name);
  return BY_EXT[ALIAS[ext] ?? ext] ?? null;
}
