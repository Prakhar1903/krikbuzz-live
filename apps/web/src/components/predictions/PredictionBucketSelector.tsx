import { useId } from 'react';
import { Check } from 'lucide-react';
import type { PredictionBucket } from '../../types/predictions';
import { getBucketMeta, PREDICTION_BUCKETS } from '../../utils/predictionHelpers';
import { PredictionTrajectory } from './PredictionTrajectory';

export interface PredictionBucketSelectorProps {
  readonly selectedBucket: PredictionBucket | null;
  readonly onSelect: (bucket: PredictionBucket) => void;
  readonly disabled?: boolean;
  readonly preview?: boolean;
  readonly submitting?: boolean;
  readonly compact?: boolean;
  readonly legendText: string;
  readonly describedById?: string;
}

export function PredictionBucketSelector({
  selectedBucket,
  onSelect,
  disabled = false,
  preview = false,
  submitting = false,
  compact = false,
  legendText,
  describedById,
}: PredictionBucketSelectorProps) {
  const groupName = useId();

  return (
    <fieldset
      disabled={disabled || submitting}
      aria-describedby={describedById}
      className="min-w-0 border-0 p-0 m-0"
    >
      <legend className="sr-only">{legendText}</legend>
      <div className="grid grid-cols-3 gap-2 sm:gap-2.5">
        {PREDICTION_BUCKETS.map((bucket) => {
          const meta = getBucketMeta(bucket);
          const isSelected = selectedBucket === bucket;
          const isInteractive = !disabled && !submitting;

          return (
            <label
              key={bucket}
              className={`group relative flex min-w-0 flex-col items-center justify-between rounded-[12px] border text-center transition-all duration-150 select-none ${
                compact ? 'min-h-[78px] px-1.5 py-2.5' : 'min-h-[108px] px-2.5 py-3.5'
              } ${
                isSelected
                  ? 'border-[#9ed126] bg-[var(--accent)] text-[#050d20] shadow-[0_6px_18px_-8px_rgba(197,246,74,0.65)]'
                  : isInteractive
                    ? 'cursor-pointer border-[var(--border-strong)] bg-[var(--surface-muted)] text-[var(--text-primary)] hover:-translate-y-[1px] hover:border-[var(--primary)] hover:bg-[var(--surface-hover)]'
                    : preview
                      ? 'border-[var(--border-strong)] bg-[var(--surface-muted)] text-[var(--text-primary)]'
                      : 'cursor-not-allowed border-[var(--border)] bg-[var(--surface-muted)] text-[var(--text-muted)] opacity-70'
              } focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-[var(--focus-ring)]`}
            >
              <input
                type="radio"
                name={groupName}
                value={meta.apiValue}
                checked={isSelected}
                disabled={disabled || submitting}
                onChange={() => onSelect(bucket)}
                aria-label={meta.ariaLabel}
                className="sr-only"
              />

              {/* Checkmark badge when selected */}
              {isSelected && (
                <span
                  aria-hidden="true"
                  className="absolute top-1.5 right-1.5 inline-flex h-4 w-4 items-center justify-center rounded-full bg-[#050d20] text-[var(--accent)]"
                >
                  <Check size={10} strokeWidth={3} />
                </span>
              )}

              <div
                className={`flex items-center justify-center ${
                  isSelected
                    ? 'text-[#050d20]'
                    : isInteractive
                      ? 'text-[var(--text-secondary)] group-hover:text-[var(--primary)]'
                      : 'text-[var(--text-muted)]'
                }`}
              >
                <PredictionTrajectory
                  bucket={bucket}
                  compact={compact}
                  selected={isSelected}
                />
              </div>

              <span
                className={`font-display font-bold leading-none tracking-[-0.02em] tabular-nums ${
                  compact ? 'mt-1 text-[24px] sm:text-[26px]' : 'mt-1.5 text-[30px] sm:text-[34px]'
                }`}
              >
                {meta.displayLabel}
              </span>

              {!compact && (
                <span
                  className={`mt-1 text-[11px] font-semibold tracking-[0.04em] uppercase ${
                    isSelected ? 'text-[#081632]/85' : 'text-[var(--text-muted)]'
                  }`}
                >
                  {meta.descriptor}
                </span>
              )}
            </label>
          );
        })}
      </div>
    </fieldset>
  );
}
