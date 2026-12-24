export interface MatchIntelligenceMarkProps {
  readonly size?: number;
  readonly spinning?: boolean;
  readonly className?: string;
}

/**
 * Original Krikbuzz Match Intelligence mark: a cricket ball with twin seam lines,
 * stitch ticks, an orbit arc, and a four-point intelligence sparkle.
 */
export function MatchIntelligenceMark({
  size = 24,
  spinning = false,
  className = '',
}: MatchIntelligenceMarkProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 32 32"
      fill="none"
      aria-hidden="true"
      className={`shrink-0 ${spinning ? 'brand-spinner' : ''} ${className}`}
    >
      {/* Subtle outer orbit arc */}
      <path
        d="M5.5 22.5A13 13 0 0 1 22.5 5.5"
        stroke="currentColor"
        strokeOpacity="0.35"
        strokeWidth="1.5"
        strokeLinecap="round"
      />
      {/* Cricket ball */}
      <circle
        cx="16"
        cy="16"
        r="9.5"
        stroke="currentColor"
        strokeWidth="1.75"
      />
      {/* Curved twin seam */}
      <path
        d="M11.5 7.8C14.8 12.2 14.8 19.8 11.5 24.2"
        stroke="currentColor"
        strokeWidth="1.3"
        strokeLinecap="round"
      />
      <path
        d="M14.2 7.2C17.5 12 17.5 20 14.2 24.8"
        stroke="currentColor"
        strokeWidth="1.3"
        strokeDasharray="1.8 2.2"
        strokeLinecap="round"
      />
      {/* Four-point intelligence sparkle */}
      <path
        d="M25.5 3.5L26.3 5.7L28.5 6.5L26.3 7.3L25.5 9.5L24.7 7.3L22.5 6.5L24.7 5.7L25.5 3.5Z"
        fill="currentColor"
      />
    </svg>
  );
}
