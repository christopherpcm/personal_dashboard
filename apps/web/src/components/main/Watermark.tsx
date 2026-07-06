/** Faint notebook + pencil doodle shown in the empty right area (TickTick parity). */
export function Watermark() {
  return (
    <svg
      viewBox="0 0 200 160"
      width="260"
      height="208"
      fill="none"
      stroke="#2A2A2A"
      strokeWidth="1.5"
      aria-hidden
    >
      {/* notebook */}
      <rect x="55" y="55" width="90" height="66" rx="6" transform="rotate(-8 100 88)" />
      <line x1="60" y1="78" x2="130" y2="68" />
      <line x1="63" y1="92" x2="133" y2="82" />
      <line x1="66" y1="106" x2="126" y2="97" />
      {/* pencil */}
      <path d="M150 60 l24 -18 6 8 -24 18 -8 1 z" />
      {/* check card */}
      <rect x="20" y="18" width="46" height="34" rx="5" transform="rotate(10 43 35)" />
      <path d="M32 36 l7 7 12 -14" />
      {/* coffee cup */}
      <circle cx="38" cy="132" r="14" />
      <circle cx="38" cy="132" r="8" />
      <path d="M52 128 c8 0 8 10 0 10" />
    </svg>
  );
}
