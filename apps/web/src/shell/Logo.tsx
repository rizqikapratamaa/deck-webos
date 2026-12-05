/** The Deck mark: three stacked, offset panels (original artwork, ADR-0019). */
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
      <rect x="18" y="6" width="38" height="28" rx="6" fill="currentColor" opacity="0.35" />
      <rect x="12" y="16" width="38" height="28" rx="6" fill="currentColor" opacity="0.6" />
      <rect x="6" y="26" width="38" height="28" rx="6" fill="currentColor" />
      <rect x="12" y="33" width="14" height="3" rx="1.5" fill="var(--c-bg, #0e1114)" />
    </svg>
  );
}
