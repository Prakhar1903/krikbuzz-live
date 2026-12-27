import { useViewingPreference } from '../../hooks/useViewingPreference';
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowUp,
  ChevronDown,
  ChevronUp,
  MessageCircle,
  RefreshCw,
  Sparkles,
} from 'lucide-react';
import type { MatchStatus } from '@krikbuzz/shared';
import type {
  CompletedInningsView,
  ConnectionStatus,
  PublicBall,
} from '../../types/liveMatch';
import {
  buildCompletedOverSummaryMap,
  formatFactualCommentary,
  getDeliveryMarker,
  type DeliveryTone,
} from '../../utils/deliveryFormat';

import { fetchCycleBallsPage } from '../../services/matches';
import { loadCycleBallPages, mergeCycleBalls } from '../../utils/wagonWheel';

const PAGE_SIZE = 20;

export interface CommentaryFeedProps {
  readonly matchId: string;
  readonly cycleId: string | null;
  readonly deliveriesOldestFirst: readonly PublicBall[];
  readonly playerNamesById: ReadonlyMap<string, string>;
  readonly battingTeamByInnings: ReadonlyMap<1 | 2, string>;
  readonly firstInningsSummary?: CompletedInningsView | null;
  readonly lastAnimatedSeq?: number | null;
  readonly connectionStatus?: ConnectionStatus;
  readonly matchStatus?: MatchStatus;
  readonly hasVerifiedAiCommentary?: boolean;
  readonly commentaryDegraded?: boolean;
  readonly onRetryCommentary?: () => void;
  readonly onReactInChat?: (ball: PublicBall) => void;
}

const BADGE_CLASSES: Record<DeliveryTone, string> = {
  dot: 'border border-[var(--border-strong)] bg-[var(--surface-muted)] text-[var(--text-secondary)]',
  run: 'border border-[var(--border)] bg-[var(--surface-hover)] text-[var(--text-primary)]',
  four: 'bg-[#155EEF] text-white shadow-xs',
  six: 'bg-violet-600 text-white shadow-xs',
  wicket: 'bg-[var(--danger)] text-white shadow-xs',
  extra: 'bg-amber-500 text-slate-950',
  bye: 'border border-cyan-500/40 bg-cyan-500/15 text-cyan-700 dark:text-cyan-300',
};

const ROW_TINT_CLASSES: Partial<Record<DeliveryTone, string>> = {
  four: 'bg-sky-500/[0.06] border-l-2 border-l-[#155EEF] pl-2.5 sm:pl-3 -ml-2.5 sm:-ml-3 rounded-r-[10px]',
  six: 'bg-violet-500/[0.08] border-l-2 border-l-violet-500 pl-2.5 sm:pl-3 -ml-2.5 sm:-ml-3 rounded-r-[10px]',
  wicket: 'bg-rose-500/[0.08] border-l-2 border-l-[var(--danger)] pl-2.5 sm:pl-3 -ml-2.5 sm:-ml-3 rounded-r-[10px]',
};

const EVENT_TAG: Record<DeliveryTone, { readonly label: string; readonly className: string } | null> = {
  dot: null,
  run: null,
  bye: null,
  extra: { label: 'EXTRA', className: 'text-amber-600 dark:text-amber-400' },
  four: { label: 'FOUR', className: 'text-[#155EEF] dark:text-[#6fa0ff]' },
  six: { label: 'SIX', className: 'text-violet-600 dark:text-violet-400' },
  wicket: { label: 'WICKET', className: 'text-[var(--danger)]' },
};

const SHOT_TYPE_LABELS: Record<string, string> = {
  defensive: 'Defensive',
  straight_drive: 'Straight drive',
  cover_drive: 'Cover drive',
  cut: 'Cut',
  pull: 'Pull',
  flick: 'Flick',
  sweep: 'Sweep',
  lofted: 'Lofted',
};

const WICKET_LABELS: Record<string, string> = {
  bowled: 'Bowled',
  caught: 'Caught',
  lbw: 'LBW',
};

export type CommentaryFilter = 'all' | 'fours' | 'sixes' | 'wickets' | 'extras' | 'key_moments';

interface FilterOption {
  readonly id: CommentaryFilter;
  readonly label: string;
  readonly emptyMessage: string;
}

const FILTER_OPTIONS: readonly FilterOption[] = [
  {
    id: 'all',
    label: 'All',
    emptyMessage: 'Waiting for the first delivery. Ball-by-ball coverage will appear here when play begins.',
  },
  { id: 'fours', label: '4s', emptyMessage: 'No fours in the loaded deliveries.' },
  { id: 'sixes', label: '6s', emptyMessage: 'No sixes in the loaded deliveries.' },
  { id: 'wickets', label: 'Wickets', emptyMessage: 'No wickets in the loaded deliveries.' },
  { id: 'extras', label: 'Extras', emptyMessage: 'No extras in the loaded deliveries.' },
  { id: 'key_moments', label: 'Key moments', emptyMessage: 'No key moments in the loaded deliveries.' },
];

export function matchesCommentaryFilter(ball: PublicBall, filter: CommentaryFilter): boolean {
  if (filter === 'fours') return ball.boundary === 4;
  if (filter === 'sixes') return ball.boundary === 6;
  if (filter === 'wickets') return ball.isWicket;
  if (filter === 'extras') return ball.extras > 0 || ball.extrasType !== null;
  if (filter === 'key_moments') return ball.boundary === 4 || ball.boundary === 6 || ball.isWicket;
  return true;
}

function SixArcMotif() {
  return (
    <svg
      width="16"
      height="10"
      viewBox="0 0 16 10"
      fill="none"
      aria-hidden="true"
      className="inline-block shrink-0 text-violet-500"
    >
      <path
        d="M1.5 8.5C4.5 1.5 11.5 1.5 14.5 8.5"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeDasharray="2 2"
      />
    </svg>
  );
}

function StumpsMotif() {
  return (
    <svg
      width="13"
      height="13"
      viewBox="0 0 14 14"
      fill="none"
      aria-hidden="true"
      className="inline-block shrink-0 text-[var(--danger)]"
    >
      <path
        d="M4 3V12M7 3V12M10 3V12M3.5 3H10.5"
        stroke="currentColor"
        strokeWidth="1.35"
        strokeLinecap="round"
      />
    </svg>
  );
}

function ConnectionPill({
  connectionStatus,
  matchStatus,
}: {
  readonly connectionStatus?: ConnectionStatus;
  readonly matchStatus?: MatchStatus;
}) {
  if (!connectionStatus) return null;

  if (connectionStatus === 'live' && matchStatus === 'live') {
    return (
      <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 text-[11px] font-semibold text-emerald-700 dark:text-emerald-300">
        <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" aria-hidden="true" />
        <span>Live</span>
      </span>
    );
  }

  if (
    connectionStatus === 'reconnecting' ||
    connectionStatus === 'synchronizing' ||
    connectionStatus === 'connecting'
  ) {
    return (
      <span className="inline-flex items-center gap-1 rounded-full border border-amber-500/30 bg-amber-500/10 px-2 py-0.5 text-[11px] font-semibold text-amber-700 dark:text-amber-300">
        <span>Reconnecting…</span>
      </span>
    );
  }

  if (connectionStatus === 'offline' || connectionStatus === 'unavailable') {
    return (
      <span className="inline-flex items-center gap-1 rounded-full border border-[var(--border-strong)] bg-[var(--surface-muted)] px-2 py-0.5 text-[11px] font-semibold text-[var(--text-muted)]">
        <span>Offline</span>
      </span>
    );
  }

  return null;
}

interface DeliveryRowProps {
  readonly ball: PublicBall;
  readonly bowlerName: string;
  readonly batterName: string;
  readonly showConnector: boolean;
  readonly isAnimated: boolean;
  readonly isExpanded: boolean;
  readonly onToggleExpand: (seq: number) => void;
  readonly onReactInChat?: (ball: PublicBall) => void;
}

const DeliveryRow = memo(function DeliveryRow({
  ball,
  bowlerName,
  batterName,
  showConnector,
  isAnimated,
  isExpanded,
  onToggleExpand,
  onReactInChat,
}: DeliveryRowProps) {
  const marker = getDeliveryMarker(ball);
  const { text, isAiGenerated } = formatFactualCommentary(ball);
  const eventTag = EVENT_TAG[marker.tone];
  const rowTint = ROW_TINT_CLASSES[marker.tone] ?? '';
  const isDot = marker.tone === 'dot';
  const enterClass = isAnimated ? 'kb-delivery-enter' : '';
  const isKeyMoment = ball.boundary === 4 || ball.boundary === 6 || ball.isWicket;
  const detailsId = `delivery-details-${ball.matchId}-${ball.seq}`;

  return (
    <div className={`flex items-stretch gap-1.5 sm:gap-3 py-2.5 ${rowTint} ${enterClass}`}>
      <div className="flex w-8 sm:w-9 shrink-0 items-start justify-end pt-1">
        <span className="text-[12px] sm:text-[12.5px] font-semibold text-[var(--text-muted)] tabular-nums">
          {ball.label}
        </span>
      </div>

      {/* Marker + vertical timeline connector */}
      <div className="flex shrink-0 flex-col items-center">
        <span
          aria-label={marker.ariaLabel}
          className={`inline-flex h-7 min-w-7 items-center justify-center rounded-full px-1.5 font-display text-[13px] font-bold tabular-nums ${BADGE_CLASSES[marker.tone]}`}
        >
          {marker.symbol}
        </span>
        {showConnector && (
          <span
            aria-hidden="true"
            className="mt-1.5 w-[1.5px] flex-1 bg-[var(--border)]"
          />
        )}
      </div>

      <div className="min-w-0 flex-1 pb-1">
        <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-0.5">
          <div className="flex flex-wrap items-center gap-1.5 sm:gap-2 min-w-0">
            {eventTag && (
              <span
                className={`inline-flex items-center gap-1 text-[11px] font-bold tracking-[0.08em] uppercase ${eventTag.className}`}
              >
                {marker.tone === 'six' && <SixArcMotif />}
                {marker.tone === 'wicket' && <StumpsMotif />}
                <span>{eventTag.label}</span>
              </span>
            )}
            <p
              className={`text-[13px] sm:text-[13.5px] font-semibold break-words ${
                isDot ? 'text-[var(--text-secondary)]' : 'text-[var(--text-primary)]'
              }`}
            >
              <span className="text-[var(--text-secondary)]">{bowlerName}</span>
              <span className="mx-1 font-normal text-[var(--text-muted)]">to</span>
              <span>{batterName}</span>
            </p>
          </div>
          <span className="text-[12px] sm:text-[12.5px] font-semibold text-[var(--text-muted)] tabular-nums shrink-0">
            {ball.scoreAfter.runs}/{ball.scoreAfter.wickets}
          </span>
        </div>

        <p
          key={isAiGenerated ? `ai-${ball.seq}` : `fact-${ball.seq}`}
          className={`mt-1 text-[14px] sm:text-[14.5px] leading-relaxed break-words ${
            isAiGenerated ? 'kb-commentary-ai-enter text-[var(--text-primary)] font-medium' : isDot ? 'text-[var(--text-muted)]' : 'text-[var(--text-secondary)]'
          }`}
        >
          {text}
        </p>

        <div className="mt-1.5 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[12px] text-[var(--text-muted)] tabular-nums">
          {isAiGenerated && (
            <span
              aria-label="AI-generated commentary based on this delivery."
              className="inline-flex items-center gap-1 rounded-full border border-[var(--primary)]/25 bg-[var(--primary-soft)] px-2 py-0.5 text-[11px] font-semibold text-[var(--primary)]"
            >
              <Sparkles size={10} aria-hidden="true" />
              <span>AI</span>
            </span>
          )}
          {ball.isFreeHit && (
            <span className="rounded bg-[var(--warning-soft)] px-1.5 py-0.5 text-[11px] font-semibold text-[var(--warning)]">
              Free Hit
            </span>
          )}
          {ball.isWicket && ball.wicketType && (
            <span className="font-medium text-[var(--danger)]">
              {WICKET_LABELS[ball.wicketType] ?? ball.wicketType}
            </span>
          )}
          {ball.tracking && (
            <span className="inline-flex items-center gap-1.5">
              <span>{ball.tracking.speedKmh.toFixed(1)} km/h</span>
              <span aria-hidden="true">•</span>
              <span className="capitalize">{ball.tracking.length}</span>
            </span>
          )}

          <div className="ml-auto flex items-center gap-2">
            {isKeyMoment && onReactInChat && (
              <button
                type="button"
                onClick={() => onReactInChat(ball)}
                aria-label={`React to delivery ${ball.label} in Fan Chat`}
                className="inline-flex items-center gap-1 rounded-[6px] min-h-9 px-1.5 py-0.5 text-[12px] font-semibold text-[var(--text-secondary)] hover:bg-[var(--surface-hover)] hover:text-[var(--primary)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--primary)]"
              >
                <MessageCircle size={12} aria-hidden="true" />
                <span>React</span>
              </button>
            )}
            <button
              type="button"
              aria-expanded={isExpanded}
              aria-controls={detailsId}
              aria-label={`${isExpanded ? 'Hide' : 'Show'} details for delivery ${ball.label}`}
              onClick={() => onToggleExpand(ball.seq)}
              className="inline-flex items-center gap-0.5 rounded-[6px] min-h-9 px-1.5 py-0.5 text-[12px] font-medium text-[var(--text-muted)] hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--primary)]"
            >
              <span>Details</span>
              {isExpanded ? (
                <ChevronUp size={13} aria-hidden="true" />
              ) : (
                <ChevronDown size={13} aria-hidden="true" />
              )}
            </button>
          </div>
        </div>

        {isExpanded && (
          <div
            id={detailsId}
            className="mt-2.5 rounded-[10px] border border-[var(--border)] bg-[var(--surface-muted)] p-3 text-[12px]"
          >
            <div className="flex items-center justify-between gap-2 pb-2 border-b border-[var(--border)]">
              <span className="font-bold tracking-[0.06em] text-[var(--text-primary)] uppercase">
                Delivery Details · {ball.label}
              </span>
              {ball.tracking && (
                <span className="text-[11px] text-[var(--text-muted)]">Simulated tracking</span>
              )}
            </div>
            <dl className="mt-2 grid grid-cols-2 gap-x-4 gap-y-1.5 sm:grid-cols-3">
              <div>
                <dt className="text-[var(--text-muted)]">Runs off bat</dt>
                <dd className="font-semibold text-[var(--text-primary)] tabular-nums">{ball.runsOffBat}</dd>
              </div>
              <div>
                <dt className="text-[var(--text-muted)]">Extras</dt>
                <dd className="font-semibold text-[var(--text-primary)] tabular-nums">
                  {ball.extras}
                  {ball.extrasType ? ` (${ball.extrasType.replace('_', '-')})` : ''}
                </dd>
              </div>
              <div>
                <dt className="text-[var(--text-muted)]">Total runs</dt>
                <dd className="font-semibold text-[var(--text-primary)] tabular-nums">{ball.totalRuns}</dd>
              </div>
              <div>
                <dt className="text-[var(--text-muted)]">Legal delivery</dt>
                <dd className="font-semibold text-[var(--text-primary)]">{ball.isLegal ? 'Yes' : 'No'}</dd>
              </div>
              <div>
                <dt className="text-[var(--text-muted)]">Score after</dt>
                <dd className="font-semibold text-[var(--text-primary)] tabular-nums">
                  {ball.scoreAfter.runs}/{ball.scoreAfter.wickets} ({ball.scoreAfter.overs} ov)
                </dd>
              </div>
              {ball.isWicket && (
                <div>
                  <dt className="text-[var(--text-muted)]">Dismissal</dt>
                  <dd className="font-semibold text-[var(--danger)]">
                    {ball.wicketType ? WICKET_LABELS[ball.wicketType] ?? ball.wicketType : 'Out'}
                  </dd>
                </div>
              )}
              {ball.tracking && (
                <>
                  <div>
                    <dt className="text-[var(--text-muted)]">Speed</dt>
                    <dd className="font-semibold text-[var(--text-primary)] tabular-nums">
                      {ball.tracking.speedKmh.toFixed(1)} km/h
                    </dd>
                  </div>
                  <div>
                    <dt className="text-[var(--text-muted)]">Length</dt>
                    <dd className="font-semibold text-[var(--text-primary)] capitalize">
                      {ball.tracking.length}
                    </dd>
                  </div>
                  {ball.tracking.shotType && (
                    <div>
                      <dt className="text-[var(--text-muted)]">Shot</dt>
                      <dd className="font-semibold text-[var(--text-primary)]">
                        {SHOT_TYPE_LABELS[ball.tracking.shotType] ?? ball.tracking.shotType}
                      </dd>
                    </div>
                  )}
                </>
              )}
            </dl>
            {onReactInChat && (
              <div className="mt-2.5 pt-2 border-t border-[var(--border)] flex justify-end">
                <button
                  type="button"
                  onClick={() => onReactInChat(ball)}
                  className="inline-flex items-center gap-1.5 rounded-[8px] border border-[var(--border-strong)] bg-[var(--surface)] px-2.5 py-1 text-[12px] font-semibold text-[var(--text-primary)] hover:border-[var(--primary)] hover:text-[var(--primary)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--primary)]"
                >
                  <MessageCircle size={13} aria-hidden="true" />
                  <span>React in Fan Chat</span>
                </button>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
});

export function CommentaryFeed({
  matchId,
  cycleId,
  deliveriesOldestFirst: liveBalls,
  playerNamesById,
  battingTeamByInnings,
  firstInningsSummary = null,
  lastAnimatedSeq = null,
  connectionStatus,
  matchStatus,
  hasVerifiedAiCommentary = false,
  commentaryDegraded = false,
  onRetryCommentary,
  onReactInChat,
}: CommentaryFeedProps) {
  const feedTopRef = useRef<HTMLDivElement | null>(null);
  const [history, setHistory] = useState<readonly PublicBall[] | null>(null);
  const [reading, setReading] = useState<readonly PublicBall[] | null>(null);
  const [visibleLimit, setVisibleLimit] = useState(PAGE_SIZE);
  const [historyError, setHistoryError] = useState(false);
  const [loadingEarlier, setLoadingEarlier] = useState(false);
  const earlierRequest = useRef<AbortController | null>(null);
  const latestBallsRef = useRef(liveBalls);
  const openedHistory = useRef(false);
  const [filter, setFilter] = useViewingPreference<CommentaryFilter>('commentary', FILTER_OPTIONS.map(item => item.id), 'all');
  const [expandedSeq, setExpandedSeq] = useState<number | null>(null);

  useEffect(() => { latestBallsRef.current = liveBalls; }, [liveBalls]);
  useEffect(() => () => earlierRequest.current?.abort(), []);

  const readingEdge = reading?.at(-1)?.seq;
  const unseenCount = readingEdge === undefined ? 0 : Math.max(0, (liveBalls.at(-1)?.seq ?? readingEdge) - readingEdge);
  const availableBalls = useMemo(() => {
    const current = readingEdge === undefined ? liveBalls : liveBalls.filter(ball => ball.seq <= readingEdge);
    if (!cycleId || (!reading && !history)) return current;
    const older = (history ?? []).filter(ball => readingEdge === undefined || ball.seq <= readingEdge);
    return mergeCycleBalls(current, [...(reading ?? []), ...older], matchId, cycleId);
  }, [liveBalls, reading, readingEdge, history, matchId, cycleId]);
  const deliveriesOldestFirst = useMemo(() => availableBalls.slice(-visibleLimit), [availableBalls, visibleLimit]);
  const hasEarlier = availableBalls.length > visibleLimit || (cycleId !== null && history === null && liveBalls.length > 0);

  const loadEarlier = async () => {
    if (earlierRequest.current) return;
    openedHistory.current = true;
    setReading(current => current ?? liveBalls);
    if (history === null && cycleId) {
      const controller = new AbortController();
      earlierRequest.current = controller;
      setLoadingEarlier(true);
      setHistoryError(false);
      try {
        const result = await loadCycleBallPages(fetchCycleBallsPage, {
          matchId, cycleId, signal: controller.signal,
        });
        if (controller.signal.aborted) return;
        if (!result.complete) {
          setHistoryError(true);
          return;
        }
        setHistory(result.balls);
      } catch {
        if (!controller.signal.aborted) setHistoryError(true);
        return;
      } finally {
        earlierRequest.current = null;
        if (!controller.signal.aborted) setLoadingEarlier(false);
      }
    }
    setVisibleLimit(limit => limit + PAGE_SIZE);
  };

  const isFirstBallIncluded =
    deliveriesOldestFirst.length > 0 &&
    deliveriesOldestFirst[0]!.over === 0 &&
    deliveriesOldestFirst[0]!.ball === 1;

  const overSummaries = useMemo(
    () => buildCompletedOverSummaryMap(deliveriesOldestFirst, isFirstBallIncluded),
    [deliveriesOldestFirst, isFirstBallIncluded],
  );

  const filterCounts = useMemo(() => {
    const counts: Record<CommentaryFilter, number> = {
      all: deliveriesOldestFirst.length,
      fours: 0,
      sixes: 0,
      wickets: 0,
      extras: 0,
      key_moments: 0,
    };
    for (const b of deliveriesOldestFirst) {
      if (b.boundary === 4) {
        counts.fours += 1;
        counts.key_moments += 1;
      } else if (b.boundary === 6) {
        counts.sixes += 1;
        counts.key_moments += 1;
      }
      if (b.isWicket) {
        counts.wickets += 1;
        if (b.boundary !== 4 && b.boundary !== 6) {
          counts.key_moments += 1;
        }
      }
      if (b.extras > 0 || b.extrasType !== null) {
        counts.extras += 1;
      }
    }
    return counts;
  }, [deliveriesOldestFirst]);

  // Newest-first without mutating shared array
  const newestFirst = useMemo(
    () => [...deliveriesOldestFirst].reverse().filter((b) => matchesCommentaryFilter(b, filter)),
    [deliveriesOldestFirst, filter],
  );

  const showAiIdentity =
    hasVerifiedAiCommentary ||
    deliveriesOldestFirst.some(
      (b) => b.commentaryStatus === 'ready' && b.commentarySource !== 'fallback' && Boolean(b.commentary && b.commentary.trim().length > 0),
    );

  // Close expanded panel safely if that delivery leaves the bounded feed.
  useEffect(() => {
    if (expandedSeq === null) return;
    if (!deliveriesOldestFirst.some((b) => b.seq === expandedSeq)) {
      setExpandedSeq(null);
    }
  }, [deliveriesOldestFirst, expandedSeq]);

  const syncReadingPosition = () => {
    if (openedHistory.current) return;
    if ((feedTopRef.current?.scrollTop ?? 0) <= 4) {
      setReading(null);
    } else {
      setReading(current => current ?? latestBallsRef.current);
    }
  };

  const scrollToTopOfFeed = () => {
    if (feedTopRef.current) feedTopRef.current.scrollTop = 0;
    openedHistory.current = false;
    earlierRequest.current?.abort();
    setLoadingEarlier(false);
    setHistoryError(false);
    setHistory(null);
    setReading(null);
    setVisibleLimit(PAGE_SIZE);
  };

  const handleFilterChange = (next: CommentaryFilter) => {
    if (feedTopRef.current) feedTopRef.current.scrollTop = 0;
    if (!openedHistory.current) setReading(null);
    setFilter(next);
  };

  const handleToggleExpand = useCallback((seq: number) => {
    setExpandedSeq((prev) => (prev === seq ? null : seq));
  }, []);

  const activeEmptyMessage =
    FILTER_OPTIONS.find((f) => f.id === filter)?.emptyMessage ??
    'No deliveries in the loaded history.';

  return (
    <section
      id="live-commentary-section"
      aria-labelledby="live-commentary-heading"
      className="surface-card min-w-0 p-3 sm:p-5"
      style={{ overflowAnchor: 'auto' }}
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h2
              id="live-commentary-heading"
              className="font-display text-[17px] font-bold tracking-[0.04em] text-[var(--text-primary)] uppercase"
            >
              Live Commentary
            </h2>
            <ConnectionPill connectionStatus={connectionStatus} matchStatus={matchStatus} />
            {showAiIdentity && (
              <span className="inline-flex items-center gap-1 rounded-full border border-[var(--primary)]/25 bg-[var(--primary-soft)] px-2 py-0.5 text-[11px] font-semibold text-[var(--primary)]">
                <Sparkles size={11} aria-hidden="true" />
                <span>AI commentary</span>
              </span>
            )}
          </div>
        </div>
      </div>

      {commentaryDegraded && (
        <div
          role="status"
          className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-[10px] border border-[var(--border)] bg-[var(--surface-muted)] px-3 py-2 text-[12px] text-[var(--text-secondary)]"
        >
          <span>
            Live AI commentary sync is temporarily delayed. Factual ball descriptions remain active.
          </span>
          {onRetryCommentary && (
            <button
              type="button"
              onClick={onRetryCommentary}
              className="inline-flex items-center gap-1 rounded-[6px] border border-[var(--border-strong)] bg-[var(--surface)] px-2 py-1 text-[11.5px] font-semibold text-[var(--text-primary)] hover:border-[var(--primary)] hover:text-[var(--primary)]"
            >
              <RefreshCw size={11} aria-hidden="true" />
              <span>Retry sync</span>
            </button>
          )}
        </div>
      )}

      <div
        className="mt-3 grid grid-cols-3 items-center gap-1.5 pb-1 sm:flex sm:flex-wrap"
        role="group"
        aria-label="Filter visible commentary deliveries"
      >
        {FILTER_OPTIONS.map((opt) => {
          const active = filter === opt.id;
          const count = filterCounts[opt.id];
          return (
            <button
              key={opt.id}
              type="button"
              aria-pressed={active}
              aria-label={
                opt.id === 'all'
                  ? `All loaded deliveries (${count})`
                  : `${opt.label} (${count} in loaded deliveries)`
              }
              onClick={() => handleFilterChange(opt.id)}
              className={`inline-flex min-h-10 justify-center items-center gap-1 rounded-[8px] px-1 sm:px-2.5 text-[12px] font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--primary)] ${
                active
                  ? 'bg-[var(--primary)] text-[var(--primary-contrast)]'
                  : 'bg-[var(--surface-muted)] text-[var(--text-secondary)] hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)]'
              }`}
            >
              <span>{opt.label}</span>
              {deliveriesOldestFirst.length > 0 && opt.id !== 'all' && (
                <span
                  className={`text-[11px] tabular-nums ${
                    active ? 'text-[var(--primary-contrast)]' : 'text-[var(--text-muted)]'
                  }`}
                >
                  {count}
                </span>
              )}
            </button>
          );
        })}
      </div>

      <div className="mt-2">
        <div className="flex h-11 items-center justify-center border-b border-[var(--border)]">
          {reading ? (
            <button
              type="button"
              onClick={scrollToTopOfFeed}
              className="inline-flex min-h-11 items-center gap-1 px-3 text-[13px] font-semibold text-[var(--primary)] hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--primary)]"
            >
              <ArrowUp size={12} aria-hidden="true" />
              <span>
                {unseenCount > 0 ? `${unseenCount} new ${unseenCount === 1 ? 'ball' : 'balls'} · ` : ''}
                Jump to live
              </span>
            </button>
          ) : (
            <span className="mr-auto text-xs text-[var(--text-secondary)]">
              Ball-by-ball · {deliveriesOldestFirst.length} balls shown
            </span>
          )}
        </div>
        <div
          ref={feedTopRef}
          role="region"
          aria-label="Ball-by-ball commentary"
          tabIndex={0}
          onScroll={syncReadingPosition}
          className="scroll-mt-44 max-h-[clamp(260px,57dvh,680px)] overflow-y-auto rounded-lg pr-2 [overflow-anchor:none] [scrollbar-width:thin] focus-visible:outline-2 focus-visible:outline-[var(--primary)]"
        >
          {newestFirst.length === 0 ? (
            <div className="mt-4 rounded-[10px] border border-[var(--border)] bg-[var(--surface-muted)] px-4 py-5 text-center">
              <p className="text-[14px] text-[var(--text-secondary)]">{activeEmptyMessage}</p>
              {filter !== 'all' && (
                <button
                  type="button"
                  onClick={() => handleFilterChange('all')}
                  className="mt-2.5 inline-flex items-center rounded-[8px] border border-[var(--border-strong)] bg-[var(--surface)] px-3 py-1.5 text-[12px] font-semibold text-[var(--text-primary)] hover:border-[var(--primary)] hover:text-[var(--primary)]"
                >
                  Show all deliveries
                </button>
              )}
            </div>
          ) : (
            <ol className="mt-3.5 space-y-1">
              {newestFirst.map((ball, index) => {
                const bowlerName = playerNamesById.get(ball.bowlerId) ?? ball.bowlerId;
                const batterName = playerNamesById.get(ball.batterId) ?? ball.batterId;
                const overSummary = filter === 'all' ? overSummaries.get(ball.seq) : undefined;
                const overTeamName = battingTeamByInnings.get(ball.innings);

                const prevBallInList = index > 0 ? newestFirst[index - 1] : null;
                const showInningsBreak =
                  filter === 'all' &&
                  prevBallInList !== null &&
                  prevBallInList !== undefined &&
                  prevBallInList.innings === 2 &&
                  ball.innings === 1 &&
                  firstInningsSummary !== null;
                const secondInningsTeam = battingTeamByInnings.get(2);

                return (
                  <li key={`${ball.matchId}-${ball.seq}`} className="relative">
                    {showInningsBreak && firstInningsSummary && (
                      <div
                        role="separator"
                        aria-label={`End of ${firstInningsSummary.battingTeam} innings`}
                        className="my-3 rounded-[10px] border border-[var(--primary)]/25 bg-[var(--primary-soft)] px-3.5 py-2.5 text-[13px]"
                      >
                        <p className="font-bold tracking-[0.06em] text-[var(--primary)] uppercase">
                          End of {firstInningsSummary.battingTeam} innings
                        </p>
                        <p className="mt-0.5 font-semibold text-[var(--text-primary)] tabular-nums">
                          {firstInningsSummary.battingTeam} {firstInningsSummary.runs}/
                          {firstInningsSummary.wickets} • {firstInningsSummary.overs} overs
                        </p>
                        {secondInningsTeam && (
                          <p className="mt-0.5 text-[var(--text-secondary)] tabular-nums">
                            {secondInningsTeam} need {firstInningsSummary.runs + 1} runs to win
                          </p>
                        )}
                      </div>
                    )}

                    {overSummary && (
                      <div className="my-3 rounded-[10px] border border-[var(--border)] bg-[var(--surface-muted)] px-3.5 py-2.5 text-[12px]">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="font-bold tracking-[0.06em] text-[var(--text-primary)] uppercase">
                            End of Over {overSummary.displayOverNumber}
                          </span>
                          <span className="font-semibold text-[var(--text-primary)] tabular-nums">
                            {overTeamName ? `${overTeamName} ` : ''}
                            {overSummary.endScoreRuns}/{overSummary.endScoreWickets}
                          </span>
                        </div>
                        <p className="mt-0.5 text-[var(--text-secondary)] tabular-nums">
                          {overSummary.totalRuns} {overSummary.totalRuns === 1 ? 'run' : 'runs'} •{' '}
                          {overSummary.wickets} {overSummary.wickets === 1 ? 'wicket' : 'wickets'}
                        </p>
                        <div className="mt-2 flex flex-wrap items-center gap-1" aria-hidden="true">
                          {overSummary.deliveries.map((d) => {
                            const dm = getDeliveryMarker(d);
                            return (
                              <span
                                key={`${d.matchId}-${d.seq}-ov`}
                                className={`inline-flex h-5 min-w-5 items-center justify-center rounded-full px-1 font-display text-[11px] font-bold tabular-nums ${BADGE_CLASSES[dm.tone]}`}
                              >
                                {dm.symbol}
                              </span>
                            );
                          })}
                        </div>
                      </div>
                    )}

                    <DeliveryRow
                      ball={ball}
                      bowlerName={bowlerName}
                      batterName={batterName}
                      showConnector={index < newestFirst.length - 1}
                      isAnimated={ball.seq === lastAnimatedSeq}
                      isExpanded={expandedSeq === ball.seq}
                      onToggleExpand={handleToggleExpand}
                      onReactInChat={onReactInChat}
                    />
                  </li>
                );
              })}
            </ol>
          )}
          {hasEarlier ? (
            <div className="mt-3 border-t border-[var(--border)] pt-3 text-center">
              {historyError && (
                <p role="alert" className="mb-2 text-sm">
                  Earlier balls couldn’t load. Please try again.
                </p>
              )}
              <button
                type="button"
                onClick={() => void loadEarlier()}
                disabled={loadingEarlier}
                className="min-h-11 w-full rounded-lg border border-[var(--border)] px-4 text-sm font-semibold hover:bg-[var(--surface-hover)] sm:w-auto"
              >
                {loadingEarlier ? 'Loading earlier balls…' : 'Load earlier balls'}
              </button>
            </div>
          ) : history && newestFirst.length > 0 && filter === 'all' ? (
            <p className="mt-3 border-t border-[var(--border)] pt-3 text-center text-xs text-[var(--text-secondary)]">
              Start of innings
            </p>
          ) : null}
        </div>
      </div>
    </section>
  );
}
