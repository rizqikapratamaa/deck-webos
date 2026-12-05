/**
 * Strict POSIX shell quoting (ADR-0003). An SSH `exec` request carries a single command
 * string that the remote login shell parses, so there is no argv over the wire. Every
 * command Deck runs is built from an argv array with `buildCommand`; raw strings are
 * never concatenated. Assumes a POSIX-compatible login shell (bash, dash, zsh).
 */
export function shQuote(arg: string): string {
  if (typeof arg !== 'string') throw new TypeError('argument must be a string');
  if (arg.includes('\0')) throw new Error('argument contains NUL');
  return `'${arg.replace(/'/g, `'\\''`)}'`;
}

export function buildCommand(argv: readonly string[]): string {
  if (argv.length === 0) throw new Error('empty argv');
  return argv.map(shQuote).join(' ');
}
