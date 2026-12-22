import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowUp } from 'lucide-react';
import type { CompletedInningsView, PublicBall } from '../../types/liveMatch';
import {
  buildCompletedOverSummaryMap,
  formatFactualCommentary,
  getDeliveryMarker,
  type DeliveryTone,
} from '../../utils/deliveryFormat';

export interface CommentaryFeedProps {
  readonly deliveriesOldestFirst: readonly PublicBall[];
  readonly playerNamesById: ReadonlyMap<string, string>;
  readonly battingTeamByInnings: ReadonlyMap<1 | 2, string>;
  readonly firstInningsSummary?: CompletedInningsView | null;
  readonly lastAnimatedSeq?: number | null;
}

const BADGE_CLASSES: Record<DeliveryTone, string> = {
  dot: 'border border-[var(--border-strong)] bg-[var(--surface-muted)] text-[var(--text-secondary)]',
  run: 'border border-[var(--border)] bg-[var(--surface-hover)] text-[var(--text-primary)]',
  four: 'bg-[#155EEF] text-white',
  six: 'bg-violet-600 text-white',
  wicket: 'bg-[var(--danger)] text-white',
  extra: 'bg-amber-500 text-slate-950',
  bye: 'border border-cyan-500/40 bg-cyan-500/15 text-cyan-700 dark:text-cyan-300',
};

const ROW_TINT_CLASSES: Partial<Record<DeliveryTone, string>> = {
  four: 'bg-sky-500/[0.06] border-l-2 border-l-[#155EEF] pl-3 -ml-3 rounded-r-[10px]',
  six: 'bg-violet-500/[0.07] border-l-2 border-l-violet-500 pl-3 -ml-3 rounded-r-[10px]',
  wicket: 'bg-rose-500/[0.08] border-l-2 border-l-[var(--danger)] pl-3 -ml-3 rounded-r-[10px]',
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

export type CommentaryFilter = 'all' | 'fours' | 'sixes' | 'wickets' | 'extras';

const FILTER_OPTIONS: ReadonlyArray<{
  readonly id: CommentaryFilter;
  readonly label: string;
  readonly emptyMessage: string;
}> = [
  {
    id: 'all',
    label: 'All',
    emptyMessage: 'No deliveries recorded yet for this cycle. Updates will stream automatically as play begins.',
  },
  { id: 'fours', label: '4s', emptyMessage: 'No fours in the loaded deliveries.' },
  { id: 'sixes', label: '6s', emptyMessage: 'No sixes in the loaded deliveries.' },
  { id: 'wickets', label: 'Wickets', emptyMessage: 'No wickets in the loaded deliveries.' },
  { id: 'extras', label: 'Extras', emptyMessage: 'No extras in the loaded deliveries.' },
];

function matchesFilter(ball: PublicBall, filter: CommentaryFilter): boolean {
  if (filter === 'fours') return ball.boundary === 4;
  if (filter === 'sixes') return ball.boundary === 6;
  if (filter === 'wickets') return ball.isWicket;
  if (filter === 'extras') return ball.extras > 0 || ball.extrasType !== null;
  return true;
}

export function CommentaryFeed({
  deliveriesOldestFirst,
  playerNamesById,
  battingTeamByInnings,
  firstInningsSummary = null,
  lastAnimatedSeq = null,
}: CommentaryFeedProps) {
  const feedTopRef = useRef<HTMLDivElement | null>(null);
  const [userScrolledAway, setUserScrolledAway] = useState(false);
  const [unseenCount, setUnseenCount] = useState(0);
  const [filter, setFilter] = useState<CommentaryFilter>('all');
  const prevSeqsRef = useRef<Set<number>>(new Set(deliveriesOldestFirst.map((b) => b.seq)));

  const isFirstBallIncluded =
    deliveriesOldestFirst.length > 0 &&
    deliveriesOldestFirst[0]!.over === 0 &&
    deliveriesOldestFirst[0]!.ball === 1;

  const overSummaries = useMemo(
    () => buildCompletedOverSummaryMap(deliveriesOldestFirst, isFirstBallIncluded),
    [deliveriesOldestFirst, isFirstBallIncluded],
  );

  // Newest-first without mutating shared array
  const newestFirst = useMemo(
    () => [...deliveriesOldestFirst].reverse().filter((b) => matchesFilter(b, filter)),
    [deliveriesOldestFirst, filter],
  );

  useEffect(() => {
    const el = feedTopRef.current;
    if (!el || typeof IntersectionObserver === 'undefined') return;

    const observer = new IntersectionObserver(
      (entries) => {
        const isTopVisible = entries[0]?.isIntersecting ?? true;
        setUserScrolledAway(!isTopVisible);
        if (isTopVisible) {
          setUnseenCount(0);
        }
      },
      { threshold: 0.1 },
    );

    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const prevSeqs = prevSeqsRef.current;
    let newlyAddedMatching = 0;
    for (const ball of deliveriesOldestFirst) {
      if (!prevSeqs.has(ball.seq) && matchesFilter(ball, filter)) {
        newlyAddedMatching += 1;
      }
    }
    prevSeqsRef.current = new Set(deliveriesOldestFirst.map((b) => b.seq));
    if (newlyAddedMatching > 0 && userScrolledAway) {
      setUnseenCount((prev) => prev + newlyAddedMatching);
    }
  }, [deliveriesOldestFirst, filter, userScrolledAway]);

  const scrollToTopOfFeed = () => {
    feedTopRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    setUnseenCount(0);
  };

  const activeEmptyMessage =
    FILTER_OPTIONS.find((f) => f.id === filter)?.emptyMessage ??
    'No deliveries in the loaded history.';

  return (
    <section aria-labelledby="ball-by-ball-heading" className="surface-card p-4 sm:p-5">
      <div ref={feedTopRef} className="flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex items-center gap-2.5">
          <h2 id="ball-by-ball-heading" className="text-[16px] font-semibold text-[var(--text-primary)]">
            Ball by ball
          </h2>
          {deliveriesOldestFirst.length > 0 && (
            <span className="text-[12px] text-[var(--text-muted)] tabular-nums">
              Loaded ({deliveriesOldestFirst.length})
            </span>
          )}
          {unseenCount > 0 && (
            <button
              type="button"
              onClick={scrollToTopOfFeed}
              className="inline-flex items-center gap-1 rounded-full bg-[var(--primary)] px-2.5 py-1 text-[12px] font-semibold text-[var(--primary-contrast)] shadow-sm hover:bg-[var(--primary-hover)]"
            >
              <ArrowUp size={12} aria-hidden="true" />
              <span>
                {unseenCount} new {unseenCount === 1 ? 'ball' : 'balls'}
              </span>
            </button>
          )}
        </div>

        <div
          className="flex max-w-full items-center gap-1 overflow-x-auto pb-0.5"
          role="group"
          aria-label="Filter loaded commentary"
        >
          {FILTER_OPTIONS.map((opt) => {
            const active = filter === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                aria-pressed={active}
                onClick={() => setFilter(opt.id)}
                className={`min-h-[32px] shrink-0 rounded-[8px] px-2.5 text-[12px] font-semibold transition-colors ${
                  active
                    ? 'bg-[var(--primary-soft)] text-[var(--primary)]'
                    : 'text-[var(--text-muted)] hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)]'
                }`}
              >
                {opt.label}
              </button>
            );
          })}
        </div>
      </div>

      {newestFirst.length === 0 ? (
        <p className="mt-4 text-[14px] text-[var(--text-secondary)]">{activeEmptyMessage}</p>
      ) : (
        <ol className="mt-3.5 space-y-1">
          {newestFirst.map((ball, index) => {
            const marker = getDeliveryMarker(ball);
            const { text } = formatFactualCommentary(ball);
            const bowlerName = playerNamesById.get(ball.bowlerId) ?? ball.bowlerId;
            const batterName = playerNamesById.get(ball.batterId) ?? ball.batterId;
            const overSummary = filter === 'all' ? overSummaries.get(ball.seq) : undefined;
            // Resolve team identity from the ball's own innings so previous-innings
            // over summaries are never misattributed to the current batting team.
            const overTeamName = battingTeamByInnings.get(ball.innings);
            const eventTag = EVENT_TAG[marker.tone];
            const rowTint = ROW_TINT_CLASSES[marker.tone] ?? '';
            const isDot = marker.tone === 'dot';
            const enterClass = ball.seq === lastAnimatedSeq ? 'kb-delivery-enter' : '';

            const prevBallInList = index > 0 ? newestFirst[index - 1] : null;
            const showInningsBreak =
              filter === 'all' &&
              prevBallInList !== null &&
              prevBallInList !== undefined &&
              prevBallInList.innings === 2 &&
              ball.innings === 1 &&
              firstInningsSummary !== null;
            const secondInningsTeam = battingTeamByInnings.get(2);

            // Use global matchId-seq as React key because over.ball repeats on wides/no-balls.
            return (
              <li key={`${ball.matchId}-${ball.seq}`} className={`relative ${enterClass}`}>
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

                <div className={`flex items-stretch gap-3 py-2.5 ${rowTint}`}>
                  <div className="flex w-9 shrink-0 items-start justify-end pt-1">
                    <span className="text-[12.5px] font-semibold text-[var(--text-muted)] tabular-nums">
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
                    {index < newestFirst.length - 1 && (
                      <span
                        aria-hidden="true"
                        className="mt-1.5 w-[1.5px] flex-1 bg-[var(--border)]"
                      />
                    )}
                  </div>

                  <div className="min-w-0 flex-1 pb-1">
                    <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-0.5">
                      <div className="flex flex-wrap items-center gap-2">
                        {eventTag && (
                          <span
                            className={`text-[11px] font-bold tracking-[0.08em] uppercase ${eventTag.className}`}
                          >
                            {eventTag.label}
                          </span>
                        )}
                        <p
                          className={`text-[13px] font-semibold ${
                            isDot ? 'text-[var(--text-secondary)]' : 'text-[var(--text-primary)]'
                          }`}
                        >
                          {bowlerName} to {batterName}
                        </p>
                      </div>
                      <span className="text-[12px] font-semibold text-[var(--text-muted)] tabular-nums">
                        {ball.scoreAfter.runs}/{ball.scoreAfter.wickets}
                      </span>
                    </div>

                    <p
                      className={`mt-0.5 text-[14px] ${
                        isDot ? 'text-[var(--text-muted)]' : 'text-[var(--text-secondary)]'
                      }`}
                    >
                      {text}
                    </p>

                    {(ball.isFreeHit || ball.tracking) && (
                      <div className="mt-1 flex flex-wrap items-center gap-2 text-[12px] text-[var(--text-muted)] tabular-nums">
                        {ball.isFreeHit && (
                          <span className="rounded bg-[var(--warning-soft)] px-1.5 py-0.5 text-[11px] font-semibold text-[var(--warning)]">
                            Free Hit
                          </span>
                        )}
                        {ball.tracking && (
                          <>
                            <span>{ball.tracking.speedKmh} km/h</span>
                            <span aria-hidden="true">•</span>
                            <span className="capitalize">{ball.tracking.length}</span>
                          </>
                        )}
                      </div>
                    )}
                  </div>
                </div>
              </li>
            );
          })}
        </ol>
      )}
    </section>
  );
}
