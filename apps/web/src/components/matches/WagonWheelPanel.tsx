import { AnalyticsPicker } from './AnalyticsPicker';
import { getTeamAbbreviation, getTeamFlagPath } from '../../utils/format';
import {
  ArrowUp,
  ChevronLeft,
  ChevronRight,
  Crosshair,
  ListFilter,
  RotateCcw,
  UsersRound,
} from 'lucide-react';
import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import type {
  CompletedInningsView,
  ConnectionStatus,
  PublicBall,
  ScorecardInningsView,
  ShotType,
} from '../../types/liveMatch';
import { useCycleWagonHistory, type CycleWagonHistoryState } from '../../hooks/useCycleWagonHistory';
import {
  BOUNDARY_DISTANCE_METRES,
  WAGON_CENTER_X,
  WAGON_CENTER_Y,
  WAGON_MAX_RADIUS,
  WAGON_ROPE_RADIUS,
  filterWagonDeliveries,
  getAdjacentWagonShot,
  getMostProductiveDirections,
  getWagonEmptyState,
  getWagonPoint,
  isEligibleWagonShot,
  mapWagonShots,
  summarizeWagonDeliveries,
  summarizeWagonShots,
  type WagonDirection,
  type WagonResultFilter,
  type WagonShot,
} from '../../utils/wagonWheel';

const SHOT_TYPE_LABELS: Record<ShotType, string> = {
  defensive: 'Defensive',
  straight_drive: 'Straight drive',
  cover_drive: 'Cover drive',
  cut: 'Cut',
  pull: 'Pull',
  flick: 'Flick',
  sweep: 'Sweep',
  lofted: 'Lofted',
};

const DIRECTION_DETAILS: Record<
  WagonDirection,
  { readonly range: string; readonly start: number; readonly end: number }
> = {
  Straight: { range: '[315°, 360°) ∪ [0°, 45°)', start: 315, end: 45 },
  'Off side': { range: '[45°, 135°)', start: 45, end: 135 },
  Behind: { range: '[135°, 225°)', start: 135, end: 225 },
  'Leg side': { range: '[225°, 315°)', start: 225, end: 315 },
};

const CATEGORY_STYLE: Record<
  WagonShot['category'],
  { readonly color: string; readonly dash: string; readonly width: number }
> = {
  single: { color: '#e0e7ee', dash: '', width: 1.4 },
  running: { color: '#47cfb3', dash: '4 3', width: 1.8 },
  four: { color: '#6fa0ff', dash: '', width: 2.4 },
  six: { color: '#c084fc', dash: '', width: 2.7 },
  other: { color: '#f3c96b', dash: '2 3', width: 1.7 },
};

const RESULT_OPTIONS = [
  { value: 'all', label: 'All shots', short: 'All', color: '#fff' },
  { value: 'singles', label: 'Singles', short: '1s', color: CATEGORY_STYLE.single.color },
  { value: 'twos_threes', label: '2s & 3s', short: '2–3', color: CATEGORY_STYLE.running.color },
  { value: 'fours', label: 'Fours', short: '4s', color: CATEGORY_STYLE.four.color },
  { value: 'sixes', label: 'Sixes', short: '6s', color: CATEGORY_STYLE.six.color },
  { value: 'boundaries', label: 'Boundaries', short: '4 + 6', color: '#fff' },
] as const;

export interface WagonWheelPanelProps {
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
  readonly embedded?: boolean;
  readonly isActive?: boolean;
  readonly sharedHistory?: {
    readonly history: CycleWagonHistoryState;
    readonly retry: () => void;
  };
}

function getInningsDetails(
  innings: 1 | 2,
  completed: readonly CompletedInningsView[],
  current: ScorecardInningsView | null,
): {
  readonly battingTeam: string;
  readonly runs: number;
  readonly extras: number;
  readonly completed: boolean;
} | null {
  const completedInnings = completed.find((item) => item.inningsNumber === innings);
  if (completedInnings) {
    return {
      battingTeam: completedInnings.battingTeam,
      runs: completedInnings.runs,
      extras: completedInnings.extras.total,
      completed: true,
    };
  }
  if (current?.inningsNumber === innings) {
    return {
      battingTeam: current.battingTeam,
      runs: current.runs,
      extras: current.extras.total,
      completed: false,
    };
  }
  return null;
}

function describeOutcome(ball: PublicBall): string {
  if (ball.extrasType === 'no_ball') {
    return `No-ball · ${ball.runsOffBat} off bat + ${ball.penaltyRuns} penalty = ${ball.totalRuns} total`;
  }
  if (ball.boundary === 4 || ball.boundary === 6) {
    return ball.boundary === 6 ? 'Six over the rope' : 'Four to the boundary';
  }
  if (ball.isWicket) {
    return `${ball.wicketType ?? 'Wicket'} · ${ball.runsOffBat} off bat`;
  }
  if (ball.extrasType) {
    return `${ball.extrasType.replace('_', ' ')} · ${ball.runsOffBat} off bat`;
  }
  return `${ball.runsOffBat} ${ball.runsOffBat === 1 ? 'run' : 'runs'} off bat`;
}

function sectorPath(direction: WagonDirection): string {
  const { start, end } = DIRECTION_DETAILS[direction];
  const startPoint = getWagonPoint(start, 96)!;
  const endPoint = getWagonPoint(end, 96)!;
  const sweep = 1;
  return `M ${WAGON_CENTER_X} ${WAGON_CENTER_Y} L ${startPoint.x} ${startPoint.y} A ${WAGON_MAX_RADIUS} ${WAGON_MAX_RADIUS} 0 0 ${sweep} ${endPoint.x} ${endPoint.y} Z`;
}

function marker(shot: WagonShot) {
  const style = CATEGORY_STYLE[shot.category];
  switch (shot.category) {
    case 'single':
      return (
        <circle
          cx={shot.x}
          cy={shot.y}
          r="3.3"
          fill={style.color}
          stroke="#0a251b"
          strokeWidth="1"
        />
      );
    case 'running':
      return (
        <rect
          x={shot.x - 3.2}
          y={shot.y - 3.2}
          width="6.4"
          height="6.4"
          transform={`rotate(45 ${shot.x} ${shot.y})`}
          fill={style.color}
          stroke="#0a251b"
          strokeWidth="1"
        />
      );
    case 'four':
      return (
        <rect
          x={shot.x - 4.1}
          y={shot.y - 4.1}
          width="8.2"
          height="8.2"
          rx="1"
          fill={style.color}
          stroke="#0a251b"
          strokeWidth="1"
        />
      );
    case 'six':
      return (
        <path
          d={`M ${shot.x} ${shot.y - 5} L ${shot.x + 4.5} ${shot.y} L ${shot.x} ${shot.y + 5} L ${shot.x - 4.5} ${shot.y} Z`}
          fill={style.color}
          stroke="#0a251b"
          strokeWidth="1"
        />
      );
    case 'other':
      return (
        <path
          d={`M ${shot.x - 4} ${shot.y} H ${shot.x + 4} M ${shot.x} ${shot.y - 4} V ${shot.y + 4}`}
          fill="none"
          stroke={style.color}
          strokeWidth="2"
        />
      );
  }
}

export function WagonWheelPanel({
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
  embedded = false,
  isActive = true,
  sharedHistory,
}: WagonWheelPanelProps) {
  const titleId = useId();
  const descriptionId = useId();
  const localHistory = useCycleWagonHistory({
    matchId,
    cycleId,
    liveDeliveries,
    connectionStatus,
    gapDetected,
    enabled: !sharedHistory,
  });
  const { history, retry } = sharedHistory ?? localHistory;
  const inningsDetails = useMemo(() => {
    const map = new Map<1 | 2, string>();
    for (const innings of completedInnings) {
      map.set(innings.inningsNumber, innings.battingTeam);
    }
    if (currentInnings) map.set(currentInnings.inningsNumber, currentInnings.battingTeam);
    if (currentInningsNumber !== null) map.set(currentInningsNumber, currentBattingTeam);
    return map;
  }, [completedInnings, currentBattingTeam, currentInnings, currentInningsNumber]);
  const availableInnings = useMemo(
    () =>
      [
        ...new Set([
          ...inningsDetails.keys(),
          ...(currentInningsNumber === null ? [] : [currentInningsNumber]),
        ]),
      ].sort((a, b) => a - b),
    [currentInningsNumber, inningsDetails],
  );
  const initialInnings =
    currentInningsNumber ?? currentInnings?.inningsNumber ?? availableInnings.at(-1) ?? 1;
  const [inningsChoice, setSelectedInnings] = useState<1 | 2 | null>(null);
  const selectedInnings = inningsChoice ?? initialInnings;
  const [selectedBatterId, setSelectedBatterId] = useState<string | null>(null);
  const [resultFilter, setResultFilter] = useState<WagonResultFilter>('all');
  const [selectedDirection, setSelectedDirection] = useState<WagonDirection | null>(null);
  const [hoveredDirection, setHoveredDirection] = useState<WagonDirection | null>(null);
  const [selectedSeq, setSelectedSeq] = useState<number | null>(null);
  const [previewSeq, setPreviewSeq] = useState<number | null>(null);
  const [animationSeq, setAnimationSeq] = useState<number | null>(null);
  const lastAnimationObservedRef = useRef(lastAnimatedSeq);
  const selectionAfterFilterChangeRef = useRef<number | null>(null);
  const filterKey = `${selectedInnings}:${selectedBatterId ?? '*'}:${resultFilter}:${selectedDirection ?? '*'}`;
  const previousFilterKeyRef = useRef(filterKey);
  const liveBySeq = useMemo(
    () => new Map(liveDeliveries.map((ball) => [ball.seq, ball])),
    [liveDeliveries],
  );

  useEffect(() => {
    if (previousFilterKeyRef.current === filterKey) return;
    previousFilterKeyRef.current = filterKey;
    setSelectedSeq(selectionAfterFilterChangeRef.current);
    selectionAfterFilterChangeRef.current = null;
    setPreviewSeq(null);
    setAnimationSeq(null);
  }, [filterKey]);

  useEffect(() => {
    if (lastAnimatedSeq === null || lastAnimationObservedRef.current === lastAnimatedSeq) return;
    lastAnimationObservedRef.current = lastAnimatedSeq;
    if (!isActive) return;
    const ball = liveBySeq.get(lastAnimatedSeq);
    if (ball && isEligibleWagonShot(ball)) setAnimationSeq(lastAnimatedSeq);
  }, [isActive, lastAnimatedSeq, liveBySeq]);

  useEffect(() => {
    if (!isActive) {
      setAnimationSeq(null);
      return;
    }
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key === 'Escape' && !event.defaultPrevented) {
        setSelectedSeq(null);
        setPreviewSeq(null);
        setHoveredDirection(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isActive]);

  const allScoring = useMemo(
    () => history.balls.filter((ball) => ball.innings === selectedInnings && ball.runsOffBat > 0),
    [history.balls, selectedInnings],
  );
  const filteredDeliveries = useMemo(
    () => filterWagonDeliveries(history.balls, selectedInnings, selectedBatterId, resultFilter),
    [history.balls, resultFilter, selectedBatterId, selectedInnings],
  );
  const baseShots = useMemo(() => mapWagonShots(filteredDeliveries), [filteredDeliveries]);
  const visibleShots = useMemo(
    () =>
      selectedDirection === null
        ? baseShots
        : baseShots.filter((shot) => shot.direction === selectedDirection),
    [baseShots, selectedDirection],
  );
  const visibleSeqs = useMemo(
    () => new Set(visibleShots.map((shot) => shot.ball.seq)),
    [visibleShots],
  );
  const visibleDeliveries = useMemo(
    () =>
      selectedDirection === null
        ? filteredDeliveries
        : filteredDeliveries.filter((ball) => visibleSeqs.has(ball.seq)),
    [filteredDeliveries, selectedDirection, visibleSeqs],
  );
  const visibleTotals = useMemo(
    () => summarizeWagonDeliveries(visibleDeliveries),
    [visibleDeliveries],
  );
  const emptyState = getWagonEmptyState(
    allScoring.length,
    visibleDeliveries.length,
    visibleShots.length,
  );
  const directionSummaries = useMemo(() => summarizeWagonShots(baseShots), [baseShots]);
  const mostProductiveDirections = useMemo(
    () => getMostProductiveDirections(directionSummaries),
    [directionSummaries],
  );
  const selectedShot = visibleShots.find((shot) => shot.ball.seq === selectedSeq) ?? null;
  const previewShot = visibleShots.find((shot) => shot.ball.seq === previewSeq) ?? null;
  const latestVisible = visibleShots.at(-1) ?? null;
  const displayedShot = previewShot ?? selectedShot ?? latestVisible;
  const legend = useMemo(() => {
    const scope = allScoring.filter(
      (ball) => !selectedBatterId || ball.batterId === selectedBatterId,
    );
    return RESULT_OPTIONS.map((option) => ({
      ...option,
      count: filterWagonDeliveries(scope, selectedInnings, null, option.value).length,
    }));
  }, [allScoring, selectedBatterId, selectedInnings]);
  const displayedSeq = displayedShot?.ball.seq ?? null;
  const directionHover = hoveredDirection ?? selectedDirection;
  const directionColor = (direction: WagonDirection) =>
    direction === 'Straight'
      ? 'rgba(255,255,255,0.12)'
      : direction === 'Off side'
        ? 'rgba(111,160,255,0.20)'
        : direction === 'Behind'
          ? 'rgba(192,132,252,0.17)'
          : 'rgba(71,207,179,0.17)';

  const batterOptions = useMemo(() => {
    const inningsScorecard =
      currentInnings?.inningsNumber === selectedInnings
        ? currentInnings
        : completedInnings.find((item) => item.inningsNumber === selectedInnings);
    const ids = new Set([
      ...(inningsScorecard?.battingScorecard.map((batter) => batter.playerId) ?? []),
      ...history.balls
        .filter((ball) => ball.innings === selectedInnings && ball.runsOffBat > 0)
        .map((ball) => ball.batterId),
    ]);
    const runs = new Map<string, number>();
    for (const ball of allScoring) {
      runs.set(ball.batterId, (runs.get(ball.batterId) ?? 0) + ball.runsOffBat);
    }
    return [
      { id: '', label: 'All batters', detail: `${allScoring.length} shots` },
      ...[...ids].map((id) => {
        const label = playerNamesById.get(id) ?? id;
        const total = runs.get(id) ?? 0;
        return {
          id,
          label,
          badge: label
            .split(' ')
            .map((word) => word[0])
            .join('')
            .slice(0, 2),
          detail: `${total} ${total === 1 ? 'run' : 'runs'}`,
        };
      }),
    ];
  }, [
    allScoring,
    completedInnings,
    currentInnings,
    history.balls,
    playerNamesById,
    selectedInnings,
  ]);

  const deliveryOptions = useMemo(
    () => [
      {
        id: '',
        label: latestVisible ? `Latest · ${latestVisible.ball.label}` : 'No shots',
        detail: '',
      },
      ...visibleShots
        .slice()
        .reverse()
        .map(({ ball }) => ({
          id: String(ball.seq),
          label: `${ball.label} · ${playerNamesById.get(ball.batterId) ?? ball.batterId}`,
          detail: `#${ball.seq}${ball.extrasType === 'no_ball' ? ' · NB' : ''}`,
          badge: String(ball.runsOffBat),
          accessibleLabel: `${ball.label}, ${playerNamesById.get(ball.batterId) ?? ball.batterId}, ${describeOutcome(ball)}, sequence ${ball.seq}`,
        })),
    ],
    [latestVisible, playerNamesById, visibleShots],
  );

  const selectedInningsScore = getInningsDetails(selectedInnings, completedInnings, currentInnings);
  const latestHistorySeq = history.balls.at(-1)?.seq ?? 0;
  const hasFreshScorecard =
    selectedInningsScore?.completed === true ||
    (history.complete &&
      latestHistorySeq === scorecardLatestSeq &&
      visibleSeq <= scorecardLatestSeq);
  const scorecardBatRuns =
    selectedInningsScore && hasFreshScorecard
      ? selectedInningsScore.runs - selectedInningsScore.extras
      : null;
  const cycleBallsForInnings = history.balls.filter((ball) => ball.innings === selectedInnings);
  const historyBatRuns = cycleBallsForInnings.reduce((sum, ball) => sum + ball.runsOffBat, 0);
  const canCompareScorecard =
    history.complete &&
    selectedBatterId === null &&
    resultFilter === 'all' &&
    selectedDirection === null &&
    scorecardBatRuns !== null;
  const reconciliationMatches = canCompareScorecard && historyBatRuns === scorecardBatRuns;
  const selectedBatterName =
    selectedBatterId === null
      ? 'all batters'
      : (playerNamesById.get(selectedBatterId) ?? selectedBatterId);
  const resetFilters = () => {
    setSelectedInnings(null);
    setSelectedBatterId(null);
    setResultFilter('all');
    setSelectedDirection(null);
    setHoveredDirection(null);
    setSelectedSeq(null);
    setPreviewSeq(null);
  };
  const returnToLatest = () => {
    setPreviewSeq(null);
    setSelectedSeq(null);
  };

  const orderedShots = visibleShots;
  // Paint the highlighted delivery last so coincident lines cannot hide it.
  const fieldShots = displayedShot
    ? [...baseShots.filter((shot) => shot.ball.seq !== displayedSeq), displayedShot]
    : baseShots;
  const currentShotIndex = orderedShots.findIndex((shot) => shot.ball.seq === displayedSeq);
  const moveShot = (direction: -1 | 1) => {
    const next = getAdjacentWagonShot(orderedShots, displayedSeq, direction);
    if (next) {
      setPreviewSeq(null);
      setSelectedSeq(next.ball.seq);
    }
  };
  const setDirectionPreview = (direction: WagonDirection | null) => {
    setHoveredDirection(direction);
    if (direction === null) setPreviewSeq(null);
  };
  const handleSectorKeyDown = (event: KeyboardEvent<SVGPathElement>, direction: WagonDirection) => {
    if (event.key !== 'Enter' && event.key !== ' ') return;
    event.preventDefault();
    setSelectedDirection((current) => (current === direction ? null : direction));
    setHoveredDirection(null);
  };

  if (!cycleId) {
    if (embedded) return null;
    return (
      <section className="py-8 text-center text-sm text-[var(--text-secondary)]">
        A match cycle is not available yet. The wagon wheel will appear when play begins.
      </section>
    );
  }

  return (
    <section
      className={embedded ? 'space-y-3 sm:space-y-4' : 'space-y-3 py-3 sm:space-y-4 sm:py-4'}
      aria-labelledby={embedded ? undefined : titleId}
    >
      {!embedded && (
        <>
          <header className="flex flex-wrap items-center justify-between gap-2">
            <h2
              id={titleId}
              className="flex items-center gap-2 font-display text-[25px] font-bold leading-tight text-[var(--text-primary)] sm:text-[30px]"
            >
              <Crosshair aria-hidden="true" className="text-[var(--primary)]" size={22} /> Wagon wheel
            </h2>
            <span className="text-[11px] font-medium text-[var(--text-secondary)]">
              Simulated tracking
            </span>
          </header>
        </>
      )}

      <div className="flex items-center gap-1.5 sm:gap-3">
        <div
          role="group"
          aria-label="Batting innings"
          className="flex shrink-0 items-center rounded-xl border border-[var(--border)] bg-[var(--surface)] p-0.5"
        >
          {(availableInnings.length ? availableInnings : [selectedInnings]).map((innings) => {
            const team = inningsDetails.get(innings) ?? `Innings ${innings}`;
            const flag = getTeamFlagPath(team);
            return (
              <button
                key={innings}
                type="button"
                aria-pressed={innings === selectedInnings}
                aria-label={`${team}, innings ${innings}`}
                onClick={() => {
                  if (innings !== selectedInnings) {
                    setSelectedBatterId(null);
                    setSelectedDirection(null);
                    setHoveredDirection(null);
                  }
                  setSelectedInnings(innings);
                }}
                className="flex min-h-10 min-w-12 items-center justify-center gap-1.5 rounded-[9px] px-2 text-xs font-bold text-[var(--text-secondary)] hover:bg-[var(--surface-hover)] aria-pressed:bg-[var(--primary-soft)] aria-pressed:text-[var(--primary)] aria-pressed:ring-1 aria-pressed:ring-inset aria-pressed:ring-[var(--primary)] sm:gap-2 sm:px-4 sm:text-[13px]"
              >
                {flag && (
                  <img
                    src={flag}
                    alt=""
                    className="hidden h-[15px] w-auto rounded-[2px] min-[365px]:block"
                  />
                )}
                <span className="sm:hidden">{getTeamAbbreviation(team)}</span>
                <span className="hidden sm:block">{team}</span>
              </button>
            );
          })}
        </div>
        <div className="min-w-0 flex-1 sm:max-w-[280px]">
          <AnalyticsPicker
            label="Batter"
            value={selectedBatterId ?? ''}
            options={batterOptions}
            icon={<UsersRound size={16} />}
            onChange={(id) => setSelectedBatterId(id || null)}
          />
        </div>
        <button
          type="button"
          onClick={resetFilters}
          aria-label="Reset filters"
          title="Reset filters"
          className="ml-auto flex min-h-11 min-w-11 shrink-0 items-center justify-center gap-2 rounded-xl text-xs font-semibold text-[var(--text-secondary)] hover:bg-[var(--surface-hover)] hover:text-[var(--primary)] sm:px-3"
        >
          <RotateCcw aria-hidden="true" size={16} />
          <span className="hidden sm:inline">Reset filters</span>
        </button>
      </div>

      {!embedded && connectionStatus !== 'live' && (
        <p
          role="status"
          className="rounded-[10px] border border-[var(--warning-border)] bg-[var(--warning-soft)] px-3 py-2 text-[12px] text-[var(--warning)]"
        >
          {connectionStatus === 'offline'
            ? 'Offline · keeping the last verified wagon wheel visible.'
            : connectionStatus === 'reconnecting' || connectionStatus === 'connecting'
              ? 'Reconnecting · keeping the last verified wagon wheel visible.'
              : 'Synchronizing the live match · keeping existing shots visible.'}
        </p>
      )}

      {!embedded && (history.error || !history.complete) && history.loaded && (
        <div
          role="status"
          className="flex flex-wrap items-center justify-between gap-2 rounded-[10px] border border-[var(--warning-border)] bg-[var(--warning-soft)] px-3 py-2 text-[12px] text-[var(--warning)]"
        >
          <span>
            Partial history. Some shots may be missing.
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

      {!embedded && history.loading && !history.loaded && (
        <p
          role="status"
          className="rounded-[12px] border border-[var(--border)] bg-[var(--surface)] px-4 py-6 text-center text-sm text-[var(--text-secondary)]"
        >
          Loading cycle history…
        </p>
      )}

      {!history.loading || history.loaded ? (
        <div className="grid min-w-0 gap-3 lg:grid-cols-[minmax(0,2fr)_minmax(285px,1fr)]">
          <div className="flex min-w-0 flex-col justify-between overflow-hidden rounded-2xl border border-[#243d54] bg-[#0b192b] text-white">
            <div className="flex flex-wrap items-center justify-between gap-1 border-b border-white/10 px-3 py-2.5 sm:px-5">
              <span className="text-[14px] font-semibold">
                {selectedBatterId
                  ? selectedBatterName
                  : (inningsDetails.get(selectedInnings) ?? `Innings ${selectedInnings}`)}
                {selectedDirection && (
                  <span className="text-[#bcf463]"> · {selectedDirection}</span>
                )}
              </span>
              <span className="text-[12px] tabular-nums text-slate-300">
                {history.refreshing
                  ? 'Catching up…'
                  : !history.complete
                    ? 'Partial history'
                    : `${visibleTotals.runsOffBat} runs · ${visibleShots.length} mapped`}
              </span>
            </div>
            <div
              role="group"
              aria-label="Shot result"
              className="flex items-center justify-between gap-0.5 px-1.5 py-2 sm:gap-1 sm:px-3"
            >
              {legend.map(({ value, label, short, color, count }) => (
                <button
                  key={value}
                  type="button"
                  aria-label={`${label}, ${count} ${count === 1 ? 'shot' : 'shots'}`}
                  aria-pressed={resultFilter === value}
                  onClick={() => setResultFilter(resultFilter === value ? 'all' : value)}
                  className="flex min-h-11 flex-1 flex-col items-center justify-center gap-0.5 rounded-[10px] text-[12px] font-semibold text-slate-200 hover:bg-white/10 aria-pressed:bg-[#c5f64a] aria-pressed:text-[#0b192b] sm:gap-1 xl:flex-row xl:gap-2"
                >
                  <span className="flex items-center gap-1.5">
                    {value !== 'all' && value !== 'boundaries' && (
                      <i
                        aria-hidden="true"
                        className={`size-2 ${value === 'singles' ? 'rounded-full' : value === 'fours' ? '' : 'rotate-45'}`}
                        style={{ background: resultFilter === value ? '#0b192b' : color }}
                      />
                    )}
                    <span className="sm:hidden">{short}</span>
                    <span className="hidden sm:inline">{label}</span>
                  </span>
                  <span className="text-[11px] font-medium tabular-nums opacity-80">{count}</span>
                </button>
              ))}
            </div>
            <svg
              viewBox="-32 0 704 600"
              role="group"
              aria-labelledby={`${titleId}-svg ${descriptionId}`}
              className="mx-auto block max-h-[660px] w-full flex-1 touch-manipulation"
              style={{ background: 'radial-gradient(ellipse, #17443f, #0b192b 74%)' }}
            >
              <title id={`${titleId}-svg`}>Simulated cricket wagon wheel</title>
              <desc id={descriptionId}>
                {`${visibleShots.length} mapped scoring deliveries for ${selectedInningsScore?.battingTeam ?? `innings ${selectedInnings}`}. Angles are clockwise from straight up; distance is compressed beyond the 68 metre rope. Use the delivery selector and direction controls for equivalent details.`}
              </desc>
              <defs>
                <radialGradient id={`${titleId}-grass`}>
                  <stop stopColor="#297863" />
                  <stop offset="88%" stopColor="#155444" />
                  <stop offset="100%" stopColor="#103b38" />
                </radialGradient>
              </defs>
              <circle
                cx="320"
                cy="300"
                r="261"
                fill="none"
                stroke="#91d7c7"
                strokeOpacity=".6"
                strokeWidth="6"
                strokeDasharray="1 6"
              />
              <circle cx="320" cy="300" r="254" fill={`url(#${titleId}-grass)`} stroke="#458579" />
              {[240, 216, 192, 168, 144, 120, 96, 72, 48, 24].map((radius, index) => (
                <circle
                  key={radius}
                  cx={WAGON_CENTER_X}
                  cy={WAGON_CENTER_Y}
                  r={radius}
                  fill={index % 2 === 0 ? '#ffffff' : '#0a251b'}
                  fillOpacity={index % 2 === 0 ? 0.047 : 0.08}
                />
              ))}
              <circle
                cx={WAGON_CENTER_X}
                cy={WAGON_CENTER_Y}
                r={WAGON_ROPE_RADIUS}
                fill="none"
                stroke="#f4f2dc"
                strokeWidth="2.2"
              />
              <circle
                cx={WAGON_CENTER_X}
                cy={WAGON_CENTER_Y}
                r={(27.43 / BOUNDARY_DISTANCE_METRES) * WAGON_ROPE_RADIUS}
                fill="none"
                stroke="#edf4ef"
                strokeOpacity="0.48"
                strokeWidth="1"
                strokeDasharray="3 5"
              />
              {[0, 45, 135, 180, 225, 270, 315].map((angle) => {
                const endpoint = getWagonPoint(angle, 68)!;
                return (
                  <line
                    key={angle}
                    x1={WAGON_CENTER_X}
                    y1={WAGON_CENTER_Y}
                    x2={endpoint.x}
                    y2={endpoint.y}
                    stroke="#edf4ef"
                    strokeOpacity="0.12"
                    strokeWidth="1"
                  />
                );
              })}

              {(['Straight', 'Off side', 'Behind', 'Leg side'] as const).map((direction) => {
                const active = directionHover === direction;
                const pressed = selectedDirection === direction;
                const summary = directionSummaries.find((item) => item.direction === direction)!;
                return (
                  <path
                    key={direction}
                    d={sectorPath(direction)}
                    fill={active ? directionColor(direction) : 'rgba(0,0,0,0.001)'}
                    stroke={active ? 'rgba(255,255,255,0.42)' : 'none'}
                    strokeWidth="1"
                    role="button"
                    tabIndex={0}
                    aria-label={`${pressed ? 'Clear' : 'Filter'} ${direction}, ${DIRECTION_DETAILS[direction].range}; ${summary.runs} runs from ${summary.shots} mapped scoring shots`}
                    aria-pressed={pressed}
                    className="focus-visible:stroke-white focus-visible:stroke-2"
                    onMouseEnter={() => setDirectionPreview(direction)}
                    onMouseLeave={() => setDirectionPreview(null)}
                    onFocus={() => setDirectionPreview(direction)}
                    onBlur={() => setDirectionPreview(null)}
                    onClick={() => {
                      setSelectedDirection((current) => (current === direction ? null : direction));
                      setHoveredDirection(null);
                    }}
                    onKeyDown={(event) => handleSectorKeyDown(event, direction)}
                  />
                );
              })}

              <rect
                x={WAGON_CENTER_X - 12}
                y={WAGON_CENTER_Y - 36}
                width="24"
                height="72"
                rx="3"
                fill="#c69a62"
                stroke="#f4deb2"
                strokeWidth="1"
              />
              <line
                x1={WAGON_CENTER_X - 16}
                y1={WAGON_CENTER_Y - 29}
                x2={WAGON_CENTER_X + 16}
                y2={WAGON_CENTER_Y - 29}
                stroke="#fff1d2"
                strokeWidth="2"
              />
              <line
                x1={WAGON_CENTER_X - 16}
                y1={WAGON_CENTER_Y + 29}
                x2={WAGON_CENTER_X + 16}
                y2={WAGON_CENTER_Y + 29}
                stroke="#fff1d2"
                strokeWidth="2"
              />
              <circle
                cx={WAGON_CENTER_X}
                cy={WAGON_CENTER_Y}
                r="5"
                fill="#fff"
                stroke="#092518"
                strokeWidth="2"
              />

              {fieldShots.map((shot) => {
                const style = CATEGORY_STYLE[shot.category];
                const isSelected = displayedShot?.ball.seq === shot.ball.seq;
                const isDirectionDimmed =
                  directionHover !== null && shot.direction !== directionHover && !isSelected;
                const isAnimation =
                  animationSeq === shot.ball.seq && visibleSeqs.has(shot.ball.seq);
                return (
                  <g
                    key={`${shot.ball.matchId}:${shot.ball.cycleId}:${shot.ball.seq}`}
                    opacity={isSelected ? 1 : isDirectionDimmed ? 0.17 : 0.88}
                    aria-hidden="true"
                    onClick={() => {
                      if (selectedDirection !== null && selectedDirection !== shot.direction) {
                        selectionAfterFilterChangeRef.current = shot.ball.seq;
                        setSelectedDirection(null);
                      }
                      setSelectedSeq(shot.ball.seq);
                      setPreviewSeq(null);
                    }}
                    className="cursor-pointer"
                    onPointerEnter={(event) => {
                      if (event.pointerType === 'mouse') setPreviewSeq(shot.ball.seq);
                    }}
                    onMouseLeave={() => setPreviewSeq(null)}
                  >
                    {isSelected && (
                      <line
                        x1={WAGON_CENTER_X}
                        y1={WAGON_CENTER_Y}
                        x2={shot.x}
                        y2={shot.y}
                        stroke="#071b13"
                        strokeWidth="7"
                        strokeLinecap="round"
                      />
                    )}
                    {isSelected && (
                      <line
                        x1={WAGON_CENTER_X}
                        y1={WAGON_CENTER_Y}
                        x2={shot.x}
                        y2={shot.y}
                        stroke="#fff"
                        strokeWidth="4"
                        strokeLinecap="round"
                      />
                    )}
                    <line
                      x1={WAGON_CENTER_X}
                      y1={WAGON_CENTER_Y}
                      x2={shot.x}
                      y2={shot.y}
                      stroke={style.color}
                      strokeWidth={style.width}
                      strokeDasharray={style.dash || undefined}
                      strokeLinecap="round"
                      pathLength={isAnimation ? 1 : undefined}
                      className={isAnimation ? 'wagon-new-ray' : undefined}
                      onAnimationEnd={() => {
                        setAnimationSeq((current) => (current === shot.ball.seq ? null : current));
                      }}
                    />
                    <line
                      x1={WAGON_CENTER_X}
                      y1={WAGON_CENTER_Y}
                      x2={shot.x}
                      y2={shot.y}
                      stroke="transparent"
                      strokeWidth="12"
                      pointerEvents="stroke"
                    />
                    {isSelected && (
                      <circle
                        cx={shot.x}
                        cy={shot.y}
                        r="8"
                        fill="none"
                        stroke="#fff"
                        strokeWidth="2.4"
                      />
                    )}
                    {marker(shot)}
                  </g>
                );
              })}

              <g pointerEvents="none">
                <circle cx="320" cy="300" r="5" fill="#fff" stroke="#081d23" strokeWidth="2" />
                {directionSummaries.map(({ direction, runs }) => {
                  const x = direction === 'Leg side' ? 13 : direction === 'Off side' ? 627 : 320;
                  const y = direction === 'Straight' ? 26 : direction === 'Behind' ? 586 : 300;
                  const side = x !== 320;
                  return (
                    <text
                      key={direction}
                      x={x}
                      y={side ? y - 6 : y}
                      textAnchor="middle"
                      fontSize="20"
                      fontWeight="600"
                      fill="#deebf6"
                    >
                      {direction}
                      <tspan
                        x={side ? x : undefined}
                        dx={side ? 0 : 8}
                        dy={side ? 24 : 0}
                        fill={
                          directionHover === direction ||
                          mostProductiveDirections.includes(direction)
                            ? '#c5f64a'
                            : '#abbed2'
                        }
                        fontWeight="800"
                      >
                        {runs}
                      </tspan>
                    </text>
                  );
                })}
              </g>
            </svg>

            {emptyState !== 'has-mapped-shots' && (
              <p
                role="status"
                className="border-t border-white/10 px-3 py-3 text-center text-[12px] text-white sm:px-4"
              >
                {emptyState === 'no-scoring-deliveries'
                  ? 'No scoring deliveries in the available history for this innings.'
                  : emptyState === 'no-filter-matches'
                    ? 'No scoring deliveries match the selected filters.'
                    : 'Scoring deliveries are available, but none have valid shot-angle and distance tracking.'}
              </p>
            )}
          </div>

          <aside className="min-w-0 rounded-2xl border border-[var(--border)] bg-[var(--surface)]">
            <div className="border-b border-[var(--border)] p-3 sm:p-4">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-sm font-bold text-[var(--text-primary)]">
                  {previewShot ? 'Shot preview' : selectedShot ? 'Pinned shot' : 'Latest shot'}
                </h3>
                <button
                  type="button"
                  disabled={!selectedShot}
                  onClick={returnToLatest}
                  className="min-h-11 rounded-[8px] px-2 text-[11px] font-semibold text-[var(--primary)] hover:bg-[var(--primary-soft)] disabled:cursor-default disabled:text-[var(--text-secondary)]"
                >
                  {selectedShot ? 'Follow latest' : 'Following latest'}
                </button>
              </div>
              {displayedShot ? (
                <div className="space-y-3">
                  <div className="flex items-center gap-3">
                    <span
                      role="img"
                      className="grid size-11 shrink-0 place-items-center rounded-full bg-[#10253c] font-display text-2xl font-bold"
                      style={{ color: CATEGORY_STYLE[displayedShot.category].color }}
                      aria-label={describeOutcome(displayedShot.ball)}
                    >
                      {displayedShot.ball.runsOffBat}
                    </span>
                    <div className="min-w-0">
                      <p className="text-sm font-semibold text-[var(--text-primary)]">
                        {playerNamesById.get(displayedShot.ball.batterId) ??
                          displayedShot.ball.batterId}
                      </p>
                      <p className="text-xs text-[var(--text-secondary)]">
                        {displayedShot.ball.label} · vs{' '}
                        {playerNamesById.get(displayedShot.ball.bowlerId) ??
                          displayedShot.ball.bowlerId}
                      </p>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1 rounded-xl bg-[var(--surface-muted)] px-3 py-2.5 text-xs text-[var(--text-secondary)]">
                    <ArrowUp
                      aria-hidden="true"
                      size={17}
                      style={{ transform: `rotate(${displayedShot.angle}deg)` }}
                      className="text-[var(--primary)]"
                    />
                    <strong className="font-semibold text-[var(--text-primary)]">
                      {displayedShot.ball.tracking?.shotType
                        ? SHOT_TYPE_LABELS[displayedShot.ball.tracking.shotType]
                        : displayedShot.direction}
                    </strong>
                    <span className="ml-auto tabular-nums">
                      {displayedShot.distance} m · {displayedShot.angle}°
                    </span>
                  </div>
                  {displayedShot.ball.extrasType && (
                    <p className="text-xs text-[var(--text-secondary)]">
                      {describeOutcome(displayedShot.ball)}
                    </p>
                  )}
                </div>
              ) : (
                <p className="text-xs text-[var(--text-secondary)]">
                  No mapped shots in this selection.
                </p>
              )}
              <div className="mt-4 grid grid-cols-[44px_minmax(0,1fr)_44px] gap-1.5">
                <button
                  type="button"
                  aria-label="Previous shot"
                  disabled={currentShotIndex <= 0}
                  onClick={() => moveShot(-1)}
                  className="grid size-11 place-items-center rounded-xl border border-[var(--border)] text-[var(--text-primary)] hover:bg-[var(--surface-hover)] disabled:opacity-40"
                >
                  <ChevronLeft size={18} aria-hidden="true" />
                </button>
                <AnalyticsPicker
                  label="Scoring delivery"
                  align="center"
                  icon={<ListFilter size={16} />}
                  value={selectedShot ? String(selectedShot.ball.seq) : ''}
                  options={deliveryOptions}
                  onChange={(id) => {
                    setSelectedSeq(id ? Number(id) : null);
                    setPreviewSeq(null);
                  }}
                />
                <button
                  type="button"
                  aria-label="Next shot"
                  disabled={currentShotIndex < 0 || currentShotIndex >= orderedShots.length - 1}
                  onClick={() => moveShot(1)}
                  className="grid size-11 place-items-center rounded-xl border border-[var(--border)] text-[var(--text-primary)] hover:bg-[var(--surface-hover)] disabled:opacity-40"
                >
                  <ChevronRight size={18} aria-hidden="true" />
                </button>
              </div>
            </div>

            <div className="border-b border-[var(--border)] p-3 sm:p-4">
              <div className="grid grid-cols-2 gap-2">
                <Metric label="Runs off bat" value={visibleTotals.runsOffBat} />
                <Metric label="Scoring shots" value={visibleTotals.scoringShots} />
                <Metric label="Fours" value={visibleTotals.fours} />
                <Metric label="Sixes" value={visibleTotals.sixes} />
              </div>
              <p className="mt-2 text-[11px] leading-relaxed text-[var(--text-secondary)]">
                {selectedDirection
                  ? `${visibleShots.length} mapped in this sector · ${filteredDeliveries.length - baseShots.length} unlocated overall`
                  : `${visibleShots.length} of ${visibleDeliveries.length} scoring shots mapped · 68 m rope`}
              </p>
              {canCompareScorecard && (
                <p
                  className={`mt-2 text-[11px] font-semibold ${
                    reconciliationMatches ? 'text-[var(--success)]' : 'text-[var(--danger)]'
                  }`}
                >
                  {reconciliationMatches
                    ? `${selectedInningsScore?.runs} runs including ${selectedInningsScore?.extras} extras`
                    : `Scorecard mismatch · wheel ${historyBatRuns} bat runs; scorecard ${scorecardBatRuns}.`}
                </p>
              )}
            </div>

            <div className="p-3 sm:p-4">
              <div className="flex items-baseline justify-between gap-2">
                <h3 className="text-sm font-bold text-[var(--text-primary)]">Runs by direction</h3>
                <span className="text-[11px] text-[var(--text-muted)]">All sectors</span>
              </div>
              <div className="mt-3 space-y-1">
                {directionSummaries.map((summary) => {
                  const active = selectedDirection === summary.direction;
                  return (
                    <button
                      key={summary.direction}
                      type="button"
                      aria-pressed={active}
                      onClick={() => setSelectedDirection(active ? null : summary.direction)}
                      onMouseEnter={() => setDirectionPreview(summary.direction)}
                      onMouseLeave={() => setDirectionPreview(null)}
                      onFocus={() => setDirectionPreview(summary.direction)}
                      onBlur={() => setDirectionPreview(null)}
                      className="grid min-h-11 w-full grid-cols-[68px_1fr_30px] items-center gap-3 rounded-lg px-2 text-left text-xs text-[var(--text-secondary)] hover:bg-[var(--surface-muted)] aria-pressed:bg-[var(--primary-soft)] aria-pressed:text-[var(--primary)]"
                    >
                      <span className="font-medium">{summary.direction}</span>
                      <span>
                        <span className="mb-1 block text-[11px] tabular-nums">
                          {summary.shots} {summary.shots === 1 ? 'shot' : 'shots'}
                        </span>
                        <span className="block h-1.5 overflow-hidden rounded-full bg-[var(--border)]">
                          <span
                            className="block h-full rounded-full bg-[var(--primary)]"
                            style={{
                              width: `${(100 * summary.runs) / Math.max(1, ...directionSummaries.map((item) => item.runs))}%`,
                            }}
                          />
                        </span>
                      </span>
                      <strong className="text-right font-display text-lg tabular-nums text-[var(--text-primary)]">
                        {summary.runs}
                        <span className="sr-only"> runs</span>
                      </strong>
                    </button>
                  );
                })}
              </div>
              {selectedDirection && (
                <button
                  type="button"
                  onClick={() => setSelectedDirection(null)}
                  className="mt-2 min-h-11 text-[11px] font-semibold text-[var(--primary)] underline underline-offset-2"
                >
                  Clear {selectedDirection} filter
                </button>
              )}
              <p className="mt-2 text-[11px] leading-relaxed text-[var(--text-secondary)]">
                {mostProductiveDirections.length === 0
                  ? 'No mapped scoring direction yet.'
                  : mostProductiveDirections.length === 1
                    ? `Strongest direction · ${mostProductiveDirections[0]} (${directionSummaries.find((item) => item.direction === mostProductiveDirections[0])?.runs} runs).`
                    : `Joint leaders · ${mostProductiveDirections.join(' and ')}.`}
              </p>
            </div>
          </aside>
        </div>
      ) : null}
    </section>
  );
}

function Metric({ label, value }: { readonly label: string; readonly value: number }) {
  return (
    <div className="rounded-[8px] bg-[var(--surface-muted)] px-2.5 py-2">
      <span className="block text-xs text-[var(--text-secondary)]">{label}</span>
      <span className="block font-display text-[26px] leading-tight font-bold tabular-nums text-[var(--text-primary)]">
        {value}
      </span>
    </div>
  );
}
