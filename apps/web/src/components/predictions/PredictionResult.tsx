import { CheckCircle2, MinusCircle, Sparkles, X } from 'lucide-react';
import type { PublicPrediction } from '../../types/predictions';
import { formatPredictionBucket } from '../../utils/predictionHelpers';

export interface PredictionResultProps {
  readonly result: PublicPrediction;
  readonly onDismiss: () => void;
}

export function PredictionResult({ result, onDismiss }: PredictionResultProps) {
  const isVoid = result.status === 'void';
  const points = result.pointsAwarded ?? 0;
  const isExact = !isVoid && points === 10;
  const isAdjacent = !isVoid && points === 3;

  const containerClass = isExact
    ? 'border-[#9ed126] bg-[var(--accent)] text-[#050d20]'
    : isAdjacent
      ? 'border-[var(--primary)] bg-[var(--primary-soft)] text-[var(--text-primary)]'
      : 'border-[var(--border-strong)] bg-[var(--surface-muted)] text-[var(--text-primary)]';

  const title = isVoid
    ? 'Prediction void'
    : isExact
      ? 'Perfect pick'
      : isAdjacent
        ? 'Close call'
        : 'Over complete';

  const pointsText = isVoid ? 'Void' : `+${points} pts`;

  return (
    <div
      role="status"
      aria-live="polite"
      className={`kb-pred-reveal flex items-center justify-between gap-3 rounded-[12px] border px-4 py-3 shadow-[var(--shadow-sm)] ${containerClass}`}
    >
      <div className="flex min-w-0 items-center gap-3">
        <span className="shrink-0" aria-hidden="true">
          {isExact ? (
            <Sparkles size={18} />
          ) : isVoid ? (
            <MinusCircle size={18} className="text-[var(--text-muted)]" />
          ) : (
            <CheckCircle2
              size={18}
              className={isAdjacent ? 'text-[var(--primary)]' : 'text-[var(--text-muted)]'}
            />
          )}
        </span>

        <div className="min-w-0">
          <p className="text-[13.5px] font-bold leading-snug">
            {title} · Over {result.displayOver}
          </p>
          <p
            className={`text-[12.5px] ${
              isExact ? 'text-[#081632]/85' : 'text-[var(--text-secondary)]'
            }`}
          >
            {isVoid
              ? 'The over was incomplete or unplayed.'
              : `Your pick ${formatPredictionBucket(result.bucket)} · Actual ${result.actualRuns ?? 0} runs`}
          </p>
        </div>
      </div>

      <div className="flex shrink-0 items-center gap-2.5">
        <span
          className={`font-display text-[22px] font-bold leading-none tabular-nums ${
            isExact
              ? 'text-[#050d20]'
              : isAdjacent
                ? 'text-[var(--primary)]'
                : 'text-[var(--text-secondary)]'
          }`}
        >
          {pointsText}
        </span>
        <button
          type="button"
          onClick={onDismiss}
          aria-label="Dismiss prediction result"
          className={`inline-flex h-7 w-7 items-center justify-center rounded-full transition-colors ${
            isExact
              ? 'hover:bg-[#050d20]/10 text-[#050d20]'
              : 'hover:bg-[var(--surface-hover)] text-[var(--text-muted)]'
          }`}
        >
          <X size={14} aria-hidden="true" />
        </button>
      </div>
    </div>
  );
}
