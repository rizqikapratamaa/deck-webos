/** The Deck mark: a code glyph, </>, in round strokes (original artwork, ADR-0019). */
export function Logo({ size = 20, title }: { size?: number; title?: string }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 64 64"
      role={title ? 'img' : undefined}
      aria-hidden={title ? undefined : true}
      aria-label={title}
    >
      <g
        fill="none"
        stroke="currentColor"
        strokeWidth="7"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <path d="M22 19 9 32l13 13" />
        <path d="M42 19l13 13-13 13" />
        <path d="M36.5 12 27.5 52" opacity="0.6" />
      </g>
    </svg>
  );
}
