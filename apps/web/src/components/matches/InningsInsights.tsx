import { useMemo } from 'react';
import type { PublicBall, ScorecardInningsView } from '../../types/liveMatch';
import type { LiveScoreOverlay } from '../../utils/liveMatchReducer';
import { buildCompletedOverSummaryMap } from '../../utils/deliveryFormat';
import { formatPartnershipText, formatRate } from '../../utils/scoreFormat';

export interface InningsInsightsProps {
  readonly innings: ScorecardInningsView | null;
  readonly liveOverlay: LiveScoreOverlay | null;
  readonly feedDeliveries: readonly PublicBall[];
}

export function InningsInsights({
  innings,
  liveOverlay,
  feedDeliveries,
}: InningsInsightsProps) {
  const completedOvers = useMemo(() => {
    if (!innings) return [];
    const sameInnings = feedDeliveries.filter((d) => d.innings === innings.inningsNumber);
    const isFirstIncluded =
      sameInnings.length > 0 && sameInnings[0]!.over === 0 && sameInnings[0]!.ball === 1;
    const summaryMap = buildCompletedOverSummaryMap(sameInnings, isFirstIncluded);
    return Array.from(summaryMap.values())
      .sort((a, b) => a.overNumber - b.overNumber)
      .slice(-8);
  }, [feedDeliveries, innings]);

  if (!innings) {
    return null;
  }

  // Use authoritative innings.runs alongside innings.battingScorecard so liveOverlay
  // never mixes updated team runs with stale batting boundary counts.
  const totalFours = innings.battingScorecard.reduce((acc, b) => acc + b.fours, 0);
  const totalSixes = innings.battingScorecard.reduce((acc, b) => acc + b.sixes, 0);
  const fourRuns = totalFours * 4;
  const sixRuns = totalSixes * 6;
  const otherRuns = Math.max(0, innings.runs - fourRuns - sixRuns);
  const hasRuns = innings.runs > 0;

  const foursPct = hasRuns ? Math.round((fourRuns / innings.runs) * 100) : 0;
  const sixesPct = hasRuns ? Math.round((sixRuns / innings.runs) * 100) : 0;
  const otherPct = hasRuns ? Math.max(0, 100 - foursPct - sixesPct) : 0;

  const maxOverRuns = completedOvers.length > 0 ? Math.max(...completedOvers.map((o) => o.totalRuns)) : 0;
  const scaleMax = Math.max(6, maxOverRuns);

  // Live situation metrics
  const activeRuns = liveOverlay?.runs ?? innings.runs;
  const activeWickets = liveOverlay?.wickets ?? innings.wickets;
  const activeLegalBalls = liveOverlay?.legalBalls ?? innings.legalBalls;
  const ballsRemaining = Math.max(0, 120 - activeLegalBalls);
  const wicketsRemaining = Math.max(0, 10 - activeWickets);
  const runsNeeded =
    innings.target !== null ? Math.max(0, innings.target - activeRuns) : null;
  const currentRr =
    activeLegalBalls > 0 ? Math.round(((activeRuns * 6) / activeLegalBalls) * 100) / 100 : null;
  const requiredRr =
    runsNeeded !== null && ballsRemaining > 0 && runsNeeded > 0
      ? Math.round(((runsNeeded * 6) / ballsRemaining) * 100) / 100
      : null;

  return (
    <div className="space-y-4">
      {/* Innings Insights */}
      <section aria-labelledby="innings-insights-heading" className="surface-card p-4 sm:p-5">
        <div className="flex items-center justify-between gap-2">
          <h2 id="innings-insights-heading" className="text-[16px] font-semibold text-[var(--text-primary)]">
            Innings insights
          </h2>
          <span className="text-[12px] font-medium text-[var(--text-muted)] tabular-nums">
            {totalFours + totalSixes} {totalFours + totalSixes === 1 ? 'boundary' : 'boundaries'}
          </span>
        </div>

        {/* Scoring breakdown */}
        <div className="mt-3">
          <p className="text-[13px] font-medium text-[var(--text-secondary)]">Scoring breakdown</p>
          {!hasRuns ? (
            <p className="mt-2 rounded-[8px] border border-[var(--border)] bg-[var(--surface-muted)] px-3 py-2 text-[13px] text-[var(--text-muted)]">
              No runs scored yet in this innings.
            </p>
          ) : (
            <>
              <div
                role="img"
                aria-label={`Scoring breakdown: ${fourRuns} runs from fours, ${sixRuns} runs from sixes, ${otherRuns} other runs`}
                className="mt-2 flex h-2.5 w-full overflow-hidden rounded-full bg-[var(--surface-muted)]"
              >
                {fourRuns > 0 && (
                  <div
                    style={{ width: `${foursPct}%` }}
                    className="bg-[#155EEF]"
                    title={`Fours: ${fourRuns} runs`}
                  />
                )}
                {sixRuns > 0 && (
                  <div
                    style={{ width: `${sixesPct}%` }}
                    className="bg-violet-500"
                    title={`Sixes: ${sixRuns} runs`}
                  />
                )}
                {otherRuns > 0 && (
                  <div
                    style={{ width: `${otherPct}%` }}
                    className="bg-slate-400/70 dark:bg-slate-500/80"
                    title={`Running & extras: ${otherRuns} runs`}
                  />
                )}
              </div>

              <dl className="mt-2.5 space-y-1 text-[12.5px] tabular-nums">
                <div className="flex items-center justify-between">
                  <dt className="inline-flex items-center gap-1.5 text-[var(--text-secondary)]">
                    <span aria-hidden="true" className="h-2 w-2 rounded-full bg-[#155EEF]" />
                    Fours ({totalFours})
                  </dt>
                  <dd className="font-semibold text-[var(--text-primary)]">{fourRuns} runs</dd>
                </div>
                <div className="flex items-center justify-between">
                  <dt className="inline-flex items-center gap-1.5 text-[var(--text-secondary)]">
                    <span aria-hidden="true" className="h-2 w-2 rounded-full bg-violet-500" />
                    Sixes ({totalSixes})
                  </dt>
                  <dd className="font-semibold text-[var(--text-primary)]">{sixRuns} runs</dd>
                </div>
                <div className="flex items-center justify-between">
                  <dt className="inline-flex items-center gap-1.5 text-[var(--text-secondary)]">
                    <span aria-hidden="true" className="h-2 w-2 rounded-full bg-slate-400" />
                    Other (running &amp; extras)
                  </dt>
                  <dd className="font-semibold text-[var(--text-primary)]">{otherRuns} runs</dd>
                </div>
              </dl>
            </>
          )}
        </div>

        {/* Recent completed overs */}
        <div className="mt-4 border-t border-[var(--border)] pt-3">
          <div className="flex items-center justify-between">
            <p className="text-[13px] font-medium text-[var(--text-secondary)]">
              Recent completed overs
            </p>
            {completedOvers.length > 0 && (
              <span className="text-[11px] text-[var(--text-muted)]">Runs / over</span>
            )}
          </div>

          {completedOvers.length === 0 ? (
            <p className="mt-2 text-[12.5px] text-[var(--text-muted)]">
              Completed over bars appear after Over 1 finishes.
            </p>
          ) : (
            <div className="mt-2.5 flex h-20 items-end gap-1.5" role="list" aria-label="Runs in recent completed overs">
              {completedOvers.map((over) => {
                const heightPct = Math.max(12, Math.round((over.totalRuns / scaleMax) * 100));
                const isHighest = over.totalRuns === maxOverRuns && maxOverRuns > 0;
                return (
                  <div
                    key={over.overNumber}
                    role="listitem"
                    className="flex flex-1 flex-col items-center gap-1"
                    title={`Over ${over.displayOverNumber}: ${over.totalRuns} runs, ${over.wickets} wicket(s)`}
                  >
                    <span className="text-[11px] font-semibold text-[var(--text-secondary)] tabular-nums">
                      {over.totalRuns}
                    </span>
                    <div className="flex h-12 w-full items-end justify-center">
                      <div
                        style={{ height: `${heightPct}%` }}
                        className={`w-full max-w-[22px] rounded-t-[4px] ${
                          over.wickets > 0
                            ? 'bg-[var(--danger)]/85'
                            : isHighest
                              ? 'bg-[#c5f64a] dark:bg-[#c5f64a]'
                              : 'bg-[var(--primary)]/80'
                        }`}
                      />
                    </div>
                    <span className="text-[11px] text-[var(--text-muted)] tabular-nums">
                      {over.displayOverNumber}
                    </span>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </section>

      {/* Match Situation */}
      <section aria-labelledby="match-situation-heading" className="surface-card p-4 sm:p-5">
        <h2 id="match-situation-heading" className="text-[16px] font-semibold text-[var(--text-primary)]">
          Match situation
        </h2>

        {innings.target !== null && runsNeeded !== null ? (
          <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-2.5 text-[13px] tabular-nums">
            <div>
              <dt className="text-[var(--text-muted)]">Target</dt>
              <dd className="font-semibold text-[var(--text-primary)]">{innings.target}</dd>
            </div>
            <div>
              <dt className="text-[var(--text-muted)]">Runs needed</dt>
              <dd className="font-semibold text-[var(--text-primary)]">{runsNeeded}</dd>
            </div>
            <div>
              <dt className="text-[var(--text-muted)]">Balls remaining</dt>
              <dd className="font-semibold text-[var(--text-primary)]">{ballsRemaining}</dd>
            </div>
            <div>
              <dt className="text-[var(--text-muted)]">Wickets remaining</dt>
              <dd className="font-semibold text-[var(--text-primary)]">{wicketsRemaining}</dd>
            </div>
            <div>
              <dt className="text-[var(--text-muted)]">Current RR</dt>
              <dd className="font-semibold text-[var(--text-primary)]">{formatRate(currentRr)}</dd>
            </div>
            <div>
              <dt className="text-[var(--text-muted)]">Required RR</dt>
              <dd className="font-semibold text-[var(--text-primary)]">{formatRate(requiredRr)}</dd>
            </div>
          </dl>
        ) : (
          <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-2.5 text-[13px] tabular-nums">
            <div className="col-span-2">
              <dt className="text-[var(--text-muted)]">Current partnership</dt>
              <dd className="font-semibold text-[var(--text-primary)]">
                {formatPartnershipText(
                  innings.currentPartnership.runs,
                  innings.currentPartnership.balls,
                )}
              </dd>
            </div>
            <div>
              <dt className="text-[var(--text-muted)]">Balls remaining</dt>
              <dd className="font-semibold text-[var(--text-primary)]">{ballsRemaining}</dd>
            </div>
            <div>
              <dt className="text-[var(--text-muted)]">Wickets remaining</dt>
              <dd className="font-semibold text-[var(--text-primary)]">{wicketsRemaining}</dd>
            </div>
            <div>
              <dt className="text-[var(--text-muted)]">Extras</dt>
              <dd className="font-semibold text-[var(--text-primary)]">{innings.extras.total}</dd>
            </div>
            <div>
              <dt className="text-[var(--text-muted)]">Current RR</dt>
              <dd className="font-semibold text-[var(--text-primary)]">{formatRate(currentRr)}</dd>
            </div>
          </dl>
        )}
      </section>
    </div>
  );
}
