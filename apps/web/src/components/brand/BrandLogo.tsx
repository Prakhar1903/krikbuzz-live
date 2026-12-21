export interface BrandLogoProps {
  compact?: boolean;
  tone?: 'auto' | 'light' | 'dark';
  className?: string;
}

/**
 * Original Krikbuzz Live brand identity:
 * - Stylized cricket ball with diagonal stitched seam and motion slashes
 * - Geometric negative-space "K" cut inside the sphere
 * - Forward-leaning Barlow Condensed wordmark paired with a restrained LIVE mark
 */
export function BrandLogo({ compact = false, tone = 'auto', className = '' }: BrandLogoProps) {
  const wordmarkColor =
    tone === 'light'
      ? 'text-white'
      : tone === 'dark'
        ? 'text-[#081632]'
        : 'text-[var(--text-primary)]';

  const liveBadgeClass =
    tone === 'light'
      ? 'border-[rgba(197,246,74,0.4)] bg-[rgba(197,246,74,0.14)] text-[#c5f64a]'
      : tone === 'dark'
        ? 'border-[#081632]/15 bg-[#081632] text-[#c5f64a]'
        : 'border-[var(--border-strong)] bg-[var(--navy)] text-[#c5f64a]';

  return (
    <span className={`inline-flex items-center gap-2.5 select-none ${className}`}>
      <svg
        width="32"
        height="32"
        viewBox="0 0 64 64"
        fill="none"
        aria-hidden="true"
        className="shrink-0"
      >
        <rect width="64" height="64" rx="16" fill="#081632" />
        <defs>
          <clipPath id="kb-logo-clip">
            <circle cx="33" cy="32" r="20" />
          </clipPath>
          <linearGradient
            id="kb-logo-grad"
            x1="16"
            y1="12"
            x2="50"
            y2="52"
            gradientUnits="userSpaceOnUse"
          >
            <stop offset="0%" stopColor="#1D6BFF" />
            <stop offset="60%" stopColor="#0E44B8" />
            <stop offset="100%" stopColor="#06215E" />
          </linearGradient>
        </defs>
        <path d="M9 22.5H19.5" stroke="#C5F64A" strokeWidth="3.2" strokeLinecap="round" />
        <path
          d="M6.5 32H15.5"
          stroke="#C5F64A"
          strokeWidth="3.2"
          strokeLinecap="round"
          opacity="0.72"
        />
        <path
          d="M10.5 41.5H18"
          stroke="#528BFF"
          strokeWidth="3.2"
          strokeLinecap="round"
          opacity="0.88"
        />
        <circle cx="33" cy="32" r="20" fill="url(#kb-logo-grad)" />
        <g clipPath="url(#kb-logo-clip)">
          <circle cx="26" cy="21" r="14" fill="#FFFFFF" opacity="0.1" />
          <path
            d="M16 14C29 22 36 33 44 50"
            stroke="#C5F64A"
            strokeWidth="2.6"
            strokeDasharray="3.2 2.4"
            strokeLinecap="round"
            opacity="0.92"
          />
          <path d="M25.5 20.5V43.5" stroke="#F8FAFC" strokeWidth="4.4" strokeLinecap="round" />
          <path
            d="M40.5 21L28.5 32L41.5 43.5"
            stroke="#F8FAFC"
            strokeWidth="4.4"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </g>
      </svg>

      {!compact && (
        <span className="inline-flex items-baseline gap-1.5">
          <span
            className={`font-display text-[23px] leading-none font-extrabold tracking-[-0.01em] uppercase italic ${wordmarkColor}`}
          >
            Krikbuzz
          </span>
          <span
            className={`rounded-[5px] border px-1.5 py-[2px] font-display text-[11px] leading-none font-bold tracking-[0.12em] uppercase ${liveBadgeClass}`}
          >
            Live
          </span>
        </span>
      )}
    </span>
  );
}

/**
 * Brand loading mark using the recurring cricket seam motif.
 */
export function SeamSpinner({ size = 24, className = '' }: { size?: number; className?: string }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 32 32"
      fill="none"
      aria-hidden="true"
      className={`brand-spinner shrink-0 ${className}`}
    >
      <circle cx="16" cy="16" r="12" stroke="currentColor" strokeOpacity="0.2" strokeWidth="2.5" />
      <path
        d="M16 4A12 12 0 0 1 28 16"
        stroke="currentColor"
        strokeWidth="2.5"
        strokeLinecap="round"
      />
      <path
        d="M11 7.5C15.5 12 18 16.5 21 24.5"
        stroke="currentColor"
        strokeOpacity="0.55"
        strokeWidth="1.5"
        strokeDasharray="2.2 2"
        strokeLinecap="round"
      />
    </svg>
  );
}
