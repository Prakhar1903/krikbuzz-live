import type { PredictionBucket } from '../../types/predictions';

export interface PredictionTrajectoryProps {
  readonly bucket: PredictionBucket;
  readonly compact?: boolean;
  readonly selected?: boolean;
}

/**
 * Custom miniature cricket-field trajectory illustration for each run range.
 * Marked aria-hidden because the numeric run range conveys the full meaning.
 */
export function PredictionTrajectory({
  bucket,
  compact = false,
  selected = false,
}: PredictionTrajectoryProps) {
  const heightClass = compact ? 'h-[22px] w-[42px]' : 'h-[32px] w-[60px]';

  return (
    <svg
      viewBox="0 0 64 34"
      fill="none"
      aria-hidden="true"
      className={`${heightClass} shrink-0 transition-transform duration-150 ${
        selected ? 'scale-[1.04]' : ''
      }`}
    >
      {/* Subtle pitch strip & crease mark */}
      <line
        x1="6"
        y1="28"
        x2="58"
        y2="28"
        stroke="currentColor"
        strokeOpacity={selected ? 0.35 : 0.22}
        strokeWidth="1.25"
        strokeLinecap="round"
      />
      <line
        x1="12"
        y1="25"
        x2="12"
        y2="31"
        stroke="currentColor"
        strokeOpacity={selected ? 0.45 : 0.28}
        strokeWidth="1.25"
        strokeLinecap="round"
      />

      {/* Curved boundary arc on the right */}
      <path
        d="M 46 6 C 53 12, 55 20, 54 28"
        stroke="currentColor"
        strokeOpacity={bucket === '11+' ? (selected ? 0.5 : 0.32) : 0.16}
        strokeWidth="1.2"
        strokeDasharray="2.5 2.5"
        strokeLinecap="round"
      />

      {bucket === '0-5' && (
        <>
          {/* Short grounded trajectory staying close to the pitch */}
          <path
            d="M 12 26 Q 22 22 31 26"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
          />
          <circle cx="32" cy="26" r="2.3" fill="currentColor" />
        </>
      )}

      {bucket === '6-10' && (
        <>
          {/* Medium-length trajectory moving through the infield */}
          <path
            d="M 12 26 Q 28 11 44 25"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
          />
          <circle cx="44" cy="25" r="2.3" fill="currentColor" />
        </>
      )}

      {bucket === '11+' && (
        <>
          {/* High lofted trajectory crossing the boundary arc */}
          <path
            d="M 12 26 Q 32 1 56 12"
            stroke="currentColor"
            strokeWidth="2.1"
            strokeLinecap="round"
          />
          <circle cx="56" cy="12" r="2.5" fill="currentColor" />
        </>
      )}
    </svg>
  );
}
