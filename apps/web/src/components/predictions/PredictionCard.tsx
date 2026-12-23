import { useId } from 'react';
import {
  AlertCircle,
  ArrowRight,
  CheckCircle2,
  Crosshair,
  Lock,
  RefreshCw,
} from 'lucide-react';
import { Link } from 'react-router-dom';
import { useAuth } from '../../hooks/useAuth';
import type { ConnectionStatus, PublicBall, ScorecardResponse } from '../../types/liveMatch';
import type { PredictionBucket, PredictionStateResponse } from '../../types/predictions';
import type { LiveScoreOverlay } from '../../utils/liveMatchReducer';
import {
  deriveOverProgress,
  formatPredictionBucket,
  getBucketMeta,
} from '../../utils/predictionHelpers';
import { Button } from '../common/Button';
import { Skeleton } from '../common/Skeleton';
import { OverProgress } from './OverProgress';
import { PredictionBucketSelector } from './PredictionBucketSelector';

export interface PredictionCardProps {
  readonly variant: 'compact' | 'expanded';
  readonly predictionState: PredictionStateResponse | null;
  readonly loading: boolean;
  readonly syncing: boolean;
  readonly stateError: string | null;
  readonly connectionStatus: ConnectionStatus;
  readonly scorecard: ScorecardResponse | null;
  readonly liveOverlay: LiveScoreOverlay | null;
  readonly feedDeliveries: readonly PublicBall[];
  readonly selectedBucket: PredictionBucket | null;
  readonly submitting: boolean;
  readonly submitError: string | null;
  readonly ambiguousSubmitError: boolean;
  readonly transitionNotice: string | null;
  readonly onSelectBucket: (bucket: PredictionBucket) => void;
  readonly onLockIn: () => void;
  readonly onRetryLoad: () => void;
  readonly onDismissTransitionNotice: () => void;
  readonly onOpenPredictionsTab?: () => void;
}

export function PredictionCard({
  variant,
  predictionState,
  loading,
  syncing,
  stateError,
  connectionStatus,
  scorecard,
  liveOverlay,
  feedDeliveries,
  selectedBucket,
  submitting,
  submitError,
  ambiguousSubmitError,
  transitionNotice,
  onSelectBucket,
  onLockIn,
  onRetryLoad,
  onDismissTransitionNotice,
  onOpenPredictionsTab,
}: PredictionCardProps) {
  const { isAuthenticated, status: authStatus } = useAuth();
  const errorId = useId();
  const isCompact = variant === 'compact';

  const isDisconnected = connectionStatus !== 'live';
  const checkingWindow = syncing || stateError !== null;
  const controlsDisabled = isDisconnected || checkingWindow || ambiguousSubmitError;

  const overProgress = deriveOverProgress({
    window: predictionState?.window ?? null,
    feedDeliveries,
    scorecard,
    liveOverlay,
  });

  // Loading skeleton matching card geometry
  if (loading && !predictionState) {
    return (
      <section
        aria-label="Predict the Over"
        className={`surface-card ${isCompact ? 'p-4' : 'p-5 sm:p-6'}`}
      >
        <div className="flex items-center justify-between gap-2">
          <Skeleton className="h-4 w-32" />
          <Skeleton className="h-5 w-14 rounded-full" />
        </div>
        <Skeleton className="mt-3 h-6 w-48" />
        <Skeleton className="mt-1.5 h-3.5 w-36" />
        <div className="mt-4 grid grid-cols-3 gap-2">
          <Skeleton className={isCompact ? 'h-[78px]' : 'h-[108px]'} />
          <Skeleton className={isCompact ? 'h-[78px]' : 'h-[108px]'} />
          <Skeleton className={isCompact ? 'h-[78px]' : 'h-[108px]'} />
        </div>
        <Skeleton className="mt-4 h-11 w-full" />
      </section>
    );
  }

  // Error state when no cached predictionState exists
  if (stateError && !predictionState) {
    return (
      <section
        aria-label="Predict the Over"
        className={`surface-card ${isCompact ? 'p-4' : 'p-5 sm:p-6'}`}
      >
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 text-[11.5px] font-bold tracking-[0.07em] text-[var(--text-secondary)] uppercase">
            <Crosshair size={14} aria-hidden="true" className="text-[var(--primary)]" />
            <span>Predict the Over</span>
          </div>
        </div>
        <p className="mt-3 text-[13.5px] text-[var(--text-secondary)]">{stateError}</p>
        <Button
          variant="secondary"
          size="sm"
          onClick={onRetryLoad}
          className="mt-3 w-full"
        >
          <RefreshCw size={14} aria-hidden="true" />
          <span>Retry</span>
        </Button>
      </section>
    );
  }

  const win = predictionState?.window ?? null;
  const unavailableReason = win && win.status === 'unavailable' ? win.reason : null;
  const myPrediction = predictionState?.myPrediction ?? null;
  const isOpenWindow = win !== null && win.status === 'open';
  const hasLockedPick = isAuthenticated && myPrediction !== null;
  const isAuthRestoring = authStatus === 'restoring';

  const padClass = isCompact ? 'p-4' : 'p-5 sm:p-6';

  return (
    <section
      aria-labelledby={`predict-over-heading-${variant}`}
      className={`surface-card prediction-card relative overflow-hidden ${padClass}`}
    >
      {/* Subtle cricket pitch/crease geometry watermark */}
      <svg
        viewBox="0 0 240 90"
        fill="none"
        aria-hidden="true"
        className="pointer-events-none absolute top-0 right-0 h-[98px] w-[235px] text-[var(--primary)] opacity-[0.12]"
      >
        <path d="M 90 0 C 130 42, 180 68, 240 74" stroke="currentColor" strokeWidth="1.5" />
        <line x1="130" y1="22" x2="225" y2="22" stroke="currentColor" strokeWidth="1.2" />
        <line x1="158" y1="12" x2="158" y2="34" stroke="currentColor" strokeWidth="1.2" />
        <line x1="196" y1="12" x2="196" y2="34" stroke="currentColor" strokeWidth="1.2" />
      </svg>

      {/* Top row: eyebrow + status badge */}
      <div className="relative flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 text-[11.5px] font-bold tracking-[0.07em] text-[var(--text-secondary)] uppercase">
          <Crosshair size={14} aria-hidden="true" className="text-[var(--primary)]" />
          <span>{isCompact ? 'Predict the Over' : 'Next Over'}</span>
        </div>

        {hasLockedPick ? (
          <span className="inline-flex items-center gap-1 rounded-full border border-[var(--success-border)] bg-[var(--success-soft)] px-2.5 py-0.5 text-[11px] font-semibold tracking-[0.03em] text-[var(--success)] uppercase">
            <Lock size={10.5} aria-hidden="true" />
            Locked
          </span>
        ) : isOpenWindow && !checkingWindow && !isDisconnected ? (
          <span className="inline-flex items-center gap-1.5 rounded-full border border-[var(--border-strong)] bg-[var(--surface-muted)] px-2.5 py-0.5 text-[11px] font-semibold tracking-[0.03em] text-[var(--text-primary)] uppercase">
            <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-[var(--success)]" />
            Open
          </span>
        ) : (
          <span className="inline-flex items-center rounded-full border border-[var(--border)] bg-[var(--surface-muted)] px-2.5 py-0.5 text-[11px] font-semibold tracking-[0.03em] text-[var(--text-muted)] uppercase">
            {isDisconnected || syncing ? 'Syncing' : 'Paused'}
          </span>
        )}
      </div>

      {/* Sync / Transition / Error notices */}
      {isDisconnected && (
        <div
          role="status"
          className="mt-2.5 flex items-center justify-between gap-2 rounded-[9px] border border-[var(--warning-border)] bg-[var(--warning-soft)] px-3 py-1.5 text-[12px] font-medium text-[var(--warning)]"
        >
          <span>
            {connectionStatus === 'offline'
              ? 'Offline · Sync pending'
              : 'Reconnecting · Syncing prediction window'}
          </span>
        </div>
      )}

      {stateError && (
        <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 text-sm text-[var(--danger)]">
          <span role="status">{stateError}</span>
          <button type="button" onClick={onRetryLoad} className="font-semibold underline">Retry</button>
        </div>
      )}

      {transitionNotice && (
        <div
          role="status"
          className="mt-2.5 flex items-start justify-between gap-2 rounded-[9px] border border-[var(--border-strong)] bg-[var(--primary-soft)] px-3 py-2 text-[12.5px] font-medium text-[var(--text-primary)]"
        >
          <span>{transitionNotice}</span>
          <button
            type="button"
            onClick={onDismissTransitionNotice}
            aria-label="Dismiss notice"
            className="shrink-0 text-[11.5px] font-semibold text-[var(--primary)] hover:underline"
          >
            Got it
          </button>
        </div>
      )}

      {/* Unavailable Window State */}
      {!isOpenWindow && !hasLockedPick && (
        <div className="relative mt-3 space-y-3">
          <h2
            id={`predict-over-heading-${variant}`}
            className={`font-display font-bold tracking-[-0.015em] text-[var(--text-primary)] ${
              isCompact ? 'text-[19px]' : 'text-[24px]'
            }`}
          >
            {unavailableReason === 'FINAL_OVER_IN_PROGRESS'
              ? 'Final over in progress'
              : 'Predictions paused'}
          </h2>
          <p className="text-[13px] text-[var(--text-secondary)]">
            {unavailableReason === 'FINAL_OVER_IN_PROGRESS'
              ? scorecard?.currentInnings?.inningsNumber === 1
                ? 'The next prediction window opens when the second innings begins.'
                : 'A fresh prediction window opens when the next match cycle starts.'
              : 'Waiting for an active match over to open.'}
          </p>
          {unavailableReason !== 'FINAL_OVER_IN_PROGRESS' && (
            <Button variant="secondary" size="sm" onClick={onRetryLoad} className="w-full">
              <RefreshCw size={14} aria-hidden="true" />
              <span>Check availability</span>
            </Button>
          )}
        </div>
      )}

      {/* Confirmed Immutable Upcoming Prediction State */}
      {hasLockedPick && myPrediction && (
        <div className="kb-pred-confirm relative mt-3 space-y-3">
          <div className="flex items-start justify-between gap-3 rounded-[12px] border border-[var(--success-border)] bg-[var(--success-soft)] px-3.5 py-3">
            <div className="min-w-0">
              <div className="flex items-center gap-1.5 text-[12.5px] font-semibold text-[var(--success)]">
                <CheckCircle2 size={15} aria-hidden="true" />
                <span>Prediction locked</span>
              </div>
              <p
                id={`predict-over-heading-${variant}`}
                className={`font-display mt-1 font-bold leading-tight text-[var(--text-primary)] ${
                  isCompact ? 'text-[21px]' : 'text-[26px]'
                }`}
              >
                Over {myPrediction.displayOver} · {formatPredictionBucket(myPrediction.bucket)} runs
              </p>
              <p className="mt-0.5 text-[12.5px] text-[var(--text-secondary)]">
                {isOpenWindow ? `${win.battingTeam} batting · ` : ''}
                Waiting for Over {myPrediction.displayOver} to begin
              </p>
            </div>
            <span className="shrink-0 rounded-[8px] bg-[#050d20] px-2.5 py-1 text-[13px] font-bold text-[var(--accent)] tabular-nums">
              {formatPredictionBucket(myPrediction.bucket)}
            </span>
          </div>

          {isOpenWindow && <OverProgress progress={overProgress} compact={isCompact} />}

          {isCompact && onOpenPredictionsTab && (
            <div className="flex items-center justify-between pt-0.5">
              <span className="text-[12px] text-[var(--text-muted)]">
                Exact +10 · Adjacent +3
              </span>
              <button
                type="button"
                onClick={onOpenPredictionsTab}
                className="inline-flex items-center gap-1 text-[12.5px] font-semibold text-[var(--primary)] hover:underline"
              >
                <span>Predictions hub</span>
                <ArrowRight size={13} aria-hidden="true" />
              </button>
            </div>
          )}
        </div>
      )}

      {/* Open Prediction Selection State */}
      {isOpenWindow && !hasLockedPick && (
        <div className="relative mt-2.5 space-y-3">
          <div>
            <h2
              id={`predict-over-heading-${variant}`}
              className={`font-display font-bold leading-tight tracking-[-0.015em] text-[var(--text-primary)] ${
                isCompact ? 'text-[20px]' : 'text-[24px] sm:text-[26px]'
              }`}
            >
              How many runs in Over {win.displayOver}?
            </h2>
            <p className="mt-0.5 text-[13px] text-[var(--text-secondary)]">
              {win.battingTeam} batting · {win.innings === 1 ? '1st' : '2nd'} innings
            </p>
          </div>

          <PredictionBucketSelector
            selectedBucket={selectedBucket}
            onSelect={onSelectBucket}
            disabled={!isAuthenticated || isAuthRestoring || controlsDisabled}
            preview={!isAuthenticated && !isAuthRestoring}
            submitting={submitting}
            compact={isCompact}
            legendText={`Predict runs for Over ${win.displayOver}`}
            describedById={submitError ? errorId : undefined}
          />

          <OverProgress progress={overProgress} compact={isCompact} />

          {/* Scoring hint */}
          <div className="flex items-center justify-between text-[12px] text-[var(--text-muted)]">
            <span>Exact +10 pts</span>
            <span>Adjacent +3 pts</span>
          </div>

          {/* Inline submission / conflict / network error */}
          {submitError && (
            <div
              id={errorId}
              role="alert"
              className="flex items-start gap-2 rounded-[9px] border border-[var(--danger-border)] bg-[var(--danger-soft)] px-3 py-2 text-[12.5px] font-medium text-[var(--danger)]"
            >
              <AlertCircle size={15} aria-hidden="true" className="mt-0.5 shrink-0" />
              <div className="min-w-0 flex-1">
                <span>{submitError}</span>
                {ambiguousSubmitError && (
                  <button
                    type="button"
                    onClick={onRetryLoad}
                    className="ml-2 font-semibold underline underline-offset-2"
                  >
                    Check status
                  </button>
                )}
              </div>
            </div>
          )}

          {/* Primary Action */}
          {isAuthRestoring ? (
            <Skeleton className="h-11 w-full" />
          ) : !isAuthenticated ? (
            <Link
              to="/login?next=%2F%3Ftab%3Dpredictions"
              className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-[var(--radius-control)] bg-[var(--primary)] px-4 py-2.5 text-[14px] font-semibold text-[var(--primary-contrast)] transition-colors duration-150 hover:bg-[var(--primary-hover)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
            >
              <Lock size={15} aria-hidden="true" />
              <span>Sign in to predict</span>
            </Link>
          ) : (
            <Button
              variant="primary"
              size="md"
              loading={submitting}
              disabled={!selectedBucket || submitting || controlsDisabled}
              onClick={onLockIn}
              className="min-h-[44px] w-full"
            >
              {!submitting && <Lock size={15} aria-hidden="true" />}
              <span>
                {isDisconnected
                  ? 'Reconnecting…'
                  : checkingWindow
                    ? 'Checking prediction window…'
                    : submitting
                    ? 'Locking prediction…'
                    : selectedBucket
                      ? `Lock in ${getBucketMeta(selectedBucket).displayLabel} runs`
                      : 'Choose a run range'}
              </span>
            </Button>
          )}

          {isCompact && onOpenPredictionsTab && (
            <div className="flex justify-end pt-0.5">
              <button
                type="button"
                onClick={onOpenPredictionsTab}
                className="inline-flex items-center gap-1 text-[12.5px] font-semibold text-[var(--primary)] hover:underline"
              >
                <span>Open Predictions tab</span>
                <ArrowRight size={13} aria-hidden="true" />
              </button>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
