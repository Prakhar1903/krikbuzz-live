import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ArrowDown, Info, Trash2 } from 'lucide-react';
import type { UseAskMatchResult } from '../../hooks/useAskMatch';
import type {
  ConnectionStatus,
  PublicBall,
  ScorecardInningsView,
  ScorecardResponse,
} from '../../types/liveMatch';
import {
  deriveMatchPhaseKey,
  getStarterQuestionsForPhase,
} from '../../utils/askSuggestions';
import { AskComposer } from './AskComposer';
import { AskMatchPulse } from './AskMatchPulse';
import { AskMessage } from './AskMessage';
import { AskWelcome } from './AskWelcome';
import { MatchIntelligenceMark } from './MatchIntelligenceMark';

export interface AskMatchPanelProps {
  readonly ask: UseAskMatchResult;
  readonly scorecard: ScorecardResponse | null;
  readonly currentInnings: ScorecardInningsView | null;
  readonly recentDeliveries: readonly PublicBall[];
  readonly playerNamesById: ReadonlyMap<string, string>;
  readonly connectionStatus: ConnectionStatus;
  readonly visibleSeq: number;
  readonly activeCycleNumber: number | null;
  readonly activeRuns: number | null;
  readonly activeWickets: number | null;
  readonly activeLegalBalls: number | null;
}

function MatchConnectionBadge({
  connectionStatus,
  isCompleted,
}: {
  readonly connectionStatus: ConnectionStatus;
  readonly isCompleted: boolean;
}) {
  if (isCompleted) {
    return (
      <span className="inline-flex items-center gap-1.5 rounded-full border border-[var(--border-strong)] bg-[var(--surface-muted)] px-2.5 py-0.5 text-[11px] font-semibold text-[var(--text-secondary)]">
        Match complete
      </span>
    );
  }
  if (connectionStatus === 'live') {
    return (
      <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-700 dark:text-emerald-300">
        <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" aria-hidden="true" />
        <span>Live</span>
      </span>
    );
  }
  if (connectionStatus !== 'offline' && connectionStatus !== 'unavailable') {
    return (
      <span className="inline-flex items-center rounded-full border border-amber-500/30 bg-amber-500/10 px-2.5 py-0.5 text-[11px] font-semibold text-amber-700 dark:text-amber-300">
        Catching up…
      </span>
    );
  }
  return (
    <span className="inline-flex items-center rounded-full border border-[var(--border-strong)] bg-[var(--surface-muted)] px-2.5 py-0.5 text-[11px] font-semibold text-[var(--text-muted)]">
      Offline
    </span>
  );
}

export function AskMatchPanel({
  ask,
  scorecard,
  currentInnings,
  recentDeliveries,
  playerNamesById,
  connectionStatus,
  visibleSeq,
  activeCycleNumber,
  activeRuns,
  activeWickets,
  activeLegalBalls,
}: AskMatchPanelProps) {
  const [aboutOpen, setAboutOpen] = useState(false);
  const [confirmClearOpen, setConfirmClearOpen] = useState(false);
  const [showJumpToLatest, setShowJumpToLatest] = useState(false);

  const composerRef = useRef<HTMLDivElement>(null);
  const [composerHeight, setComposerHeight] = useState(110);
  const listEndRef = useRef<HTMLDivElement | null>(null);
  const clearBtnRef = useRef<HTMLButtonElement | null>(null);
  const pendingScrollY = useRef<number | null>(null);

  const { state, draft, setDraft, cooldownSecondsLeft, announcement, isPending } = ask;
  const lastBall = recentDeliveries.at(-1) ?? null;

  // Keep phase stable while user is in welcome state; transitions happen on meaningful match events.
  const phaseKey = deriveMatchPhaseKey(scorecard, lastBall);
  const starters = useMemo(() => getStarterQuestionsForPhase(phaseKey), [phaseKey]);

  const contextPlayerName =
    state.activeContext?.playerId &&
    state.activeContext.cycleNumber === activeCycleNumber
      ? playerNamesById.get(state.activeContext.playerId) ?? null
      : null;

  const latest = state.turns.at(-1);
  const latestCycle = latest?.response?.cycleNumber ?? latest?.submittedCycleNumber;
  const crossedCycle = latestCycle !== undefined && latestCycle !== null && activeCycleNumber !== null && latestCycle < activeCycleNumber;

  useEffect(() => {
    const composer = composerRef.current;
    if (!composer || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => setComposerHeight(composer.offsetHeight));
    observer.observe(composer);
    return () => observer.disconnect();
  }, []);

  const matchTitle = scorecard
    ? `${scorecard.match.teamA} vs ${scorecard.match.teamB}`
    : 'India vs Australia';

  useEffect(() => {
    const el = listEndRef.current;
    if (!el || typeof IntersectionObserver === 'undefined') return;
    // Avoid flashing the shortcut while a new answer scrolls into position.
    let jumpTimer: number | undefined;
    const observer = new IntersectionObserver(
      (entries) => {
        const atBottom = entries[0]?.isIntersecting ?? true;
        window.clearTimeout(jumpTimer);
        if (atBottom || state.turns.length < 2) setShowJumpToLatest(false);
        else jumpTimer = window.setTimeout(() => setShowJumpToLatest(true), 450);
      },
      { threshold: 0.1, rootMargin: `0px 0px -${Math.max(0, composerHeight - 32)}px 0px` },
    );
    observer.observe(el);
    return () => {
      window.clearTimeout(jumpTimer);
      observer.disconnect();
    };
  }, [state.turns.length, composerHeight]);

  useLayoutEffect(() => {
    if (!latest) {
      pendingScrollY.current = null;
      setShowJumpToLatest(false);
      return;
    }
    // A growing answer can move the marker off screen without the reader scrolling.
    // Respect an actual scroll back through history while a request was pending.
    const readingHistory = pendingScrollY.current !== null && window.scrollY < pendingScrollY.current - 32;
    const end = listEndRef.current;
    if (end && !readingHistory) {
      end.style.scrollMarginBottom = `${(composerRef.current?.offsetHeight ?? 0) + 12}px`;
      end.scrollIntoView({ behavior: 'instant', block: 'nearest' });
      setShowJumpToLatest(false);
    }
    pendingScrollY.current = latest.status === 'pending' ? window.scrollY : null;
  }, [latest]);

  const jumpToLatest = () => {
    const prefersReduced =
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    listEndRef.current?.scrollIntoView({
      behavior: prefersReduced ? 'auto' : 'smooth',
      block: 'nearest',
    });
    setShowJumpToLatest(false);
  };

  const handleConfirmClear = () => {
    ask.clearConversation();
    setConfirmClearOpen(false);
    composerRef.current?.querySelector('textarea')?.focus();
  };

  const cancelClear = () => {
    setConfirmClearOpen(false);
    clearBtnRef.current?.focus();
  };

  return (
    <div className="grid min-w-0 gap-5 lg:grid-cols-[minmax(0,1.9fr)_minmax(280px,1fr)] lg:items-start">
      {/* Main Conversation Column */}
      <section
        aria-labelledby="ask-match-heading"
        className="surface-card flex min-w-0 flex-col p-3.5 sm:p-5"
      >
        <div className="sr-only" aria-live="polite" aria-atomic="true">
          {announcement}
        </div>

        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-2.5 border-b border-[var(--border)] pb-3.5">
          <div className="flex items-center gap-2.5">
            <span className="inline-flex h-9 w-9 items-center justify-center rounded-xl border border-[var(--primary)]/25 bg-[var(--primary-soft)] text-[var(--primary)]">
              <MatchIntelligenceMark size={20} />
            </span>
            <div>
              <h2
                id="ask-match-heading"
                className="font-display text-[17px] font-bold tracking-[0.04em] text-[var(--text-primary)] uppercase"
              >
                Ask the Match
              </h2>
              <p className="text-[12px] text-[var(--text-muted)]">Answers from live match data</p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <MatchConnectionBadge
              connectionStatus={connectionStatus}
              isCompleted={scorecard?.match.status === 'completed'}
            />
            <button
              type="button"
              aria-expanded={aboutOpen}
              aria-label="About Ask the Match"
              onClick={() => setAboutOpen((v) => !v)}
              className="inline-flex h-8 w-8 items-center justify-center rounded-[8px] border border-[var(--border)] bg-[var(--surface-muted)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
            >
              <Info size={15} aria-hidden="true" />
            </button>
            {state.turns.length > 0 && (
              <button
                ref={clearBtnRef}
                type="button"
                onClick={() => setConfirmClearOpen(true)}
                aria-label="Clear conversation"
                className="inline-flex h-8 items-center gap-1 rounded-[8px] border border-[var(--border)] bg-[var(--surface-muted)] px-2.5 text-[12px] font-medium text-[var(--text-secondary)] hover:border-[var(--danger)]/40 hover:text-[var(--danger)]"
              >
                <Trash2 size={13} aria-hidden="true" />
                <span className="hidden sm:inline">Clear</span>
              </button>
            )}
          </div>
        </div>

        {aboutOpen && (
          <div className="mt-3 rounded-[10px] border border-[var(--border)] bg-[var(--surface-muted)] px-3.5 py-2.5 text-[12.5px] leading-relaxed text-[var(--text-secondary)]">
            Ask questions about this simulated cricket match. Answers use recorded deliveries and
            match statistics. Some questions are interpreted with AI. Historical records, weather,
            and future outcomes may be unavailable.
          </div>
        )}

        {confirmClearOpen && (
          <div
            role="dialog"
            onKeyDown={(event) => { if (event.key === 'Escape') cancelClear(); }}
            aria-modal="false"
            aria-label="Confirm clearing conversation"
            className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-[10px] border border-[var(--danger)]/30 bg-[var(--danger-soft)] px-3.5 py-2.5 text-[12.5px]"
          >
            <span className="font-medium text-[var(--text-primary)]">
              Clear all questions and answers from this session?
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                autoFocus
                onClick={cancelClear}
                className="rounded-[6px] border border-[var(--border-strong)] bg-[var(--surface)] px-2.5 py-1 text-[12px] font-semibold text-[var(--text-primary)]"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleConfirmClear}
                className="rounded-[6px] bg-[var(--danger)] px-2.5 py-1 text-[12px] font-semibold text-white"
              >
                Clear history
              </button>
            </div>
          </div>
        )}

        {/* Conversation Body */}
        <div
          role="region"
          aria-label="Ask the Match conversation"
          className="relative min-h-[260px] min-w-0 flex-1 py-4"
        >
          {state.turns.length === 0 ? (
            <AskWelcome
              starters={starters}
              disabled={isPending || cooldownSecondsLeft > 0}
              onSelectQuestion={(q) => void ask.submitQuestion(q)}
            />
          ) : (
            <div className="space-y-5">
              {state.turns.map((turn, idx) => {
                const prev = idx > 0 ? state.turns[idx - 1] : null;
                const turnCycle = turn.response?.cycleNumber ?? turn.submittedCycleNumber;
                const prevCycle = prev ? (prev.response?.cycleNumber ?? prev.submittedCycleNumber) : null;
                const showCycleDivider =
                  prevCycle !== null && turnCycle !== null && turnCycle > prevCycle;

                return (
                  <div key={turn.id}>
                    {showCycleDivider && (
                      <div
                        role="separator"
                        className="my-4 flex items-center gap-3 text-[11px] font-semibold tracking-[0.08em] text-[var(--text-muted)] uppercase"
                      >
                        <span className="h-px flex-1 bg-[var(--border)]" aria-hidden="true" />
                        <span>New simulated match</span>
                        <span className="h-px flex-1 bg-[var(--border)]" aria-hidden="true" />
                      </div>
                    )}
                    <AskMessage
                      turn={turn}
                      activePlayerId={state.activeContext?.playerId}
                      isLatestTurn={idx === state.turns.length - 1}
                      activeCycleNumber={activeCycleNumber}
                      visibleSeq={visibleSeq}
                      connectionStatus={connectionStatus}
                      matchStatus={scorecard?.match.status}
                      matchTitle={matchTitle}
                      disableActions={isPending || cooldownSecondsLeft > 0}
                      onSelectFollowUp={(q, ctx) =>
                        void ask.submitQuestion(q, { contextOverride: ctx })
                      }
                      onRefresh={ask.refreshTurn}
                      onRetry={ask.retryTurn}
                      onCancelPending={ask.cancelPending}
                    />
                  </div>
                );
              })}
              {crossedCycle && (
                <p className="border-t border-[var(--border)] pt-3 text-center text-xs text-[var(--text-secondary)]">
                  A new simulated match has started. Ask a fresh question below.
                </p>
              )}
              <div ref={listEndRef} style={{ scrollMarginBottom: composerHeight + 12 }} className="h-px" />
            </div>
          )}

          {showJumpToLatest && (
            <div style={{ bottom: composerHeight + 8 }} className="sticky z-10 flex h-0 items-end justify-center">
              <button
                type="button"
                onClick={jumpToLatest}
                className="inline-flex items-center gap-1 rounded-full border border-[var(--border-strong)] bg-[var(--surface)] px-3 py-1.5 text-[12px] font-semibold text-[var(--primary)] shadow-md hover:bg-[var(--primary-soft)]"
              >
                <ArrowDown size={12} aria-hidden="true" />
                <span>Jump to latest</span>
              </button>
            </div>
          )}
        </div>

        {/* Sticky / Bottom Composer */}
        <div ref={composerRef} className="sticky bottom-0 z-10 bg-[var(--surface)] pb-[env(safe-area-inset-bottom)]">
          <AskComposer
            draft={draft}
            onChangeDraft={setDraft}
            voiceSessionKey={`${scorecard?.match.id ?? 'ask'}:${activeCycleNumber ?? 'none'}`}
            onSubmit={() => void ask.submitQuestion(draft, { clearDraft: true })}
            isPending={isPending}
            cooldownSecondsLeft={cooldownSecondsLeft}
            contextPlayerName={contextPlayerName}
            onClearContext={ask.clearContext}
            onCancelPending={ask.cancelPending}
          />
        </div>
      </section>

      {/* Desktop Contextual Sidebar */}
      <div className="hidden lg:sticky lg:top-32 lg:block lg:max-h-[calc(100dvh-9rem)] lg:overflow-y-auto lg:[scrollbar-width:thin]">
        <AskMatchPulse
          scorecard={scorecard}
          currentInnings={currentInnings}
          recentDeliveries={recentDeliveries}
          activeRuns={activeRuns}
          activeWickets={activeWickets}
          activeLegalBalls={activeLegalBalls}
          disabled={isPending || cooldownSecondsLeft > 0}
          onSelectQuestion={(q) => void ask.submitQuestion(q)}
        />
      </div>
    </div>
  );
}
