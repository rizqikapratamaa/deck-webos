export type DiffLine = { op: ' ' | '+' | '-'; text: string };

/** LCS table cells above this fall back to "all removed, all added" (16 MB of Uint32). */
const MAX_CELLS = 4_000_000;

/**
 * Line diff from `a` (old) to `b` (new): common prefix and suffix are trimmed, the
 * middle is aligned by longest common subsequence.
 */
export function lineDiff(a: string, b: string): DiffLine[] {
  const x = a.split('\n');
  const y = b.split('\n');
  let pre = 0;
  while (pre < x.length && pre < y.length && x[pre] === y[pre]) pre++;
  let suf = 0;
  while (
    suf < x.length - pre &&
    suf < y.length - pre &&
    x[x.length - 1 - suf] === y[y.length - 1 - suf]
  )
    suf++;
  const xs = x.slice(pre, x.length - suf);
  const ys = y.slice(pre, y.length - suf);
  const out: DiffLine[] = x.slice(0, pre).map((text) => ({ op: ' ', text }));
  const n = xs.length;
  const m = ys.length;

  if (n * m > MAX_CELLS) {
    for (const text of xs) out.push({ op: '-', text });
    for (const text of ys) out.push({ op: '+', text });
  } else {
    // lcs[i * (m + 1) + j] = LCS length of xs[i..] and ys[j..]
    const w = m + 1;
    const lcs = new Uint32Array((n + 1) * w);
    for (let i = n - 1; i >= 0; i--)
      for (let j = m - 1; j >= 0; j--)
        lcs[i * w + j] =
          xs[i] === ys[j]
            ? lcs[(i + 1) * w + j + 1]! + 1
            : Math.max(lcs[(i + 1) * w + j]!, lcs[i * w + j + 1]!);
    let i = 0;
    let j = 0;
    while (i < n || j < m) {
      if (i < n && j < m && xs[i] === ys[j]) {
        out.push({ op: ' ', text: xs[i++]! });
        j++;
      } else if (i < n && (j === m || lcs[(i + 1) * w + j]! >= lcs[i * w + j + 1]!)) {
        out.push({ op: '-', text: xs[i++]! });
      } else {
        out.push({ op: '+', text: ys[j++]! });
      }
    }
  }
  for (const text of x.slice(x.length - suf)) out.push({ op: ' ', text });
  return out;
}
