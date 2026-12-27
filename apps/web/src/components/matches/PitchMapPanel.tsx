import { AnalyticsPicker } from './AnalyticsPicker';
import { getTeamAbbreviation, getTeamFlagPath } from '../../utils/format';
import {
  ChevronLeft,
  ChevronRight,
  Gauge,
  ListFilter,
  RotateCcw,
  Target,
  UsersRound,
} from 'lucide-react';
import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import type {
  CompletedInningsView,
  DeliveryLength,
  PublicBall,
  ScorecardInningsView,
} from '../../types/liveMatch';
import type { CycleWagonHistoryState } from '../../hooks/useCycleWagonHistory';
import {
  PITCH_CENTER_X,
  PITCH_LENGTH_BANDS,
  PITCH_PLOT_BOTTOM,
  PITCH_PLOT_LEFT,
  PITCH_PLOT_RIGHT,
  PITCH_PLOT_TOP,
  PITCH_SVG_HEIGHT,
  PITCH_SVG_WIDTH,
  filterPitchDeliveries,
  formatPitchLateralOffset,
  getAdjacentPitchDelivery,
  getDominantPitchLengths,
  getInningsBowlerIds,
  getPitchBandBounds,
  getPitchEmptyState,
  getPitchLengthLabel,
  isEligiblePitchDelivery,
  isPitchScorecardCurrentForHistory,
  mapPitchDeliveries,
  summarizePitchDeliveries,
  summarizePitchLengths,
  type PitchDeliveryPoint,
  type PitchLengthFilter,
  type PitchOutcomeFilter,
} from '../../utils/pitchMap';

const OUTCOME_OPTIONS: readonly {
  readonly value: PitchOutcomeFilter;
  readonly label: string;
  readonly short: string;
  readonly color: string;
  readonly shape: 'none' | 'dot' | 'scoring' | 'four' | 'six' | 'wicket' | 'extra';
}[] = [
  { value: 'all', label: 'All', short: 'All', color: '#ffffff', shape: 'none' },
  { value: 'dot', label: 'Dots', short: '0', color: '#94a3b8', shape: 'dot' },
  { value: 'scoring', label: '1–3 runs', short: '1–3', color: '#47cfb3', shape: 'scoring' },
  { value: 'four', label: 'Fours', short: '4s', color: '#6fa0ff', shape: 'four' },
  { value: 'six', label: 'Sixes', short: '6s', color: '#c084fc', shape: 'six' },
  { value: 'wicket', label: 'Wickets', short: 'W', color: '#ff6b6b', shape: 'wicket' },
  { value: 'extra', label: 'Extras', short: 'Ex', color: '#f3c96b', shape: 'extra' },
];

const LENGTH_OPTIONS: readonly {
  readonly value: PitchLengthFilter;
  readonly label: string;
  readonly short: string;
}[] = [
  { value: 'all', label: 'All', short: 'All' },
  { value: 'yorker', label: 'Yorker', short: 'Yrk' },
  { value: 'full', label: 'Full', short: 'Full' },
  { value: 'good', label: 'Good', short: 'Good' },
  { value: 'short', label: 'Short', short: 'Shrt' },
];

const CATEGORY_COLOR: Record<PitchDeliveryPoint['category'], string> = {
  dot: '#94a3b8',
  scoring: '#47cfb3',
  four: '#6fa0ff',
  six: '#c084fc',
  wicket: '#ff6b6b',
};

export interface PitchMapPanelProps {
  readonly history: CycleWagonHistoryState;
  readonly liveDeliveries: readonly PublicBall[];
  readonly lastAnimatedSeq: number | null;
  readonly playerNamesById: ReadonlyMap<string, string>;
  readonly currentInningsNumber: 1 | 2 | null;
  readonly currentBattingTeam: string;
  readonly completedInnings: readonly CompletedInningsView[];
  readonly currentInnings: ScorecardInningsView | null;
  readonly isActive: boolean;
  readonly visibleSeq: number;
  readonly scorecardLatestSeq: number;
}

function describePitchOutcome(ball: PublicBall): string {
  const parts: string[] = [];
  if (ball.isWicket) {
    parts.push(
      ball.wicketType ? `Wicket (${ball.wicketType.replace('_', ' ')})` : 'Wicket',
    );
  }
  if (ball.extrasType === 'no_ball') {
    const boundary =
      ball.boundary === 4 || ball.boundary === 6 ? ` ${ball.boundary} boundary ·` : '';
    parts.push(
      `No-ball ·${boundary} ${ball.runsOffBat} off bat + ${ball.penaltyRuns} penalty = ${ball.totalRuns} total`,
    );
  } else if (ball.extrasType === 'wide') {
    const runningRuns = Math.max(0, ball.extras - ball.penaltyRuns);
    parts.push(
      `Wide · ${ball.penaltyRuns} penalty${runningRuns > 0 ? ` + ${runningRuns} run${runningRuns === 1 ? '' : 's'}` : ''} = ${ball.totalRuns} total`,
    );
  } else if (ball.extrasType === 'bye' || ball.extrasType === 'leg_bye') {
    parts.push(`${ball.extrasType.replace('_', ' ')} · ${ball.extras} ${ball.extras === 1 ? 'run' : 'runs'}`);
  } else if (ball.extrasType === 'penalty') {
    parts.push(`Penalty · ${ball.extras} ${ball.extras === 1 ? 'run' : 'runs'}`);
  } else if (ball.boundary === 6) {
    parts.push('Six off the bat');
  } else if (ball.boundary === 4) {
    parts.push('Four to the boundary');
  } else if (ball.totalRuns === 0 && !ball.isWicket) {
    parts.push('Dot ball · 0 runs');
  } else if (!ball.isWicket) {
    parts.push(`${ball.runsOffBat} ${ball.runsOffBat === 1 ? 'run' : 'runs'} off bat`);
  }
  if (ball.isFreeHit) {
    parts.push('Free hit');
  }
  return parts.join(' · ');
}

function formatCompactOutcome(ball: PublicBall): string {
  if (ball.isWicket) return 'W';
  if (ball.extrasType === 'no_ball') return ball.runsOffBat > 0 ? `NB+${ball.runsOffBat}` : 'NB';
  if (ball.extrasType === 'wide') return ball.totalRuns > 1 ? `Wd+${ball.totalRuns - 1}` : 'Wd';
  if (ball.extrasType === 'bye') return `B${ball.totalRuns}`;
  if (ball.extrasType === 'leg_bye') return `LB${ball.totalRuns}`;
  if (ball.extrasType === 'penalty') return `P${ball.extras}`;
  return String(ball.runsOffBat);
}

function renderPitchMarker(point: PitchDeliveryPoint) {
  const fill = CATEGORY_COLOR[point.category];
  return (
    <g>
      {point.isExtra && (
        <circle
          cx={point.x}
          cy={point.y}
          r={point.category === 'wicket' ? 10 : 7.5}
          fill="none"
          stroke="#f3c96b"
          strokeWidth="2"
        />
      )}
      {point.category === 'dot' && (
        <circle
          cx={point.x}
          cy={point.y}
          r="3.8"
          fill={fill}
          stroke="#0b192b"
          strokeWidth="1.2"
        />
      )}
      {point.category === 'scoring' && (
        <circle
          cx={point.x}
          cy={point.y}
          r="4.5"
          fill={fill}
          stroke="#0b192b"
          strokeWidth="1.2"
        />
      )}
      {point.category === 'four' && (
        <rect
          x={point.x - 4.4}
          y={point.y - 4.4}
          width="8.8"
          height="8.8"
          rx="1.5"
          fill={fill}
          stroke="#0b192b"
          strokeWidth="1.2"
        />
      )}
      {point.category === 'six' && (
        <path
          d={`M ${point.x} ${point.y - 5.8} L ${point.x + 5.2} ${point.y} L ${point.x} ${point.y + 5.8} L ${point.x - 5.2} ${point.y} Z`}
          fill={fill}
          stroke="#0b192b"
          strokeWidth="1.2"
        />
      )}
      {point.category === 'wicket' && (
        <g>
          <circle
            cx={point.x}
            cy={point.y}
            r="7.4"
            fill="#ff6b6b"
            stroke="#0b192b"
            strokeWidth="1.5"
          />
          <text
            x={point.x}
            y={point.y + 3.2}
            textAnchor="middle"
            fontSize="9.5"
            fontWeight="800"
            fill="#0b192b"
          >
            W
          </text>
        </g>
      )}
    </g>
  );
}

export function PitchMapPanel({
  history,
  liveDeliveries,
  lastAnimatedSeq,
  playerNamesById,
  currentInningsNumber,
  currentBattingTeam,
  completedInnings,
  currentInnings,
  isActive,
  visibleSeq,
  scorecardLatestSeq,
}: PitchMapPanelProps) {
  const svgTitleId = useId();
  const svgDescId = useId();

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
      ].sort((a, b) => a - b) as (1 | 2)[],
    [currentInningsNumber, inningsDetails],
  );

  const initialInnings =
    currentInningsNumber ?? currentInnings?.inningsNumber ?? availableInnings.at(-1) ?? 1;
  const [inningsChoice, setSelectedInnings] = useState<1 | 2 | null>(null);
  const selectedInnings = inningsChoice ?? initialInnings;

  const [selectedBowlerId, setSelectedBowlerId] = useState<string | null>(null);
  const [lengthFilter, setLengthFilter] = useState<PitchLengthFilter>('all');
  const [outcomeFilter, setOutcomeFilter] = useState<PitchOutcomeFilter>('all');
  const [hoveredLength, setHoveredLength] = useState<DeliveryLength | null>(null);
  const [selectedSeq, setSelectedSeq] = useState<number | null>(null);
  const [previewSeq, setPreviewSeq] = useState<number | null>(null);
  const [animationSeq, setAnimationSeq] = useState<number | null>(null);
  const [selectionAnnouncement, setSelectionAnnouncement] = useState('');
  const lastAnimationObservedRef = useRef(lastAnimatedSeq);
  const selectionAfterFilterChangeRef = useRef<number | null>(null);
  const filterKey = `${selectedInnings}:${selectedBowlerId ?? '*'}:${lengthFilter}:${outcomeFilter}`;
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
    if (ball && isEligiblePitchDelivery(ball)) {
      setAnimationSeq(lastAnimatedSeq);
    }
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
        setHoveredLength(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isActive]);

  const inningsBalls = useMemo(
    () => history.balls.filter((ball) => ball.innings === selectedInnings),
    [history.balls, selectedInnings],
  );

  const selectedInningsScorecard = useMemo(
    () =>
      currentInnings?.inningsNumber === selectedInnings
        ? currentInnings
        : completedInnings.find((item) => item.inningsNumber === selectedInnings),
    [completedInnings, currentInnings, selectedInnings],
  );

  const bowlerOptions = useMemo(() => {
    const ids = getInningsBowlerIds(history.balls, selectedInnings, selectedInningsScorecard);
    const byBowler = new Map<string, PublicBall[]>();
    for (const ball of inningsBalls) {
      const list = byBowler.get(ball.bowlerId) ?? [];
      list.push(ball);
      byBowler.set(ball.bowlerId, list);
    }
    return [
      { id: '', label: 'All bowlers', detail: `${inningsBalls.length} balls` },
      ...ids.map((id) => {
        const label = playerNamesById.get(id) ?? id;
        const summary = summarizePitchDeliveries(byBowler.get(id) ?? []);
        const detail =
          summary.legalBalls > 0
            ? `${summary.legalBalls}b · ${summary.wickets}/${summary.runsConceded}`
            : `${summary.deliveries}d · ${summary.wickets}/${summary.runsConceded}`;
        return {
          id,
          label,
          badge: label
            .split(' ')
            .map((word) => word[0])
            .join('')
            .slice(0, 2),
          detail,
        };
      }),
    ];
  }, [history.balls, inningsBalls, playerNamesById, selectedInnings, selectedInningsScorecard]);

  // Clear incompatible bowler if innings changed or cycle rolled over
  useEffect(() => {
    if (selectedBowlerId && !bowlerOptions.some((opt) => opt.id === selectedBowlerId)) {
      setSelectedBowlerId(null);
      setSelectedSeq(null);
    }
  }, [bowlerOptions, selectedBowlerId]);

  const filteredDeliveries = useMemo(
    () =>
      filterPitchDeliveries(
        history.balls,
        selectedInnings,
        selectedBowlerId,
        lengthFilter,
        outcomeFilter,
      ),
    [history.balls, lengthFilter, outcomeFilter, selectedBowlerId, selectedInnings],
  );

  const visiblePoints = useMemo(
    () => mapPitchDeliveries(filteredDeliveries),
    [filteredDeliveries],
  );
  const visibleTotals = useMemo(
    () => summarizePitchDeliveries(filteredDeliveries),
    [filteredDeliveries],
  );
  const emptyState = getPitchEmptyState(
    inningsBalls.length,
    filteredDeliveries.length,
    visiblePoints.length,
  );

  // Length counts computed after innings/bowler/outcome filters, before length filter
  const lengthScopeBalls = useMemo(
    () =>
      filterPitchDeliveries(
        history.balls,
        selectedInnings,
        selectedBowlerId,
        'all',
        outcomeFilter,
      ),
    [history.balls, outcomeFilter, selectedBowlerId, selectedInnings],
  );
  const lengthSummaries = useMemo(
    () => summarizePitchLengths(lengthScopeBalls),
    [lengthScopeBalls],
  );
  const dominantLengths = useMemo(
    () => getDominantPitchLengths(lengthSummaries),
    [lengthSummaries],
  );

  // Outcome counts computed after innings/bowler/length filters, before outcome filter
  const outcomeCounts = useMemo(() => {
    const scope = filterPitchDeliveries(
      history.balls,
      selectedInnings,
      selectedBowlerId,
      lengthFilter,
      'all',
    );
    return OUTCOME_OPTIONS.map((opt) => ({
      ...opt,
      count: filterPitchDeliveries(
        scope,
        selectedInnings,
        null,
        'all',
        opt.value,
      ).length,
    }));
  }, [history.balls, lengthFilter, selectedBowlerId, selectedInnings]);

  const selectedPoint = visiblePoints.find((p) => p.ball.seq === selectedSeq) ?? null;
  const previewPoint = visiblePoints.find((p) => p.ball.seq === previewSeq) ?? null;
  const latestPoint = visiblePoints.at(-1) ?? null;
  const displayedPoint = previewPoint ?? selectedPoint ?? latestPoint;
  const displayedSeq = displayedPoint?.ball.seq ?? null;

  // Ordered points for draw order: non-selected first, selected last so focus ring & crosshairs sit on top
  const orderedDrawPoints = useMemo(() => {
    if (displayedSeq === null) return visiblePoints;
    return [
      ...visiblePoints.filter((p) => p.ball.seq !== displayedSeq),
      ...visiblePoints.filter((p) => p.ball.seq === displayedSeq),
    ];
  }, [displayedSeq, visiblePoints]);

  const deliveryOptions = useMemo(
    () => [
      {
        id: '',
        label: latestPoint ? `Latest · ${latestPoint.ball.label}` : 'No deliveries',
        detail: latestPoint ? `#${latestPoint.ball.seq}` : '',
      },
      ...visiblePoints
        .slice()
        .reverse()
        .map(({ ball }) => ({
          id: String(ball.seq),
          label: `${ball.label} · ${formatCompactOutcome(ball)}`,
          detail: `#${ball.seq}`,
          accessibleLabel: `${ball.label}, ${describePitchOutcome(ball)}, sequence ${ball.seq}`,
        })),
    ],
    [latestPoint, visiblePoints],
  );

  const selectedBowlerName = selectedBowlerId
    ? (playerNamesById.get(selectedBowlerId) ?? selectedBowlerId)
    : null;

  const selectedInningsIsCompleted = completedInnings.some(
    (innings) => innings.inningsNumber === selectedInnings,
  );
  const canCompareScorecard =
    selectedBowlerId !== null &&
    lengthFilter === 'all' &&
    outcomeFilter === 'all' &&
    isPitchScorecardCurrentForHistory({
      inningsCompleted: selectedInningsIsCompleted,
      historyComplete: history.complete,
      historyHighWaterSeq: history.highWaterSeq,
      visibleSeq,
      scorecardLatestSeq,
    });
  const scorecardBowler = canCompareScorecard
    ? selectedInningsScorecard?.bowlingScorecard.find((b) => b.playerId === selectedBowlerId)
    : undefined;
  const reconciliationMatches = scorecardBowler
    ? scorecardBowler.runsConceded === visibleTotals.runsConceded &&
      scorecardBowler.wickets === visibleTotals.wickets
    : true;

  const activeLengthHighlight = hoveredLength ?? (lengthFilter === 'all' ? null : lengthFilter);
  const maxBandCount = Math.max(1, ...lengthSummaries.map((s) => s.count));

  const currentPointIndex = selectedPoint
    ? visiblePoints.findIndex((p) => p.ball.seq === selectedPoint.ball.seq)
    : visiblePoints.length - 1;

  const pinSeq = (seq: number | null, announceText?: string) => {
    setSelectedSeq(seq);
    setPreviewSeq(null);
    if (announceText) setSelectionAnnouncement(announceText);
  };

  const moveDelivery = (delta: -1 | 1) => {
    const next = getAdjacentPitchDelivery(visiblePoints, selectedPoint?.ball.seq ?? null, delta);
    if (!next) return;
    pinSeq(next.ball.seq, `Pinned ${next.ball.label}, ${describePitchOutcome(next.ball)}`);
  };

  const resetFilters = () => {
    setSelectedInnings(null);
    setSelectedBowlerId(null);
    setLengthFilter('all');
    setOutcomeFilter('all');
    setHoveredLength(null);
    setSelectedSeq(null);
    setPreviewSeq(null);
    setSelectionAnnouncement('Filters reset');
  };

  const handleBandKeyDown = (event: KeyboardEvent<SVGGElement>, length: DeliveryLength) => {
    if (event.key !== 'Enter' && event.key !== ' ') return;
    event.preventDefault();
    setLengthFilter((current) => (current === length ? 'all' : length));
    setHoveredLength(null);
  };

  return (
    <div className="space-y-3 sm:space-y-4">
      <span className="sr-only" role="status" aria-live="polite">
        {selectionAnnouncement}
      </span>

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
                    setSelectedBowlerId(null);
                    setSelectedSeq(null);
                    setPreviewSeq(null);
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
            label="Bowler"
            value={selectedBowlerId ?? ''}
            options={bowlerOptions}
            icon={<UsersRound size={16} />}
            onChange={(id) => {
              setSelectedBowlerId(id || null);
              setSelectedSeq(null);
              setPreviewSeq(null);
            }}
          />
        </div>

        <button
          type="button"
          onClick={resetFilters}
          aria-label="Reset pitch filters"
          title="Reset filters"
          className="ml-auto flex min-h-11 min-w-11 shrink-0 items-center justify-center gap-2 rounded-xl text-xs font-semibold text-[var(--text-secondary)] hover:bg-[var(--surface-hover)] hover:text-[var(--primary)] sm:px-3"
        >
          <RotateCcw aria-hidden="true" size={16} />
          <span className="hidden sm:inline">Reset filters</span>
        </button>
      </div>

      {(!history.loading || history.loaded) && (
        <div className="grid min-w-0 gap-3 lg:grid-cols-[minmax(0,2fr)_minmax(285px,1fr)]">
          <div className="flex min-w-0 flex-col justify-between overflow-hidden rounded-2xl border border-[#243d54] bg-[#0b192b] text-white">
            <div className="flex flex-wrap items-center justify-between gap-1 border-b border-white/10 px-3 py-2.5 sm:px-5">
              <span className="text-[14px] font-semibold">
                {selectedBowlerName ??
                  (selectedInningsScorecard ? `${selectedInningsScorecard.bowlingTeam} bowling` : `Innings ${selectedInnings}`)}
                {lengthFilter !== 'all' && (
                  <span className="text-[#bcf463]"> · {getPitchLengthLabel(lengthFilter)}</span>
                )}
              </span>
              <span className="text-[12px] tabular-nums text-slate-300">
                {history.refreshing
                  ? 'Catching up…'
                  : !history.complete
                    ? 'Partial history'
                    : `${visiblePoints.length} mapped of ${filteredDeliveries.length} deliveries`}
              </span>
            </div>

            <div
              role="group"
              aria-label="Delivery length"
              className="flex items-center justify-between gap-0.5 px-1.5 py-2 sm:gap-1 sm:px-3"
            >
              {LENGTH_OPTIONS.map(({ value, label, short }) => {
                const count =
                  value === 'all'
                    ? lengthScopeBalls.length
                    : (lengthSummaries.find((s) => s.length === value)?.count ?? 0);
                return (
                  <button
                    key={value}
                    type="button"
                    aria-label={`${label} length, ${count} ${count === 1 ? 'delivery' : 'deliveries'}`}
                    aria-pressed={lengthFilter === value}
                    onClick={() =>
                      setLengthFilter((current) => (current === value ? 'all' : value))
                    }
                    className="flex min-h-11 flex-1 flex-col items-center justify-center gap-0.5 rounded-[10px] text-[12px] font-semibold text-slate-200 hover:bg-white/10 aria-pressed:bg-[#c5f64a] aria-pressed:text-[#0b192b] sm:gap-1 xl:flex-row xl:gap-2"
                  >
                    <span>
                      <span className="sm:hidden">{short}</span>
                      <span className="hidden sm:inline">{label}</span>
                    </span>
                    <span className="text-[11px] font-medium tabular-nums opacity-80">{count}</span>
                  </button>
                );
              })}
            </div>

            <svg
              viewBox={`0 0 ${PITCH_SVG_WIDTH} ${PITCH_SVG_HEIGHT}`}
              role="group"
              aria-labelledby={`${svgTitleId} ${svgDescId}`}
              className="mx-auto block max-h-[620px] w-full flex-1 touch-manipulation"
              style={{ background: 'radial-gradient(ellipse at 45% 50%, #143642, #0b192b 76%)' }}
            >
              <title id={svgTitleId}>Simulated cricket pitch map</title>
              <desc id={svgDescId}>
                {`${visiblePoints.length} mapped deliveries while batting team is ${inningsDetails.get(selectedInnings) ?? `innings ${selectedInnings}`}. Enlarged landing zone from 0 to 11.4 metres from the batter stumps at the bottom, with lateral offset from -1.2 to +1.2 metres. Use the length buttons and delivery selector for equivalent details.`}
              </desc>
              <defs>
                <linearGradient id={`${svgTitleId}-clay`} x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="#b58a54" />
                  <stop offset="50%" stopColor="#c79c65" />
                  <stop offset="100%" stopColor="#b88d57" />
                </linearGradient>
                <pattern
                  id={`${svgTitleId}-grain`}
                  width="12"
                  height="12"
                  patternUnits="userSpaceOnUse"
                >
                  <circle cx="2" cy="3" r="0.6" fill="#0b192b" fillOpacity="0.08" />
                  <circle cx="8" cy="9" r="0.5" fill="#fff7e2" fillOpacity="0.08" />
                </pattern>
              </defs>

              {/* Turf apron */}
              <rect
                x={PITCH_PLOT_LEFT - 14}
                y={PITCH_PLOT_TOP - 10}
                width={PITCH_PLOT_RIGHT - PITCH_PLOT_LEFT + 28}
                height={PITCH_PLOT_BOTTOM - PITCH_PLOT_TOP + 34}
                rx="14"
                fill="#13453d"
                stroke="#2e6a61"
                strokeWidth="1.2"
              />

              {/* Clay pitch strip */}
              <rect
                x={PITCH_PLOT_LEFT}
                y={PITCH_PLOT_TOP}
                width={PITCH_PLOT_RIGHT - PITCH_PLOT_LEFT}
                height={PITCH_PLOT_BOTTOM - PITCH_PLOT_TOP}
                rx="8"
                fill={`url(#${svgTitleId}-clay)`}
                stroke="#ebd3a6"
                strokeOpacity="0.65"
                strokeWidth="1.2"
              />
              <rect
                x={PITCH_PLOT_LEFT}
                y={PITCH_PLOT_TOP}
                width={PITCH_PLOT_RIGHT - PITCH_PLOT_LEFT}
                height={PITCH_PLOT_BOTTOM - PITCH_PLOT_TOP}
                rx="8"
                fill={`url(#${svgTitleId}-grain)`}
                pointerEvents="none"
              />

              {/* Interactive horizontal length bands + margin bars */}
              {PITCH_LENGTH_BANDS.map((band, idx) => {
                const bounds = getPitchBandBounds(band.minMetres, band.maxMetres);
                const summary = lengthSummaries.find((s) => s.length === band.id)!;
                const active = activeLengthHighlight === band.id;
                const pressed = lengthFilter === band.id;
                const barWidth = Math.round((summary.count / maxBandCount) * 86);
                const bandTint = idx % 2 === 0 ? 'rgba(11,25,43,0.12)' : 'rgba(255,255,255,0.06)';
                return (
                  <g
                    key={band.id}
                    role="button"
                    tabIndex={0}
                    aria-pressed={pressed}
                    aria-label={`${pressed ? 'Clear' : 'Filter'} ${band.label} (${band.rangeLabel}), ${summary.count} deliveries`}
                    className="cursor-pointer focus-visible:outline-none"
                    onMouseEnter={() => setHoveredLength(band.id)}
                    onMouseLeave={() => setHoveredLength(null)}
                    onFocus={() => setHoveredLength(band.id)}
                    onBlur={() => setHoveredLength(null)}
                    onClick={() => {
                      setLengthFilter((current) => (current === band.id ? 'all' : band.id));
                      setHoveredLength(null);
                    }}
                    onKeyDown={(event) => handleBandKeyDown(event, band.id)}
                  >
                    <rect
                      x={PITCH_PLOT_LEFT}
                      y={bounds.yTop}
                      width={PITCH_PLOT_RIGHT - PITCH_PLOT_LEFT}
                      height={bounds.height}
                      fill={active ? 'rgba(197, 246, 74, 0.16)' : bandTint}
                      stroke={active ? '#c5f64a' : 'rgba(255,255,255,0.18)'}
                      strokeWidth={active ? 1.5 : 0.75}
                      strokeDasharray={active ? undefined : '4 4'}
                    />
                    {/* Left margin label */}
                    <text
                      x={PITCH_PLOT_LEFT - 10}
                      y={bounds.yTop + bounds.height / 2 - 4}
                      textAnchor="end"
                      fontSize="20"
                      fontWeight="700"
                      fill={active ? '#c5f64a' : '#e2edf8'}
                    >
                      {band.label}
                    </text>
                    <text
                      x={PITCH_PLOT_LEFT - 10}
                      y={bounds.yTop + bounds.height / 2 + 15}
                      textAnchor="end"
                      fontSize="13"
                      fill="#94a9c0"
                    >
                      {band.rangeLabel}
                    </text>

                    {/* Right margin distribution bar + count */}
                    <rect
                      x={PITCH_PLOT_RIGHT + 14}
                      y={bounds.yTop + bounds.height / 2 - 7}
                      width="86"
                      height="14"
                      rx="7"
                      fill="rgba(255,255,255,0.08)"
                    />
                    {summary.count > 0 && (
                      <rect
                        x={PITCH_PLOT_RIGHT + 14}
                        y={bounds.yTop + bounds.height / 2 - 7}
                        width={Math.max(6, barWidth)}
                        height="14"
                        rx="7"
                        fill={active ? '#c5f64a' : '#6fa0ff'}
                      />
                    )}
                    <text
                      x={PITCH_PLOT_RIGHT + 99}
                      y={bounds.yTop + bounds.height / 2 + 4}
                      fontSize="19"
                      fontWeight="700"
                      fill={active ? '#c5f64a' : '#deebf6'}
                    >
                      {summary.count}
                    </text>
                  </g>
                );
              })}

              {/* Dashed middle stump line */}
              <line
                x1={PITCH_CENTER_X}
                y1={PITCH_PLOT_TOP}
                x2={PITCH_CENTER_X}
                y2={PITCH_PLOT_BOTTOM}
                stroke="#fff7e2"
                strokeOpacity="0.42"
                strokeWidth="1.2"
                strokeDasharray="5 5"
                pointerEvents="none"
              />

              {/* Popping crease & bowling crease at batter's end */}
              <line
                x1={PITCH_PLOT_LEFT - 10}
                y1={PITCH_PLOT_BOTTOM - 52}
                x2={PITCH_PLOT_RIGHT + 10}
                y2={PITCH_PLOT_BOTTOM - 52}
                stroke="#ffffff"
                strokeOpacity="0.82"
                strokeWidth="2"
                pointerEvents="none"
              />
              <line
                x1={PITCH_PLOT_LEFT}
                y1={PITCH_PLOT_BOTTOM}
                x2={PITCH_PLOT_RIGHT}
                y2={PITCH_PLOT_BOTTOM}
                stroke="#ffffff"
                strokeOpacity="0.88"
                strokeWidth="2.2"
                pointerEvents="none"
              />

              {/* Three stumps at batter's end (pitchY = 0) */}
              {[-18, 0, 18].map((dx) => (
                <rect
                  key={dx}
                  x={PITCH_CENTER_X + dx - 2.2}
                  y={PITCH_PLOT_BOTTOM - 16}
                  width="4.4"
                  height="18"
                  rx="1.5"
                  fill="#fff7e2"
                  stroke="#0b192b"
                  strokeWidth="1"
                  pointerEvents="none"
                />
              ))}

              {/* Orientation labels */}
              <text
                x={PITCH_PLOT_LEFT + 8}
                y={PITCH_PLOT_TOP - 16}
                fontSize="18"
                fontWeight="700"
                letterSpacing="0.06em"
                fill="#9ec3e6"
              >
                LEG SIDE
              </text>
              <text
                x={PITCH_CENTER_X}
                y={PITCH_PLOT_TOP - 16}
                textAnchor="middle"
                fontSize="18"
                fontWeight="700"
                letterSpacing="0.06em"
                fill="#deebf6"
              >
                MIDDLE
              </text>
              <text
                x={PITCH_PLOT_RIGHT - 8}
                y={PITCH_PLOT_TOP - 16}
                textAnchor="end"
                fontSize="18"
                fontWeight="700"
                letterSpacing="0.06em"
                fill="#9ec3e6"
              >
                OFF SIDE
              </text>
              <text
                x={PITCH_CENTER_X}
                y={PITCH_PLOT_BOTTOM + 24}
                textAnchor="middle"
                fontSize="17"
                fill="#9fb3c8"
              >
                Stumps · 0 m  /  Lateral scale ±1.2 m
              </text>

              {/* Plotted delivery dots (selected drawn last) */}
              {orderedDrawPoints.map((point) => {
                const isSelected = displayedSeq === point.ball.seq;
                const isLengthDimmed =
                  activeLengthHighlight !== null &&
                  point.length !== activeLengthHighlight &&
                  !isSelected;
                const isLiveAnimated = animationSeq === point.ball.seq;
                return (
                  <g
                    key={`${point.ball.matchId}:${point.ball.cycleId}:${point.ball.seq}`}
                    opacity={isSelected ? 1 : isLengthDimmed ? 0.18 : 0.92}
                    aria-hidden="true"
                    className="cursor-pointer"
                    onClick={() => {
                      if (lengthFilter !== 'all' && lengthFilter !== point.length) {
                        selectionAfterFilterChangeRef.current = point.ball.seq;
                        setLengthFilter('all');
                      }
                      pinSeq(
                        point.ball.seq,
                        `Pinned ${point.ball.label}, ${describePitchOutcome(point.ball)}`,
                      );
                    }}
                    onPointerEnter={(event) => {
                      if (event.pointerType === 'mouse') setPreviewSeq(point.ball.seq);
                    }}
                    onMouseLeave={() => setPreviewSeq(null)}
                  >
                    {isSelected && (
                      <g pointerEvents="none">
                        <line
                          x1={point.x - 14}
                          y1={point.y}
                          x2={point.x - 7}
                          y2={point.y}
                          stroke="#ffffff"
                          strokeWidth="1.8"
                        />
                        <line
                          x1={point.x + 7}
                          y1={point.y}
                          x2={point.x + 14}
                          y2={point.y}
                          stroke="#ffffff"
                          strokeWidth="1.8"
                        />
                        <line
                          x1={point.x}
                          y1={point.y - 14}
                          x2={point.x}
                          y2={point.y - 7}
                          stroke="#ffffff"
                          strokeWidth="1.8"
                        />
                        <line
                          x1={point.x}
                          y1={point.y + 7}
                          x2={point.x}
                          y2={point.y + 14}
                          stroke="#ffffff"
                          strokeWidth="1.8"
                        />
                        <circle
                          cx={point.x}
                          cy={point.y}
                          r="10.5"
                          fill="none"
                          stroke="#c5f64a"
                          strokeWidth="2.2"
                        />
                      </g>
                    )}
                    {isLiveAnimated && (
                      <circle
                        cx={point.x}
                        cy={point.y}
                        r="11"
                        fill="none"
                        stroke="#c5f64a"
                        strokeWidth="2"
                        className="pitch-new-ball"
                        onAnimationEnd={() => {
                          setAnimationSeq((current) =>
                            current === point.ball.seq ? null : current,
                          );
                        }}
                      />
                    )}
                    {renderPitchMarker(point)}
                    <circle cx={point.x} cy={point.y} r="13" fill="transparent" />
                  </g>
                );
              })}
            </svg>

            {/* Outcome legend & second filter */}
            <div
              role="group"
              aria-label="Delivery outcome"
              className="flex flex-wrap items-center justify-between gap-1 border-t border-white/10 px-2 py-2 sm:px-3"
            >
              {outcomeCounts.map(({ value, label, short, color, shape, count }) => (
                <button
                  key={value}
                  type="button"
                  aria-label={`${label}, ${count} ${count === 1 ? 'delivery' : 'deliveries'}`}
                  aria-pressed={outcomeFilter === value}
                  onClick={() =>
                    setOutcomeFilter((current) => (current === value ? 'all' : value))
                  }
                  className="flex min-h-11 flex-1 items-center justify-center gap-1 whitespace-nowrap rounded-[10px] px-2 text-[11.5px] font-semibold text-slate-200 hover:bg-white/10 aria-pressed:bg-[#c5f64a] aria-pressed:text-[#0b192b]"
                >
                  {shape !== 'none' && (
                    <i
                      aria-hidden="true"
                      className={`inline-block size-2.5 shrink-0 ${
                        shape === 'dot' || shape === 'scoring'
                          ? 'rounded-full'
                          : shape === 'four'
                            ? 'rounded-[2px]'
                            : shape === 'six'
                              ? 'rotate-45'
                              : shape === 'extra'
                                ? 'rounded-full border-2 bg-transparent'
                                : 'rounded-full'
                      }`}
                      style={
                        shape === 'extra'
                          ? { borderColor: outcomeFilter === value ? '#0b192b' : color }
                          : { background: outcomeFilter === value ? '#0b192b' : color }
                      }
                    />
                  )}
                  <span className="sm:hidden">{short}</span>
                  <span className="hidden sm:inline">{label}</span>
                  <span className="tabular-nums opacity-80">{count}</span>
                </button>
              ))}
            </div>
            <p className="px-3 pb-2 text-center text-[10px] text-slate-300">
              Outcome counts are per delivery; wickets, boundaries and extras can overlap.
            </p>

            {emptyState !== 'has-mapped-deliveries' && (
              <p
                role="status"
                className="border-t border-white/10 px-3 py-3 text-center text-[12px] text-white sm:px-4"
              >
                {emptyState === 'no-deliveries'
                  ? 'No deliveries recorded in the available history for this innings.'
                  : emptyState === 'no-filter-matches'
                    ? 'No deliveries match the selected bowler, length, or outcome filters.'
                    : 'Deliveries are available, but none have valid pitch-landing coordinates.'}
              </p>
            )}
          </div>

          <aside className="min-w-0 rounded-2xl border border-[var(--border)] bg-[var(--surface)]">
            <div className="border-b border-[var(--border)] p-3 sm:p-4">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-sm font-bold text-[var(--text-primary)]">
                  {previewPoint
                    ? 'Delivery preview'
                    : selectedPoint
                      ? 'Pinned delivery'
                      : 'Latest delivery'}
                </h3>
                <button
                  type="button"
                  disabled={!selectedPoint}
                  onClick={() => pinSeq(null, 'Following latest delivery')}
                  className="min-h-11 rounded-[8px] px-2 text-[11px] font-semibold text-[var(--primary)] hover:bg-[var(--primary-soft)] disabled:cursor-default disabled:text-[var(--text-secondary)]"
                >
                  {selectedPoint ? 'Follow latest' : 'Following latest'}
                </button>
              </div>

              {displayedPoint ? (
                <div className="space-y-3">
                  <div className="flex items-center gap-3">
                    <span
                      role="img"
                      className="grid size-11 shrink-0 place-items-center rounded-full bg-[#10253c] font-display text-lg font-bold"
                      style={{ color: CATEGORY_COLOR[displayedPoint.category] }}
                      aria-label={describePitchOutcome(displayedPoint.ball)}
                    >
                      {formatCompactOutcome(displayedPoint.ball)}
                    </span>
                    <div className="min-w-0">
                      <p className="truncate text-sm font-semibold text-[var(--text-primary)]">
                        {playerNamesById.get(displayedPoint.ball.bowlerId) ??
                          displayedPoint.ball.bowlerId}{' '}
                        to{' '}
                        {playerNamesById.get(displayedPoint.ball.batterId) ??
                          displayedPoint.ball.batterId}
                      </p>
                      <p className="text-xs tabular-nums text-[var(--text-secondary)]">
                        {displayedPoint.ball.label} · Seq {displayedPoint.ball.seq} · Score{' '}
                        {displayedPoint.ball.scoreAfter.runs}/{displayedPoint.ball.scoreAfter.wickets}{' '}
                        ({displayedPoint.ball.scoreAfter.overs})
                      </p>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1 rounded-xl bg-[var(--surface-muted)] px-3 py-2.5 text-xs text-[var(--text-secondary)]">
                    <Gauge aria-hidden="true" size={16} className="text-[var(--primary)]" />
                    <strong className="font-semibold text-[var(--text-primary)]">
                      {getPitchLengthLabel(displayedPoint.length)}
                    </strong>
                    <span>
                      {displayedPoint.speedKmh !== null
                        ? `· ${displayedPoint.speedKmh.toFixed(1)} km/h`
                        : '· Speed —'}
                    </span>
                    <span className="ml-auto tabular-nums">
                      {displayedPoint.pitchY.toFixed(2)} m ·{' '}
                      {formatPitchLateralOffset(displayedPoint.pitchX)}
                    </span>
                  </div>

                  <p className="text-xs text-[var(--text-secondary)]">
                    {describePitchOutcome(displayedPoint.ball)}
                  </p>
                </div>
              ) : (
                <p className="mt-2 text-xs text-[var(--text-secondary)]">
                  No mapped deliveries in this selection.
                </p>
              )}

              <div className="mt-4 grid grid-cols-[44px_minmax(0,1fr)_44px] gap-1.5">
                <button
                  type="button"
                  aria-label="Previous delivery"
                  disabled={currentPointIndex <= 0}
                  onClick={() => moveDelivery(-1)}
                  className="grid size-11 place-items-center rounded-xl border border-[var(--border)] text-[var(--text-primary)] hover:bg-[var(--surface-hover)] disabled:opacity-40"
                >
                  <ChevronLeft size={18} aria-hidden="true" />
                </button>
                <AnalyticsPicker
                  label="Delivery"
                  align="center"
                  icon={<ListFilter size={16} />}
                  value={selectedPoint ? String(selectedPoint.ball.seq) : ''}
                  options={deliveryOptions}
                  onChange={(id) =>
                    pinSeq(
                      id ? Number(id) : null,
                      id ? `Pinned delivery sequence ${id}` : 'Following latest delivery',
                    )
                  }
                />
                <button
                  type="button"
                  aria-label="Next delivery"
                  disabled={currentPointIndex < 0 || currentPointIndex >= visiblePoints.length - 1}
                  onClick={() => moveDelivery(1)}
                  className="grid size-11 place-items-center rounded-xl border border-[var(--border)] text-[var(--text-primary)] hover:bg-[var(--surface-hover)] disabled:opacity-40"
                >
                  <ChevronRight size={18} aria-hidden="true" />
                </button>
              </div>
            </div>

            <div className="border-b border-[var(--border)] p-3 sm:p-4">
              <div className="grid grid-cols-2 gap-2">
                <Metric
                  label="Deliveries"
                  value={`${visibleTotals.deliveries} (${visibleTotals.legalBalls} legal)`}
                />
                <Metric
                  label="Conceded"
                  value={`${visibleTotals.runsConceded} · Econ ${visibleTotals.economy !== null ? visibleTotals.economy.toFixed(2) : '—'}`}
                />
                <Metric
                  label="Wickets · Dots"
                  value={`${visibleTotals.wickets} · ${visibleTotals.dots}`}
                />
                <Metric
                  label="Avg · Fastest"
                  value={
                    visibleTotals.avgSpeedKmh !== null && visibleTotals.fastestSpeedKmh !== null
                      ? `${visibleTotals.avgSpeedKmh.toFixed(1)} · ${visibleTotals.fastestSpeedKmh.toFixed(1)} km/h`
                      : '—'
                  }
                />
              </div>
              <p className="mt-2 text-[11px] leading-relaxed text-[var(--text-secondary)]">
                  Dot = legal 0-run ball (includes 0-run wickets). Byes, leg-byes and penalty runs
                  are excluded from runs conceded; wides and no-balls are charged.
              </p>
              {canCompareScorecard && scorecardBowler && (
                <p
                  className={`mt-1.5 text-[11px] font-semibold ${
                    reconciliationMatches ? 'text-[var(--success)]' : 'text-[var(--danger)]'
                  }`}
                >
                  {reconciliationMatches
                    ? `Matches scorecard: ${scorecardBowler.wickets}/${scorecardBowler.runsConceded} (${scorecardBowler.overs} ov)`
                    : `Scorecard mismatch: map ${visibleTotals.wickets}/${visibleTotals.runsConceded}; card ${scorecardBowler.wickets}/${scorecardBowler.runsConceded}`}
                </p>
              )}
            </div>

            <div className="p-3 sm:p-4">
              <div className="flex items-baseline justify-between gap-2">
                <h3 className="text-sm font-bold text-[var(--text-primary)]">Length breakdown</h3>
                <span className="text-[11px] text-[var(--text-muted)]">
                  {dominantLengths.length === 1
                    ? `Most: ${getPitchLengthLabel(dominantLengths[0]!)} (${lengthSummaries.find((s) => s.length === dominantLengths[0])?.count}/${lengthScopeBalls.length})`
                    : dominantLengths.length > 1
                      ? `Tied: ${dominantLengths.map(getPitchLengthLabel).join(' & ')}`
                      : 'No data'}
                </span>
              </div>
              <div className="mt-3 space-y-1">
                {lengthSummaries.map((summary) => {
                  const active = lengthFilter === summary.length;
                  const pct =
                    lengthScopeBalls.length > 0
                      ? Math.round((summary.count / lengthScopeBalls.length) * 100)
                      : 0;
                  return (
                    <button
                      key={summary.length}
                      type="button"
                      aria-pressed={active}
                      onClick={() =>
                        setLengthFilter((current) =>
                          current === summary.length ? 'all' : summary.length,
                        )
                      }
                      onMouseEnter={() => setHoveredLength(summary.length)}
                      onMouseLeave={() => setHoveredLength(null)}
                      onFocus={() => setHoveredLength(summary.length)}
                      onBlur={() => setHoveredLength(null)}
                      className="grid min-h-11 w-full grid-cols-[62px_1fr_54px] items-center gap-2 rounded-lg px-2 text-left text-xs text-[var(--text-secondary)] hover:bg-[var(--surface-muted)] aria-pressed:bg-[var(--primary-soft)] aria-pressed:text-[var(--primary)]"
                    >
                      <span className="font-semibold text-[var(--text-primary)]">
                        {summary.label}
                      </span>
                      <span className="h-2 overflow-hidden rounded-full bg-[var(--surface-muted)]">
                        <span
                          className="block h-full rounded-full bg-[var(--primary)]"
                          style={{ width: `${pct}%` }}
                        />
                      </span>
                      <span className="text-right tabular-nums">
                        {summary.count} · {summary.runsConceded}r
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          </aside>
        </div>
      )}
    </div>
  );
}

function Metric({ label, value }: { readonly label: string; readonly value: string }) {
  return (
    <div className="rounded-xl bg-[var(--surface-muted)] px-3 py-2">
      <p className="text-[11px] font-medium text-[var(--text-secondary)]">{label}</p>
      <p className="mt-0.5 text-[13px] font-bold tabular-nums text-[var(--text-primary)]">
        {value}
      </p>
    </div>
  );
}

export { Target as PitchMapIcon };
