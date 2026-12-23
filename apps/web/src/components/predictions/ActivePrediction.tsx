import { Lock } from 'lucide-react';
import type { PublicBall, ScorecardResponse } from '../../types/liveMatch';
import type { PublicPrediction } from '../../types/predictions';
import type { LiveScoreOverlay } from '../../utils/liveMatchReducer';
import {
  deriveActiveOverProgress,
  formatPredictionBucket,
  PREDICTION_BUCKETS,
} from '../../utils/predictionHelpers';

export interface ActivePredictionProps {
  readonly activePrediction: PublicPrediction;
  readonly feedDeliveries: readonly PublicBall[];
  readonly scorecard: ScorecardResponse | null;
  readonly liveOverlay: LiveScoreOverlay | null;
}

export function ActivePrediction({
  activePrediction,
  feedDeliveries,
  scorecard,
  liveOverlay,
}: ActivePredictionProps) {
  const progress = deriveActiveOverProgress({
    activePrediction,
    feedDeliveries,
    scorecard,
    liveOverlay,
  });

  if (!progress) return null;

  const { runs, legalBalls, currentBucket, isSyncing } = progress;

  let statusMessage = 'Waiting for settlement';
  if (isSyncing) {
    statusMessage = 'Syncing deliveries for this over…';
  } else if (legalBalls >= 6) {
    statusMessage = 'Over complete · Settling shortly';
  } else if (currentBucket === activePrediction.bucket) {
    statusMessage = 'Currently in your predicted range';
  } else if (activePrediction.bucket === '6-10' && runs < 6) {
    const needed = 6 - runs;
    statusMessage = `${needed} more ${needed === 1 ? 'run' : 'runs'} to reach your range`;
  } else if (activePrediction.bucket === '11+' && runs < 11) {
    const needed = 11 - runs;
    statusMessage = `${needed} more ${needed === 1 ? 'run' : 'runs'} to reach your range`;
  } else {
    statusMessage = 'Your range has been passed · Adjacent points still possible';
  }

  return (
    <section
      aria-labelledby="active-prediction-heading"
      className="surface-card p-4 sm:p-5"
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 text-[11.5px] font-bold tracking-[0.07em] text-[var(--text-secondary)] uppercase">
          <Lock size={13} aria-hidden="true" className="text-[var(--primary)]" />
          <span id="active-prediction-heading">Your Live Pick</span>
        </div>
        <span className="inline-flex items-center gap-1.5 rounded-full border border-[var(--border-strong)] bg-[var(--primary-soft)] px-2.5 py-0.5 text-[11px] font-semibold tracking-[0.03em] text-[var(--primary)] uppercase">
          <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-[var(--primary)]" />
          In Play
        </span>
      </div>

      <div className="mt-3 flex flex-wrap items-baseline justify-between gap-2">
        <div>
          <p className="font-display text-[22px] font-bold leading-tight text-[var(--text-primary)]">
            Over {activePrediction.displayOver} · {formatPredictionBucket(activePrediction.bucket)} runs
          </p>
          <p className="mt-0.5 text-[12.5px] text-[var(--text-secondary)]">{statusMessage}</p>
        </div>

        <div className="text-right">
          {isSyncing ? (
            <span className="text-[13px] font-medium text-[var(--text-muted)]">Syncing…</span>
          ) : (
            <p className="font-display text-[22px] font-bold leading-tight text-[var(--text-primary)] tabular-nums">
              {runs} {runs === 1 ? 'run' : 'runs'}
              <span className="ml-1.5 font-sans text-[12.5px] font-medium text-[var(--text-muted)]">
                ({legalBalls}/6 balls)
              </span>
            </p>
          )}
        </div>
      </div>

      {/* Segmented run-range visualization */}
      <div className="mt-3.5 grid grid-cols-3 gap-1.5" aria-label="Live over run-range progress">
        {PREDICTION_BUCKETS.map((bucket) => {
          const isPicked = bucket === activePrediction.bucket;
          const isCurrent = !isSyncing && bucket === currentBucket;

          return (
            <div
              key={bucket}
              className={`rounded-[8px] border px-2.5 py-2 text-center transition-colors duration-150 ${
                isCurrent && isPicked
                  ? 'border-[#9ed126] bg-[var(--accent)] text-[#050d20]'
                  : isCurrent
                    ? 'border-[var(--primary)] bg-[var(--primary-soft)] text-[var(--primary)]'
                    : isPicked
                      ? 'border-[var(--border-strong)] bg-[var(--surface-hover)] text-[var(--text-primary)]'
                      : 'border-[var(--border)] bg-[var(--surface-muted)] text-[var(--text-muted)]'
              }`}
            >
              <div className="font-display text-[16px] font-bold leading-none tabular-nums">
                {formatPredictionBucket(bucket)}
              </div>
              <div className="mt-1 text-[10.5px] font-semibold tracking-[0.03em] uppercase">
                {isCurrent ? (isPicked ? 'On target' : `${runs} runs`) : isPicked ? 'Your pick' : '—'}
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}
