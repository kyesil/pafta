/** The mark is a map sheet with its registration ticks and a pipe run that draws a P. */
export function Mark({ className, light }: { className?: string; light?: boolean }) {
  const sheet = light ? "#ffffff" : "var(--color-blueprint)";
  const run = "#ffc531";
  return (
    <svg viewBox="0 0 32 32" className={className} aria-hidden="true">
      <rect x="3" y="3" width="26" height="26" rx="3.6" fill="none" stroke={sheet} strokeWidth="2.2" />
      <path d="M16 4v3M16 25v3M4 16h3M25 16h3" stroke={sheet} strokeWidth="1.9" />
      <path d="M11.5 27.9V9.5h8.1l3 3v4.4l-3 3h-8.1" fill="none" stroke={run} strokeWidth="2.4" strokeLinejoin="miter" />
      <circle cx="11.5" cy="19.9" r="2.4" fill={light ? "#0b2747" : "var(--color-sheet)"} stroke={run} strokeWidth="1.7" />
    </svg>
  );
}

export function Logo({ className, light }: { className?: string; light?: boolean }) {
  return (
    <span className={`inline-flex items-center gap-2 ${className ?? ""}`}>
      <Mark className="h-full w-auto" light={light} />
      <span className="display text-[1.15em] font-bold leading-none" style={{ color: light ? "#ffffff" : "var(--color-blueprint)" }}>
        Pafta
      </span>
    </span>
  );
}
