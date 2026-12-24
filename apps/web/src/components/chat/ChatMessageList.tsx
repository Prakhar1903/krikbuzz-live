import { ArrowDown, ChevronUp, CornerUpLeft } from 'lucide-react';
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import type { PublicChatMessage } from '../../types/chat';
import type { PublicBall, ScorecardResponse } from '../../types/liveMatch';
import {
  formatChatDateLabel,
  getChatDateKey,
  shouldGroupMessages,
} from '../../utils/chatHelpers';
import { deriveCricketMoments, type ChatMoment } from '../../utils/chatMoments';
import { mergeChatTimeline } from '../../utils/chatTimeline';
import { Skeleton } from '../common/Skeleton';
import { ChatMessage } from './ChatMessage';
import { ChatMomentCard } from './ChatMomentCard';

export interface ChatMessageListProps {
  readonly messages: readonly PublicChatMessage[];
  readonly deliveries: readonly PublicBall[];
  readonly scorecard: ScorecardResponse;
  readonly playerNamesById: ReadonlyMap<string, string>;
  readonly currentUserId: string | null;
  readonly isAuthenticated: boolean;
  readonly loadingInitial: boolean;
  readonly loadingOlder: boolean;
  readonly historyError: string | null;
  readonly olderError: string | null;
  readonly hasOlder: boolean;
  readonly unreadCount: number;
  readonly firstUnreadSeq: number | null;
  readonly lastAnimatedChatSeq: number;
  readonly lastAnimatedBallSeq: number | null;
  readonly isNearBottom: boolean;
  readonly onNearBottomChange: (near: boolean) => void;
  readonly onLoadOlder: () => void;
  readonly onRetryInitial: () => void;
  readonly onMarkRead: () => void;
  readonly onFocusComposer?: () => void;
  readonly onReactToBall?: (moment: ChatMoment) => void;
  readonly onReactToLatestBall?: () => void;
  readonly signInUrl: string;
}

export const ChatMessageList = memo(function ChatMessageList({
  messages,
  deliveries,
  scorecard,
  playerNamesById,
  currentUserId,
  isAuthenticated,
  loadingInitial,
  loadingOlder,
  historyError,
  olderError,
  hasOlder,
  unreadCount,
  firstUnreadSeq,
  lastAnimatedChatSeq,
  lastAnimatedBallSeq,
  isNearBottom,
  onNearBottomChange,
  onLoadOlder,
  onRetryInitial,
  onMarkRead,
  onFocusComposer,
  onReactToBall,
  onReactToLatestBall,
  signInUrl,
}: ChatMessageListProps) {
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const contentRef = useRef<HTMLDivElement | null>(null);
  const didInitialScrollRef = useRef(false);
  const prevOldestSeqRef = useRef<number | null>(null);
  const prevTailKeyRef = useRef<string | null>(null);
  const prevScrollHeightRef = useRef(0);
  const anchorRef = useRef<{ seq: number; top: number } | null>(null);
  const isNearBottomRef = useRef(isNearBottom);
  isNearBottomRef.current = isNearBottom;

  const moments = useMemo(
    () =>
      deriveCricketMoments({
        deliveries,
        scorecard,
        playerNamesById,
        activeCycleId: scorecard.match.cycleId,
      }),
    [deliveries, playerNamesById, scorecard],
  );

  const timeline = useMemo(
    () =>
      mergeChatTimeline({
        messages,
        moments,
      }),
    [messages, moments],
  );

  const oldestSeq = messages[0]?.chatSeq ?? null;
  const tailKey = timeline.at(-1)?.key ?? null;

  // Keep bottom alignment when container/content geometry changes while following live.
  useEffect(() => {
    const scrollEl = scrollRef.current;
    const contentEl = contentRef.current;
    if (!scrollEl || !contentEl || typeof ResizeObserver === 'undefined') return;

    const observer = new ResizeObserver(() => {
      if (isNearBottomRef.current && didInitialScrollRef.current) {
        scrollEl.scrollTop = scrollEl.scrollHeight;
      }
    });
    observer.observe(contentEl);
    observer.observe(scrollEl);
    return () => observer.disconnect();
  }, [messages.length > 0]);

  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el) return;

    const prependedOlder =
      prevOldestSeqRef.current !== null &&
      oldestSeq !== null &&
      oldestSeq < prevOldestSeqRef.current;

    if (prependedOlder) {
      const anchor = anchorRef.current;
      anchorRef.current = null;
      if (anchor) {
        const targetEl = el.querySelector<HTMLElement>(`[data-chat-seq="${anchor.seq}"]`);
        if (targetEl) {
          const newTop = targetEl.getBoundingClientRect().top;
          el.scrollTop += newTop - anchor.top;
        } else {
          const delta = el.scrollHeight - prevScrollHeightRef.current;
          if (delta > 0) el.scrollTop += delta;
        }
      } else {
        const delta = el.scrollHeight - prevScrollHeightRef.current;
        if (delta > 0) el.scrollTop += delta;
      }
    } else if (!didInitialScrollRef.current && timeline.length > 0) {
      el.scrollTop = el.scrollHeight;
      didInitialScrollRef.current = true;
    } else if (
      isNearBottom &&
      tailKey !== null &&
      prevTailKeyRef.current !== null &&
      tailKey !== prevTailKeyRef.current
    ) {
      el.scrollTop = el.scrollHeight;
    }

    if (messages.length === 0) {
      didInitialScrollRef.current = false;
    }

    prevOldestSeqRef.current = oldestSeq;
    prevTailKeyRef.current = tailKey;
    prevScrollHeightRef.current = el.scrollHeight;
  }, [isNearBottom, messages.length, oldestSeq, tailKey, timeline.length]);

  const handleScroll = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    prevScrollHeightRef.current = el.scrollHeight;
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    onNearBottomChange(distanceFromBottom <= 64);
  }, [onNearBottomChange]);

  const handleLoadOlderClick = useCallback(() => {
    const el = scrollRef.current;
    if (el) {
      prevScrollHeightRef.current = el.scrollHeight;
      const containerTop = el.getBoundingClientRect().top;
      const msgNodes = el.querySelectorAll<HTMLElement>('[data-chat-seq]');
      anchorRef.current = null;
      for (const node of msgNodes) {
        const rect = node.getBoundingClientRect();
        if (rect.bottom >= containerTop) {
          const seq = Number(node.dataset.chatSeq);
          if (Number.isFinite(seq)) {
            anchorRef.current = { seq, top: rect.top };
            break;
          }
        }
      }
    }
    onLoadOlder();
  }, [onLoadOlder]);

  const handleJumpToLatest = useCallback(() => {
    const el = scrollRef.current;
    if (el) {
      el.scrollTop = el.scrollHeight;
    }
    onNearBottomChange(true);
    onMarkRead();
  }, [onMarkRead, onNearBottomChange]);

  if (loadingInitial && messages.length === 0) {
    return (
      <div
        aria-label="Loading fan chat messages"
        className="flex-1 space-y-4 overflow-y-auto px-4 py-4 sm:px-5"
      >
        {[0, 1, 2, 3].map((i) => (
          <div key={i} className={`flex gap-2.5 ${i === 2 ? 'justify-end' : ''}`}>
            {i !== 2 && <Skeleton className="h-7 w-7 shrink-0 rounded-full" />}
            <div className="space-y-1.5">
              <Skeleton className="h-3 w-24" />
              <Skeleton className={`h-10 ${i % 2 === 0 ? 'w-52 sm:w-64' : 'w-40 sm:w-52'}`} />
            </div>
          </div>
        ))}
      </div>
    );
  }

  if (historyError && messages.length === 0) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center px-6 py-10 text-center">
        <p className="text-[14px] font-semibold text-[var(--text-primary)]">
          Couldn’t load earlier conversations.
        </p>
        <p className="mt-1 max-w-xs text-[13px] text-[var(--text-secondary)]">
          {historyError}
        </p>
        <button
          type="button"
          onClick={onRetryInitial}
          className="mt-4 inline-flex min-h-[40px] items-center justify-center rounded-[var(--radius-control)] bg-[var(--primary)] px-4 text-[13px] font-semibold text-[var(--primary-contrast)] transition-colors hover:bg-[var(--primary-hover)]"
        >
          Retry
        </button>
      </div>
    );
  }

  return (
    <div className="relative flex min-h-0 flex-1 flex-col">
      {/* Inline history-retry banner when live messages arrived while initial history failed */}
      {historyError && messages.length > 0 && (
        <div
          role="status"
          className="flex items-center justify-between gap-2 border-b border-[var(--warning-border)] bg-[var(--warning-soft)] px-4 py-1.5 text-[12px] text-[var(--warning)]"
        >
          <span>Couldn’t load earlier history. Showing live messages.</span>
          <button
            type="button"
            onClick={onRetryInitial}
            className="shrink-0 font-semibold underline underline-offset-2"
          >
            Retry
          </button>
        </div>
      )}

      <div
        ref={scrollRef}
        role="region"
        aria-label="Fan chat messages"
        tabIndex={0}
        onScroll={handleScroll}
        className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-3.5 py-3 focus-visible:outline-2 focus-visible:outline-inset focus-visible:outline-[var(--focus-ring)] sm:px-5"
      >
        <div ref={contentRef}>
          {messages.length === 0 ? (
            <div className="flex h-full min-h-[200px] flex-col items-center justify-center px-4 py-8 text-center">
              <svg
                aria-hidden="true"
                viewBox="0 0 120 72"
                fill="none"
                className="h-16 w-28 text-[var(--primary)]"
              >
                <path
                  d="M10 62C30 42 90 42 110 62"
                  stroke="currentColor"
                  strokeOpacity="0.3"
                  strokeWidth="2"
                  strokeDasharray="4 4"
                />
                <rect
                  x="22"
                  y="14"
                  width="44"
                  height="26"
                  rx="8"
                  fill="var(--surface-muted)"
                  stroke="var(--border-strong)"
                  strokeWidth="1.5"
                />
                <rect
                  x="54"
                  y="24"
                  width="44"
                  height="24"
                  rx="8"
                  fill="var(--primary-soft)"
                  stroke="currentColor"
                  strokeOpacity="0.5"
                  strokeWidth="1.5"
                />
                <circle cx="98" cy="16" r="6" fill="var(--live)" />
              </svg>
              <h3 className="mt-2 font-display text-[20px] font-bold tracking-[0.01em] text-[var(--text-primary)]">
                The stand is yours.
              </h3>
              <p className="mt-1 max-w-xs text-[13px] text-[var(--text-secondary)]">
                Start the conversation about this match.
              </p>
              <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
                {isAuthenticated ? (
                  <>
                    {onFocusComposer && (
                      <button
                        type="button"
                        onClick={onFocusComposer}
                        className="inline-flex min-h-[40px] items-center justify-center rounded-[var(--radius-control)] border border-[var(--border-strong)] bg-[var(--surface-muted)] px-4 text-[13px] font-semibold text-[var(--text-primary)] transition-colors hover:bg-[var(--surface-hover)]"
                      >
                        Start the conversation
                      </button>
                    )}
                    {onReactToLatestBall && (
                      <button
                        type="button"
                        onClick={onReactToLatestBall}
                        className="inline-flex min-h-[40px] items-center gap-1.5 rounded-[var(--radius-control)] bg-[var(--primary-soft)] px-3.5 text-[13px] font-semibold text-[var(--primary)] transition-colors hover:opacity-90"
                      >
                        <CornerUpLeft size={14} aria-hidden="true" />
                        <span>React to the latest ball</span>
                      </button>
                    )}
                  </>
                ) : (
                  <a
                    href={signInUrl}
                    className="inline-flex min-h-[40px] items-center justify-center rounded-[var(--radius-control)] bg-[var(--primary)] px-4 text-[13px] font-semibold text-[var(--primary-contrast)] transition-colors hover:bg-[var(--primary-hover)]"
                  >
                    Sign in to chat
                  </a>
                )}
              </div>
            </div>
          ) : (
            <>
              <div className="mb-2 flex flex-col items-center">
                {hasOlder ? (
                  <button
                    type="button"
                    onClick={handleLoadOlderClick}
                    disabled={loadingOlder}
                    className="inline-flex min-h-[36px] items-center gap-1.5 rounded-full border border-[var(--border)] bg-[var(--surface-muted)] px-3.5 py-1 text-[12px] font-semibold text-[var(--text-secondary)] transition-colors hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)] disabled:opacity-60"
                  >
                    <ChevronUp size={14} aria-hidden="true" />
                    <span>{loadingOlder ? 'Loading earlier messages…' : 'Load earlier messages'}</span>
                  </button>
                ) : (
                  <span className="py-1 text-[11.5px] font-medium text-[var(--text-muted)]">
                    Beginning of match chat
                  </span>
                )}

                {olderError && (
                  <div className="mt-1.5 flex items-center gap-2 text-[12px] text-[var(--danger)]">
                    <span>{olderError}</span>
                    <button
                      type="button"
                      onClick={handleLoadOlderClick}
                      className="font-semibold underline underline-offset-2"
                    >
                      Retry
                    </button>
                  </div>
                )}
              </div>

              <div className="pb-2">
                {(() => {
                  let prevMessage: PublicChatMessage | undefined;
                  return timeline.map((item) => {
                    if (item.type === 'moment') {
                      prevMessage = undefined;
                      return (
                        <ChatMomentCard
                          key={item.key}
                          moment={item.moment}
                          collapsedEarlierCount={item.collapsedEarlierCount}
                          isAuthenticated={isAuthenticated}
                          animateEntrance={
                            lastAnimatedBallSeq !== null &&
                            item.moment.ballSeq === lastAnimatedBallSeq
                          }
                          onReactToBall={onReactToBall}
                        />
                      );
                    }

                    const msg = item.message;
                    const showDateSeparator =
                      !prevMessage ||
                      getChatDateKey(prevMessage.createdAt) !== getChatDateKey(msg.createdAt);
                    const showUnreadDivider =
                      firstUnreadSeq !== null && msg.chatSeq === firstUnreadSeq;
                    const grouped =
                      !showDateSeparator &&
                      shouldGroupMessages(prevMessage, msg, firstUnreadSeq);
                    const isOwn = currentUserId !== null && msg.author.id === currentUserId;
                    prevMessage = msg;

                    return (
                      <div key={item.key} data-chat-seq={msg.chatSeq}>
                        {showDateSeparator && (
                          <div className="my-3 flex items-center gap-3" role="separator">
                            <span className="h-px flex-1 bg-[var(--border)]" />
                            <span className="text-[11px] font-semibold tracking-[0.04em] text-[var(--text-muted)] uppercase">
                              {formatChatDateLabel(msg.createdAt)}
                            </span>
                            <span className="h-px flex-1 bg-[var(--border)]" />
                          </div>
                        )}

                        {showUnreadDivider && (
                          <div className="my-2.5 flex items-center gap-2.5" role="separator">
                            <span className="h-px flex-1 bg-[var(--primary)] opacity-45" />
                            <span className="text-[11px] font-bold tracking-[0.04em] text-[var(--primary)] uppercase">
                              New messages
                            </span>
                            <span className="h-px flex-1 bg-[var(--primary)] opacity-45" />
                          </div>
                        )}

                        <ChatMessage
                          message={msg}
                          isOwnMessage={isOwn}
                          isGroupedWithPrevious={grouped}
                          animateEntrance={msg.chatSeq === lastAnimatedChatSeq}
                        />
                      </div>
                    );
                  });
                })()}
              </div>
            </>
          )}
        </div>
      </div>

      {/* Dedicated non-overlapping jump-to-latest bar above composer */}
      {!isNearBottom && messages.length > 0 && (
        <div className="flex items-center justify-center border-t border-[var(--border)] bg-[var(--surface-muted)] px-3 py-1">
          <button
            type="button"
            onClick={handleJumpToLatest}
            className="inline-flex min-h-[32px] items-center gap-1.5 rounded-full px-3 text-[12px] font-semibold text-[var(--primary)] transition-colors hover:bg-[var(--primary-soft)] focus-visible:outline-2 focus-visible:outline-[var(--focus-ring)]"
          >
            <ArrowDown size={13.5} aria-hidden="true" />
            <span>
              {unreadCount > 0
                ? `${unreadCount} new ${unreadCount === 1 ? 'message' : 'messages'} · Jump to latest`
                : 'Jump to latest'}
            </span>
          </button>
        </div>
      )}
    </div>
  );
});
