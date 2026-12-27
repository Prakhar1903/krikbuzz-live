import { lazyPanel } from '../../utils/lazyPanel';
import type { LiveScoreOverlay } from '../../utils/liveMatchReducer';
import { Activity, Crosshair, Target, Box, TrendingUp } from 'lucide-react';
import { Suspense, useId } from 'react';
import { useCycleWagonHistory } from '../../hooks/useCycleWagonHistory';
import type {
  CompletedInningsView,
  ConnectionStatus,
  PublicBall,
  ScorecardInningsView,
  ScorecardResponse,
} from '../../types/liveMatch';

import { WagonWheelPanel } from './WagonWheelPanel';

const TrendsPanel = lazyPanel(() => import('./TrendsPanel').then((m) => ({ default: m.TrendsPanel })));
const PitchMapPanel = lazyPanel(() =>
  import('./PitchMapPanel').then((m) => ({ default: m.PitchMapPanel })),
);
const StadiumView = lazyPanel(() => import('./StadiumView'));

const TrajectoryPanel = lazyPanel(() =>
  import('./TrajectoryPanel').then((module) => ({ default: module.TrajectoryPanel })),
);

export type AnalyticsView = 'wagon' | 'pitch' | 'trajectory' | 'trends' | 'stadium';

export interface AnalyticsPanelProps {
  readonly liveOverlay: LiveScoreOverlay | null;
  readonly activeView: AnalyticsView;
  readonly onSelectView: (view: AnalyticsView) => void;
  readonly matchId: string;
  readonly cycleId: string | null;
  readonly liveDeliveries: readonly PublicBall[];
  readonly lastAnimatedSeq: number | null;
  readonly playerNamesById: ReadonlyMap<string, string>;
  readonly currentInningsNumber: 1 | 2 | null;
  readonly currentBattingTeam: string;
  readonly completedInnings: readonly CompletedInningsView[];
  readonly currentInnings: ScorecardInningsView | null;
  readonly connectionStatus: ConnectionStatus;
  readonly gapDetected: boolean;
  readonly visibleSeq: number;
  readonly scorecardLatestSeq: number;
  readonly scorecard: ScorecardResponse;
}

export function AnalyticsPanel({
  liveOverlay,
  activeView,
  onSelectView,
  matchId,
  cycleId,
  liveDeliveries,
  lastAnimatedSeq,
  playerNamesById,
  currentInningsNumber,
  currentBattingTeam,
  completedInnings,
  currentInnings,
  connectionStatus,
  gapDetected,
  visibleSeq,
  scorecardLatestSeq,
  scorecard,
}: AnalyticsPanelProps) {
  const titleId = useId();
  const { history, retry } = useCycleWagonHistory({
    matchId,
    cycleId,
    liveDeliveries,
    connectionStatus,
    gapDetected,
  });

  if (!cycleId) {
    return (
      <section className="py-8 text-center text-sm text-[var(--text-secondary)]">
        A match cycle is not available yet. Match analytics will appear when play begins.
      </section>
    );
  }

  return (
    <section className="space-y-3 py-3 sm:space-y-4 sm:py-4" aria-labelledby={titleId}>
      <header className="flex flex-wrap items-center justify-between gap-2">
        <div className="contents lg:flex lg:items-center lg:gap-3.5">
          <h2
            id={titleId}
            className="font-display text-[25px] font-bold leading-tight text-[var(--text-primary)] sm:text-[30px]"
          >
            Analytics
          </h2>

          <div
            role="group"
            aria-label="Analytics view"
            className="order-last grid grid-cols-5 w-full max-lg:[&>button]:flex-col max-lg:[&>button]:gap-1 max-lg:[&>button]:px-0 max-lg:[&>button]:text-[10px] lg:flex lg:max-w-full items-center gap-0.5 overflow-x-auto rounded-xl border border-[var(--border)] bg-[var(--surface)] p-0.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden lg:order-none lg:w-auto"
          >
            <button
              type="button"
              aria-pressed={activeView === 'wagon'}
              onClick={() => onSelectView('wagon')}
              className="flex min-h-11 shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-[9px] px-2.5 text-[11.5px] font-bold text-[var(--text-secondary)] hover:bg-[var(--surface-hover)] aria-pressed:bg-[var(--primary-soft)] aria-pressed:text-[var(--primary)] aria-pressed:ring-1 aria-pressed:ring-inset aria-pressed:ring-[var(--primary)] sm:px-3.5 sm:text-[13px]"
            >
              <Crosshair size={14} aria-hidden="true" />
              <span>Wagon wheel</span>
            </button>
            <button
              type="button"
              aria-pressed={activeView === 'pitch'}
              onClick={() => onSelectView('pitch')}
              className="flex min-h-11 shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-[9px] px-2.5 text-[11.5px] font-bold text-[var(--text-secondary)] hover:bg-[var(--surface-hover)] aria-pressed:bg-[var(--primary-soft)] aria-pressed:text-[var(--primary)] aria-pressed:ring-1 aria-pressed:ring-inset aria-pressed:ring-[var(--primary)] sm:px-3.5 sm:text-[13px]"
            >
              <Target size={14} aria-hidden="true" />
              <span>Pitch map</span>
            </button>
            <button
              type="button"
              aria-pressed={activeView === 'trajectory'}
              onClick={() => onSelectView('trajectory')}
              className="flex min-h-11 shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-[9px] px-2.5 text-[11.5px] font-bold text-[var(--text-secondary)] hover:bg-[var(--surface-hover)] aria-pressed:bg-[var(--primary-soft)] aria-pressed:text-[var(--primary)] aria-pressed:ring-1 aria-pressed:ring-inset aria-pressed:ring-[var(--primary)] sm:px-3.5 sm:text-[13px]"
            >
              <Activity size={14} aria-hidden="true" />
              <span>Trajectory</span>
            </button>
            <button
              type="button"
              aria-pressed={activeView === 'trends'}
              onClick={() => onSelectView('trends')}
              className="flex min-h-11 shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-[9px] px-2.5 text-[11.5px] font-bold text-[var(--text-secondary)] hover:bg-[var(--surface-hover)] aria-pressed:bg-[var(--primary-soft)] aria-pressed:text-[var(--primary)] aria-pressed:ring-1 aria-pressed:ring-inset aria-pressed:ring-[var(--primary)] sm:px-3.5 sm:text-[13px]"
            >
              <TrendingUp size={14} aria-hidden="true" />
              <span>Trends</span>
            </button>
            <button
              type="button"
              aria-pressed={activeView === 'stadium'}
              onClick={() => onSelectView('stadium')}
              className="flex min-h-11 shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-[9px] px-2.5 text-[11.5px] font-bold text-[var(--text-secondary)] hover:bg-[var(--surface-hover)] aria-pressed:bg-[var(--primary-soft)] aria-pressed:text-[var(--primary)] aria-pressed:ring-1 aria-pressed:ring-inset aria-pressed:ring-[var(--primary)] sm:px-3.5 sm:text-[13px]"
            >
              <Box size={14} aria-hidden="true" />
              <span>Stadium</span>
            </button>
          </div>
        </div>

        <span className="shrink-0 rounded-full border border-[var(--border-strong)] bg-[var(--surface)] px-2.5 py-1 text-[11px] font-semibold tracking-[0.04em] text-[var(--text-secondary)]">
          Simulated tracking
        </span>
      </header>

      {connectionStatus !== 'live' && (
        <p
          role="status"
          className="rounded-[10px] border border-[var(--warning-border)] bg-[var(--warning-soft)] px-3 py-2 text-[12px] text-[var(--warning)]"
        >
          {connectionStatus === 'offline'
            ? 'Offline · keeping the last verified analytics visible.'
            : connectionStatus === 'reconnecting' || connectionStatus === 'connecting'
              ? 'Reconnecting · keeping the last verified analytics visible.'
              : 'Synchronizing the live match · keeping existing deliveries visible.'}
        </p>
      )}

      {(history.error || !history.complete) && history.loaded && (
        <div
          role="status"
          className="flex flex-wrap items-center justify-between gap-2 rounded-[10px] border border-[var(--warning-border)] bg-[var(--warning-soft)] px-3 py-2 text-[12px] text-[var(--warning)]"
        >
          <span>
            Partial history. Some deliveries may be missing.
            {history.error ? ` ${history.error}` : ''}
          </span>
          <button
            type="button"
            onClick={retry}
            className="min-h-11 px-2 font-semibold underline underline-offset-2"
          >
            Retry history
          </button>
        </div>
      )}

      {history.loading && !history.loaded && (
        <p
          role="status"
          className="rounded-[12px] border border-[var(--border)] bg-[var(--surface)] px-4 py-6 text-center text-sm text-[var(--text-secondary)]"
        >
          Loading cycle history…
        </p>
      )}

      <div hidden={activeView !== 'wagon'} aria-hidden={activeView !== 'wagon'}>
        <WagonWheelPanel
          embedded
          isActive={activeView === 'wagon'}
          sharedHistory={{ history, retry }}
          matchId={matchId}
          cycleId={cycleId}
          liveDeliveries={liveDeliveries}
          lastAnimatedSeq={lastAnimatedSeq}
          playerNamesById={playerNamesById}
          currentInningsNumber={currentInningsNumber}
          currentBattingTeam={currentBattingTeam}
          completedInnings={completedInnings}
          currentInnings={currentInnings}
          connectionStatus={connectionStatus}
          gapDetected={gapDetected}
          visibleSeq={visibleSeq}
          scorecardLatestSeq={scorecardLatestSeq}
        />
      </div>

      <div hidden={activeView !== 'pitch'} aria-hidden={activeView !== 'pitch'}>
        <Suspense
          fallback={
            <div className="surface-card p-6" role="status">
              Loading analysis…
            </div>
          }
        >
          <PitchMapPanel
            history={history}
            liveDeliveries={liveDeliveries}
            lastAnimatedSeq={lastAnimatedSeq}
            playerNamesById={playerNamesById}
            currentInningsNumber={currentInningsNumber}
            currentBattingTeam={currentBattingTeam}
            completedInnings={completedInnings}
            currentInnings={currentInnings}
            isActive={activeView === 'pitch'}
            visibleSeq={visibleSeq}
            scorecardLatestSeq={scorecardLatestSeq}
          />
        </Suspense>
      </div>

      {activeView === 'trajectory' && (
        <Suspense
          fallback={
            <p
              role="status"
              className="rounded-[12px] border border-[var(--border)] bg-[var(--surface)] px-4 py-6 text-center text-sm text-[var(--text-secondary)]"
            >
              Loading trajectory renderer…
            </p>
          }
        >
          <TrajectoryPanel
            key={cycleId}
            cycleId={cycleId}
            history={history}
            liveDeliveries={liveDeliveries}
            lastAnimatedSeq={lastAnimatedSeq}
            playerNamesById={playerNamesById}
          />
        </Suspense>
      )}
      {activeView === 'trends' && (
        <Suspense
          fallback={
            <div className="surface-card p-6" role="status">
              Loading analysis…
            </div>
          }
        >
          <TrendsPanel
            key={cycleId}
            overlay={liveOverlay}
            history={history}
            teamA={scorecard.match.teamA}
            teamB={scorecard.match.teamB}
            currentInningsNumber={currentInningsNumber}
            currentBattingTeam={currentBattingTeam}
            currentInnings={currentInnings}
            completedInnings={completedInnings}
            playerNamesById={playerNamesById}
            visibleSeq={visibleSeq}
            result={scorecard.result}
            matchStatus={scorecard.match.status}
          />
        </Suspense>
      )}
      {activeView === 'stadium' && (
        <Suspense fallback={<p role="status">Loading stadium…</p>}>
          <StadiumView
            cycleBalls={history.balls}
            playerNames={playerNamesById}
            liveOverlay={liveOverlay}
            matchId={matchId}
            lastAnimatedSeq={lastAnimatedSeq}
            cycleId={cycleId}
            liveDeliveries={liveDeliveries}
            scorecard={scorecard}
            connectionStatus={connectionStatus}
          />
        </Suspense>
      )}
    </section>
  );
}
