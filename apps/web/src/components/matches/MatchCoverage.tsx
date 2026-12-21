import type { MatchStatus } from '@krikbuzz/shared';

function StumpsIllustration() {
  return (
    <svg
      width="172"
      height="112"
      viewBox="0 0 172 112"
      fill="none"
      aria-hidden="true"
      className="mx-auto text-[var(--text-muted)]"
    >
      {/* Subtle pitch ground ellipse */}
      <ellipse cx="86" cy="92" rx="70" ry="12" fill="var(--surface-muted)" />
      {/* Popping & return crease lines */}
      <path d="M26 92H146" stroke="var(--border-strong)" strokeWidth="1.5" strokeLinecap="round" />
      <path
        d="M36 86L48 99M136 86L124 99"
        stroke="var(--border-strong)"
        strokeWidth="1.5"
        strokeLinecap="round"
      />
      {/* Seam-inspired dashed flight arc */}
      <path
        d="M20 74 C44 26 96 18 128 54"
        stroke="var(--primary)"
        strokeOpacity="0.45"
        strokeWidth="1.8"
        strokeDasharray="4.5 4"
        strokeLinecap="round"
      />
      {/* Stumps */}
      <g stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
        <rect x="64" y="24" width="6" height="66" rx="3" fill="var(--surface)" />
        <rect x="83" y="24" width="6" height="66" rx="3" fill="var(--surface)" />
        <rect x="102" y="24" width="6" height="66" rx="3" fill="var(--surface)" />
        {/* Bails */}
        <path d="M64 21.5H85" strokeWidth="3.2" stroke="var(--primary)" />
        <path d="M87 21.5H108" strokeWidth="3.2" stroke="var(--primary)" />
      </g>
      {/* Cricket ball resting beside stumps */}
      <g transform="translate(126 78)">
        <circle r="11" fill="var(--navy)" />
        <path
          d="M-7.5 -5C-2 -1 2 3 7.5 6.5"
          stroke="#C5F64A"
          strokeWidth="1.8"
          strokeDasharray="2.5 2"
          strokeLinecap="round"
        />
        <circle cx="-3.5" cy="-4.5" r="3" fill="#FFFFFF" opacity="0.16" />
      </g>
    </svg>
  );
}

export function MatchCoverage({ status }: { status: MatchStatus }) {
  const heading =
    status === 'live'
      ? 'Coverage feed connecting'
      : status === 'completed'
        ? 'No commentary archived'
        : 'Waiting for the first ball';

  const body =
    status === 'live'
      ? 'Live ball-by-ball commentary is not yet available in this session.'
      : status === 'completed'
        ? 'Delivery commentary is not available for this completed match.'
        : 'Ball-by-ball commentary will appear here when play begins.';

  return (
    <section
      aria-labelledby="match-coverage-heading"
      className="surface-card flex flex-col justify-between p-5 sm:p-6"
    >
      <div className="flex items-center justify-between border-b border-[var(--border)] pb-3.5">
        <h2
          id="match-coverage-heading"
          className="text-[18px] font-semibold tracking-[-0.01em] text-[var(--text-primary)]"
        >
          Match coverage
        </h2>
        <span className="text-[12px] font-medium text-[var(--text-muted)]">Ball by ball</span>
      </div>

      <div className="flex flex-1 flex-col items-center justify-center px-3 py-6 text-center sm:py-7">
        <StumpsIllustration />
        <h3 className="mt-4 text-[17px] font-semibold text-[var(--text-primary)]">{heading}</h3>
        <p className="mt-1.5 max-w-[38ch] text-[14.5px] leading-relaxed text-[var(--text-secondary)]">
          {body}
        </p>
      </div>
    </section>
  );
}
