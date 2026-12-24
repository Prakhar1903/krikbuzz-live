import { ArrowLeft, ArrowUpRight, RefreshCw, WifiOff, X } from 'lucide-react';
import type { UseInningsSummariesResult } from '../../hooks/useInningsSummaries';
import type { ConnectionStatus, ScorecardResponse } from '../../types/liveMatch';
import { Skeleton } from '../common/Skeleton';
import { InningsHighlightCard } from './InningsHighlightCard';
import { InningsMomentumChart } from './InningsMomentumChart';
import { InningsPhaseBreakdown } from './InningsPhaseBreakdown';
import { InningsRecapHero } from './InningsRecapHero';

export interface InningsRecapPanelProps {
  readonly recap: UseInningsSummariesResult;
  readonly scorecard: ScorecardResponse | null;
  readonly connectionStatus: ConnectionStatus;
  readonly onBackToLive: () => void;
  readonly onViewScorecard: () => void;
  readonly onAskQuestion: (question: string, innings: 1 | 2, cycleNumber: number) => void;
}

const EXPLORE_QUESTIONS = [
  'Who was the top scorer?',
  'Which over produced the most runs?',
  'Who had the best bowling figures?',
  'What was the highest partnership?',
] as const;

export function InningsRecapPanel({
  recap,
  scorecard,
  connectionStatus,
  onBackToLive,
  onViewScorecard,
  onAskQuestion,
}: InningsRecapPanelProps) {

  const {
    currentCycleNumber,
    latestCompletedCycleNumber,
    selectedCycleNumber,
    summariesForSelectedCycle,
    selectedSummary,
    previousCycleSummaries,
    loading,
    error,
    notice,
    selectCycle,
    selectInnings,
    dismissNotice,
    retry,
  } = recap;

  const hasPreviousMatch =
    latestCompletedCycleNumber !== null &&
    currentCycleNumber !== null &&
    latestCompletedCycleNumber !== currentCycleNumber &&
    previousCycleSummaries.length > 0;

  const isPreviousCycle =
    selectedCycleNumber !== null &&
    currentCycleNumber !== null &&
    selectedCycleNumber !== currentCycleNumber;

  const announcement =
    selectedSummary && (selectedSummary.status === 'ready' || selectedSummary.status === 'fallback')
      ? `${selectedSummary.battingTeam} innings ${selectedSummary.innings} recap ready: ${selectedSummary.headline ?? ''}`
      : '';

  const isOffline = connectionStatus === 'offline' || connectionStatus === 'unavailable';
  const currentInningsScore = scorecard?.currentInnings ?? null;

  return (
    <div className="min-w-0 space-y-5">
      <div className="sr-only" aria-live="polite" aria-atomic="true">
        {announcement}
      </div>

      {/* Top Controls: Match Cycle Selector + Innings Selector */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          {hasPreviousMatch && currentCycleNumber !== null && (
            <div
              role="group"
              aria-label="Match selection"
              className="inline-flex rounded-[10px] border border-[var(--border)] bg-[var(--surface)] p-1"
            >
              <button
                type="button"
                aria-pressed={!isPreviousCycle}
                onClick={() => selectCycle(currentCycleNumber)}
                className={`rounded-[7px] px-3 py-1.5 text-[12.5px] font-semibold transition-colors ${
                  !isPreviousCycle
                    ? 'bg-[var(--primary)] text-[var(--primary-contrast)]'
                    : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                }`}
              >
                Current match
              </button>
              <button
                type="button"
                aria-pressed={isPreviousCycle}
                onClick={() => selectCycle(latestCompletedCycleNumber!)}
                className={`rounded-[7px] px-3 py-1.5 text-[12.5px] font-semibold transition-colors ${
                  isPreviousCycle
                    ? 'bg-[var(--primary)] text-[var(--primary-contrast)]'
                    : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                }`}
              >
                Previous match
              </button>
            </div>
          )}

          {summariesForSelectedCycle.length > 0 && (
            <div
              role="group"
              aria-label="Innings selection"
              className="inline-flex rounded-[10px] border border-[var(--border)] bg-[var(--surface)] p-1"
            >
              {summariesForSelectedCycle.map((inn) => {
                const isActive = selectedSummary?.innings === inn.innings;
                return (
                  <button
                    key={inn.innings}
                    type="button"
                    aria-pressed={isActive}
                    onClick={() => selectInnings(inn.innings)}
                    className={`rounded-[7px] px-3 py-1.5 text-[12.5px] font-semibold tabular-nums transition-colors ${
                      isActive
                        ? 'bg-[var(--surface-muted)] text-[var(--text-primary)] ring-1 ring-[var(--border-strong)]'
                        : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                    }`}
                  >
                    {inn.battingTeam}
                    {inn.statistics ? ` · ${inn.statistics.runs}/${inn.statistics.wickets}` : ''}
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {isPreviousCycle && currentCycleNumber !== null && (
          <button
            type="button"
            onClick={() => selectCycle(currentCycleNumber)}
            className="inline-flex items-center gap-1.5 text-[12.5px] font-semibold text-[var(--primary)] hover:underline"
          >
            <span>Return to current match</span>
          </button>
        )}
      </div>

      {/* Quiet availability / offline notices */}
      {notice && (
        <div
          role="status"
          className="flex items-center justify-between gap-3 rounded-[10px] border border-[var(--primary)]/30 bg-[var(--primary-soft)] px-3.5 py-2 text-[13px] font-medium text-[var(--text-primary)]"
        >
          <span>{notice}</span>
          <button
            type="button"
            onClick={dismissNotice}
            aria-label="Dismiss notice"
            className="rounded p-1 text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
          >
            <X size={14} aria-hidden="true" />
          </button>
        </div>
      )}

      {(isOffline || (error && selectedSummary)) && (
        <div
          role="status"
          className="flex items-center justify-between gap-3 rounded-[10px] border border-amber-500/30 bg-amber-500/10 px-3.5 py-2 text-[12.5px] font-medium text-[var(--text-primary)]"
        >
          <span className="inline-flex items-center gap-2">
            <WifiOff size={14} aria-hidden="true" />
            <span>{isOffline
              ? 'Live updates paused. Showing cached recap data where available.'
              : 'Could not refresh this recap. Showing the last saved version.'}</span>
          </span>
          <button
            type="button"
            onClick={retry}
            className="inline-flex items-center gap-1 font-semibold text-[var(--primary)] hover:underline"
          >
            <RefreshCw size={12} aria-hidden="true" />
            <span>Retry</span>
          </button>
        </div>
      )}

      {/* Error banner (preserves cached recap below if present) */}
      {error && !selectedSummary && (
        <div role="alert" className="surface-card p-6 text-center">
          <p className="text-[14.5px] font-semibold text-[var(--text-primary)]">{error}</p>
          <button
            type="button"
            onClick={retry}
            className="mt-3 inline-flex items-center gap-1.5 rounded-[8px] bg-[var(--primary)] px-4 py-2 text-[13px] font-semibold text-[var(--primary-contrast)]"
          >
            <RefreshCw size={14} aria-hidden="true" />
            <span>Try again</span>
          </button>
        </div>
      )}

      {/* Loading skeleton */}
      {loading && !selectedSummary && !error && (
        <div className="space-y-4">
          <Skeleton className="h-52 w-full" />
          <div className="grid gap-4 md:grid-cols-3">
            <Skeleton className="h-44 w-full" />
            <Skeleton className="h-44 w-full" />
            <Skeleton className="h-44 w-full" />
          </div>
        </div>
      )}

      {/* Empty state: no completed innings in selected cycle */}
      {!loading && !error && !selectedSummary && (
        <section className="surface-card p-6 sm:p-8 text-center">
          <h2 className="font-display text-[22px] font-bold text-[var(--text-primary)]">
            The innings is still unfolding
          </h2>
          <p className="mx-auto mt-2 max-w-md text-[14px] leading-relaxed text-[var(--text-secondary)]">
            Your recap will appear here when the innings ends, with three key moments and a breakdown of the score.
          </p>
          {currentInningsScore && (
            <p className="mt-3 text-[13px] font-semibold text-[var(--text-primary)] tabular-nums">
              {currentInningsScore.battingTeam}: {currentInningsScore.runs}/{currentInningsScore.wickets} ({currentInningsScore.overs} overs)
            </p>
          )}
          <div className="mt-5 flex flex-wrap justify-center gap-3">
            <button
              type="button"
              onClick={onBackToLive}
              className="inline-flex items-center gap-1.5 rounded-[8px] bg-[var(--primary)] px-4 py-2 text-[13px] font-semibold text-[var(--primary-contrast)]"
            >
              <ArrowLeft size={14} aria-hidden="true" />
              <span>Back to live</span>
            </button>
            {hasPreviousMatch && latestCompletedCycleNumber !== null && (
              <button
                type="button"
                onClick={() => selectCycle(latestCompletedCycleNumber)}
                className="inline-flex items-center gap-1.5 rounded-[8px] border border-[var(--border-strong)] bg-[var(--surface-muted)] px-4 py-2 text-[13px] font-semibold text-[var(--text-primary)]"
              >
                <span>View previous match recap</span>
              </button>
            )}
          </div>
        </section>
      )}

      {/* Pending / Processing state */}
      {selectedSummary &&
        (selectedSummary.status === 'pending' || selectedSummary.status === 'processing') && (
          <section className="surface-card p-6">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <p className="text-[11px] font-bold tracking-[0.08em] text-[var(--primary)] uppercase">
                  Innings {selectedSummary.innings} Completed
                </p>
                <h2 className="mt-1 font-display text-[22px] font-bold text-[var(--text-primary)]">
                  Preparing your innings recap
                </h2>
                <p className="mt-1 text-[13.5px] text-[var(--text-secondary)]">
                  {selectedSummary.battingTeam} vs {selectedSummary.bowlingTeam} — compiling verified highlights and over-by-over breakdown.
                </p>
              </div>
              <button
                type="button"
                onClick={retry}
                className="inline-flex items-center gap-1.5 rounded-[8px] border border-[var(--border-strong)] bg-[var(--surface-muted)] px-3 py-1.5 text-[12.5px] font-semibold text-[var(--text-primary)]"
              >
                <RefreshCw size={13} aria-hidden="true" />
                <span>Check now</span>
              </button>
            </div>
            <div className="mt-5 grid gap-4 md:grid-cols-3">
              <Skeleton className="h-36 w-full" />
              <Skeleton className="h-36 w-full" />
              <Skeleton className="h-36 w-full" />
            </div>
          </section>
        )}

      {/* Completed Recap */}
      {selectedSummary &&
        (selectedSummary.status === 'ready' || selectedSummary.status === 'fallback') &&
        selectedCycleNumber !== null && (
          <>
            <InningsRecapHero
              summary={selectedSummary}
              cycleNumber={selectedCycleNumber}
              isPreviousCycle={isPreviousCycle}
            />

            {/* Three Key Moments */}
            <section aria-labelledby="recap-moments-heading">
              <h2
                id="recap-moments-heading"
                className="mb-3 font-display text-[15px] font-bold tracking-[0.08em] text-[var(--text-secondary)] uppercase"
              >
                Three Key Moments
              </h2>
              <div className="grid gap-4 md:grid-cols-3">
                {selectedSummary.highlights.map((highlight, idx) => {
                  const overMom =
                    highlight.overNumber !== undefined
                      ? selectedSummary.momentum.find((o) => o.overNumber === highlight.overNumber) ?? null
                      : null;
                  return (
                    <InningsHighlightCard
                      key={highlight.id}
                      highlight={highlight}
                      index={idx}
                      overMomentum={overMom}
                      onViewScorecard={isPreviousCycle ? undefined : onViewScorecard}
                      onInspectOver={
                        highlight.overNumber !== undefined
                          ? (ov) => {
                              const button = document.getElementById(`recap-over-${ov}`);
                              button?.focus();
                              button?.click();
                              button?.scrollIntoView({ block: 'center' });
                            }
                          : undefined
                      }
                    />
                  );
                })}
              </div>
            </section>

            {/* Momentum Chart + Phase Breakdown */}
            <div className="grid min-w-0 gap-4 lg:grid-cols-[minmax(0,1.65fr)_minmax(260px,1fr)] lg:items-start">
              <InningsMomentumChart
                battingTeam={selectedSummary.battingTeam}
                momentum={selectedSummary.momentum}
                key={selectedSummary.endSeq}
              />
              {selectedSummary.statistics && (
                <InningsPhaseBreakdown
                  phases={selectedSummary.statistics.phases}
                  totalRuns={selectedSummary.statistics.runs}
                />
              )}
            </div>

            {/* Explore the current match (only for active cycle so Ask the Match never answers from wrong cycle) */}
            {!isPreviousCycle && (
              <section
                aria-labelledby="explore-innings-heading"
                className="surface-card p-4 sm:p-5"
              >
                <h3
                  id="explore-innings-heading"
                  className="font-display text-[15px] font-bold tracking-[0.06em] text-[var(--text-primary)] uppercase"
                >
                  Explore the current match
                </h3>
                <p className="mt-0.5 text-[12.5px] text-[var(--text-muted)]">
                  Questions use the latest match data across innings.
                </p>
                <div className="mt-3 flex flex-wrap gap-2">
                  {EXPLORE_QUESTIONS.map((q) => (
                    <button
                      key={q}
                      type="button"
                      onClick={() =>
                        onAskQuestion(q, selectedSummary.innings, selectedCycleNumber)
                      }
                      className="inline-flex items-center gap-1.5 rounded-full border border-[var(--border-strong)] bg-[var(--surface-muted)] px-3 py-1.5 text-[12.5px] font-medium text-[var(--text-primary)] transition-colors hover:border-[var(--primary)] hover:text-[var(--primary)]"
                    >
                      <span>{q}</span>
                      <ArrowUpRight size={12} aria-hidden="true" />
                    </button>
                  ))}
                </div>
              </section>
            )}
          </>
        )}
    </div>
  );
}
