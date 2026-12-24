import { ArrowRight, CornerUpLeft, Target } from 'lucide-react';
import { memo, useMemo } from 'react';
import type { PublicBall, ScorecardResponse } from '../../types/liveMatch';
import type { PredictionStateResponse } from '../../types/predictions';
import type { LiveScoreOverlay } from '../../utils/liveMatchReducer';
import {
  buildRecentCompletedOvers,
  resolveDeliveryBattingTeam,
} from '../../utils/chatMoments';
import { formatFactualCommentary } from '../../utils/deliveryFormat';
import { getTeamAbbreviation } from '../../utils/format';
import { computeRunRate, formatCompactChase } from '../../utils/scoreFormat';
import { CurrentOverStrip } from '../matches/CurrentOverStrip';
import { TeamFlag } from '../matches/TeamDisplay';

export interface ChatMatchPulseProps {
  readonly scorecard: ScorecardResponse;
  readonly liveOverlay: LiveScoreOverlay | null;
  readonly feedDeliveries: readonly PublicBall[];
  readonly playerNamesById: ReadonlyMap<string, string>;
  readonly lastAnimatedSeq: number | null;
  readonly predictionState: PredictionStateResponse | null;
  readonly isAuthenticated: boolean;
  readonly onReactToLatestBall?: (ball: PublicBall, battingTeam: string) => void;
  readonly onOpenPredictions: () => void;
}

export const ChatMatchPulse = memo(function ChatMatchPulse({
  scorecard,
  liveOverlay,
  feedDeliveries,
  playerNamesById,
  lastAnimatedSeq,
  predictionState,
  isAuthenticated,
  onReactToLatestBall,
  onOpenPredictions,
}: ChatMatchPulseProps) {
  const currentInnings = scorecard.currentInnings;
  const activeRuns = liveOverlay?.runs ?? currentInnings?.runs ?? null;
  const activeWickets = liveOverlay?.wickets ?? currentInnings?.wickets ?? null;
  const activeLegalBalls = liveOverlay?.legalBalls ?? currentInnings?.legalBalls ?? null;
  const activeOvers = liveOverlay?.overs ?? currentInnings?.overs ?? null;
  const activeInningsNumber = liveOverlay?.innings ?? currentInnings?.inningsNumber ?? null;

  const latestBall = useMemo(
    () =>
      liveOverlay?.lastBall ??
      feedDeliveries.filter((b) => b.cycleId === scorecard.match.cycleId).at(-1) ??
      null,
    [feedDeliveries, liveOverlay?.lastBall, scorecard.match.cycleId],
  );

  // Resolve batting team authoritatively from the active delivery or innings.
  const activeBattingTeam = latestBall
    ? resolveDeliveryBattingTeam(latestBall, scorecard)
    : currentInnings?.battingTeam ?? scorecard.match.teamA;

  const activeRunRate =
    activeRuns !== null && activeLegalBalls !== null
      ? computeRunRate(activeRuns, activeLegalBalls)
      : currentInnings?.currentRunRate ?? null;

  const target = currentInnings?.target ?? null;
  const showChase =
    activeInningsNumber === 2 &&
    target !== null &&
    activeRuns !== null &&
    activeLegalBalls !== null;

  const runsRemaining = showChase ? Math.max(0, target - activeRuns) : 0;
  const ballsRemaining = showChase ? Math.max(0, 120 - activeLegalBalls) : 0;
  const requiredRunRate =
    showChase && runsRemaining > 0 && ballsRemaining > 0
      ? computeRunRate(runsRemaining, ballsRemaining)
      : null;

  const chaseText = showChase
    ? scorecard.match.status === 'completed' && scorecard.result
      ? scorecard.result.description
      : formatCompactChase({
          runsRequired: runsRemaining,
          ballsRemaining,
        })
    : null;

  const chaseProgressPct =
    showChase && target > 0
      ? Math.max(0, Math.min(100, Math.round((activeRuns / target) * 100)))
      : 0;

  const targetInnings = activeInningsNumber ?? currentInnings?.inningsNumber ?? null;
  const overBalls = useMemo(() => {
    if (liveOverlay?.currentOverDeliveries) return liveOverlay.currentOverDeliveries;
    if (targetInnings === null) return [];
    const matchingInnings = feedDeliveries.filter(
      (b) => b.cycleId === scorecard.match.cycleId && b.innings === targetInnings,
    );
    const latestOver = matchingInnings[matchingInnings.length - 1]?.over;
    return latestOver === undefined
      ? []
      : matchingInnings.filter((b) => b.over === latestOver);
  }, [feedDeliveries, liveOverlay?.currentOverDeliveries, scorecard.match.cycleId, targetInnings]);

  const displayOver = liveOverlay?.currentOverNumber ?? overBalls[0]?.over ?? null;

  const recentOvers = useMemo(
    () =>
      buildRecentCompletedOvers({
        deliveries: feedDeliveries,
        activeCycleId: scorecard.match.cycleId,
        inningsNumber: targetInnings,
        maxOvers: 5,
      }),
    [feedDeliveries, scorecard.match.cycleId, targetInnings],
  );
  const maxOverRuns = Math.max(1, ...recentOvers.map((o) => o.totalRuns));

  const activePrediction =
    predictionState?.myPrediction ?? predictionState?.activePrediction ?? null;

  return (
    <aside aria-label="Match pulse" className="hidden space-y-4 lg:block">
      <div className="surface-card overflow-hidden">
        <div className="p-4">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-[11.5px] font-bold tracking-[0.07em] text-[var(--text-secondary)] uppercase">
              Match pulse
            </h3>
            <span className="text-[11px] font-semibold text-[var(--text-muted)] uppercase">
              {scorecard.match.status}
            </span>
          </div>

          <div className="mt-3 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2.5">
              <div className="origin-left scale-75">
                <TeamFlag teamName={activeBattingTeam} />
              </div>
              <div>
                <span className="block text-[11.5px] font-bold tracking-[0.04em] text-[var(--text-secondary)] uppercase">
                  {getTeamAbbreviation(activeBattingTeam)}
                </span>
                <p className="font-display text-[30px] leading-none font-bold text-[var(--text-primary)] tabular-nums">
                  {activeRuns !== null && activeWickets !== null
                    ? `${activeRuns}/${activeWickets}`
                    : '—'}
                </p>
              </div>
            </div>

            <div className="text-right">
              <span className="block text-[12px] font-semibold text-[var(--text-secondary)] tabular-nums">
                {activeOvers !== null ? `${activeOvers} ov` : 'Scheduled'}
              </span>
              {activeRunRate !== null && (
                <span className="block text-[11.5px] text-[var(--text-muted)] tabular-nums">
                  CRR {activeRunRate.toFixed(2)}
                </span>
              )}
              {requiredRunRate !== null && (
                <span className="block text-[11.5px] font-semibold text-[var(--primary)] tabular-nums">
                  RRR {requiredRunRate.toFixed(2)}
                </span>
              )}
            </div>
          </div>

          {chaseText && (
            <div className="mt-3 rounded-[10px] bg-[var(--surface-muted)] px-2.5 py-2">
              <p className="text-[12px] font-medium text-[var(--text-primary)]">{chaseText}</p>
              {target !== null && (
                <div className="mt-1.5">
                  <div
                    role="progressbar"
                    aria-label={`Chase progress: ${activeRuns} of ${target} target runs`}
                    aria-valuenow={Math.min(activeRuns ?? 0, target)}
                    aria-valuemin={0}
                    aria-valuemax={target}
                    className="h-1.5 w-full overflow-hidden rounded-full bg-[var(--border)]"
                  >
                    <div
                      className="h-full rounded-full bg-[var(--primary)] transition-[width] duration-300"
                      style={{ width: `${chaseProgressPct}%` }}
                    />
                  </div>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Integrated current-over band */}
        {currentInnings && (
          <div className="bg-[var(--navy)] px-4 py-2.5">
            <CurrentOverStrip
              deliveries={overBalls}
              playerNamesById={playerNamesById}
              overNumber={displayOver}
              lastAnimatedSeq={lastAnimatedSeq}
            />
          </div>
        )}

        <div className="space-y-3.5 p-4">
          {recentOvers.length > 0 && (
            <div>
              <div className="flex items-center justify-between text-[11px] font-bold tracking-[0.06em] text-[var(--text-muted)] uppercase">
                <span>Recent overs</span>
                <span>Runs (W = wicket)</span>
              </div>
              <div
                className="mt-2 grid grid-cols-5 items-end gap-1.5"
                role="list"
                aria-label={`Recent completed overs: ${recentOvers
                  .map(
                    (o) =>
                      `Over ${o.displayOver}, ${o.totalRuns} ${o.totalRuns === 1 ? 'run' : 'runs'}${
                        o.wickets > 0 ? `, ${o.wickets} ${o.wickets === 1 ? 'wicket' : 'wickets'}` : ''
                      }`,
                  )
                  .join('; ')}`}
              >
                {recentOvers.map((ov) => {
                  const heightPct = Math.max(18, Math.round((ov.totalRuns / maxOverRuns) * 100));
                  const barLabel = `Over ${ov.displayOver} · ${ov.totalRuns} ${
                    ov.totalRuns === 1 ? 'run' : 'runs'
                  }${ov.wickets > 0 ? ` · ${ov.wickets} ${ov.wickets === 1 ? 'wicket' : 'wickets'}` : ''}`;
                  return (
                    <div
                      key={ov.overNumber}
                      role="listitem"
                      aria-label={barLabel}
                      className="flex flex-col items-center gap-1"
                    >
                      <span className="text-[11px] font-bold text-[var(--text-primary)] tabular-nums">
                        {ov.totalRuns}
                        {ov.wickets > 0 && (
                          <span className="ml-0.5 text-[9.5px] font-bold text-rose-500">
                            W
                          </span>
                        )}
                      </span>
                      <div className="flex h-10 w-full items-end justify-center rounded-[4px] bg-[var(--surface-muted)] px-1 pb-0.5">
                        <div
                          className={`w-full rounded-[3px] transition-[height] duration-300 ${
                            ov.wickets > 0 ? 'bg-rose-500/80' : 'bg-[var(--primary)]/80'
                          }`}
                          style={{ height: `${heightPct}%` }}
                        />
                      </div>
                      <span className="text-[10.5px] font-medium text-[var(--text-muted)] tabular-nums">
                        O{ov.displayOver}
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {latestBall && (
            <div className="rounded-[10px] border border-[var(--border)] bg-[var(--surface-muted)] p-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-bold tracking-[0.06em] text-[var(--text-muted)] uppercase">
                  Latest delivery
                </span>
                <span className="font-display text-[12px] font-bold text-[var(--text-secondary)] tabular-nums">
                  {latestBall.label}
                </span>
              </div>
              <p className="mt-1 text-[12.5px] text-[var(--text-primary)]">
                {formatFactualCommentary(latestBall).text}
              </p>
              {isAuthenticated && onReactToLatestBall && (
                <button
                  type="button"
                  onClick={() => onReactToLatestBall(latestBall, activeBattingTeam)}
                  className="mt-2 inline-flex min-h-[36px] w-full items-center justify-center gap-1.5 rounded-[var(--radius-control)] border border-[var(--border-strong)] bg-[var(--surface)] px-3 text-[12px] font-semibold text-[var(--text-primary)] transition-colors hover:border-[var(--primary)] hover:text-[var(--primary)]"
                >
                  <CornerUpLeft size={12.5} aria-hidden="true" />
                  <span>React to {latestBall.label}</span>
                </button>
              )}
            </div>
          )}
        </div>
      </div>

      <div className="surface-card p-4">
        <div className="flex items-center gap-1.5 text-[11.5px] font-bold tracking-[0.07em] text-[var(--text-secondary)] uppercase">
          <Target size={13.5} aria-hidden="true" className="text-[var(--primary)]" />
          <h3>Your prediction</h3>
        </div>

        {activePrediction ? (
          <div className="mt-2.5 text-[13px] text-[var(--text-primary)]">
            <p className="font-semibold">
              Over {activePrediction.displayOver}: {activePrediction.bucket} runs
            </p>
            <p className="mt-0.5 text-[12px] text-[var(--text-muted)]">
              Status: {activePrediction.status}
              {activePrediction.pointsAwarded !== null
                ? ` · +${activePrediction.pointsAwarded} pts`
                : ''}
            </p>
          </div>
        ) : (
          <p className="mt-2 text-[12.5px] text-[var(--text-secondary)]">
            No active prediction for the upcoming over.
          </p>
        )}

        <button
          type="button"
          onClick={onOpenPredictions}
          className="mt-3 inline-flex min-h-[38px] w-full items-center justify-center gap-1.5 rounded-[var(--radius-control)] border border-[var(--border)] bg-[var(--surface-muted)] px-3 text-[12.5px] font-semibold text-[var(--text-primary)] transition-colors hover:bg-[var(--surface-hover)]"
        >
          <span>Open Predictions</span>
          <ArrowRight size={13.5} aria-hidden="true" />
        </button>
      </div>
    </aside>
  );
});
