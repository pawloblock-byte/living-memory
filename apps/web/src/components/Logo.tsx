export function Logo({ compact = false }: { compact?: boolean }) {
  return (
    <div className="logo">
      <svg className="logo-mark" viewBox="0 0 40 40" width={compact ? 26 : 32} height={compact ? 26 : 32} aria-hidden="true">
        <defs>
          <radialGradient id="lm-core" cx="50%" cy="50%" r="55%">
            <stop offset="0%" stopColor="#e9fdff" />
            <stop offset="45%" stopColor="#5ff0ff" />
            <stop offset="100%" stopColor="#1f7fa8" />
          </radialGradient>
        </defs>
        <circle cx="20" cy="20" r="18" fill="none" stroke="rgba(120,240,255,0.18)" />
        <circle cx="20" cy="20" r="13" fill="none" stroke="rgba(120,240,255,0.35)" strokeDasharray="3 5" />
        <circle cx="20" cy="20" r="7" fill="url(#lm-core)" />
      </svg>
      {!compact && (
        <span className="logo-text">
          Living<span className="logo-accent">Memory</span>
        </span>
      )}
    </div>
  );
}
