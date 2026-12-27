import { WifiOff } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
  ConnectionStatus,
  PublicBall,
  ScorecardResponse,
} from '../../types/liveMatch';
import type { PredictionStateResponse } from '../../types/predictions';
import type { useFanChat } from '../../hooks/useFanChat';
import type { LiveScoreOverlay } from '../../utils/liveMatchReducer';
import { createDeliveryReference } from '../../utils/chatDeliveryReference';
import { resolveDeliveryBattingTeam, type ChatMoment } from '../../utils/chatMoments';
import { ChatComposer } from './ChatComposer';
import { ChatHeader } from './ChatHeader';
import { ChatMatchPulse } from './ChatMatchPulse';
import { ChatMessageList } from './ChatMessageList';

export interface FanChatPanelProps {
  readonly sheet?: boolean;
  readonly chat: ReturnType<typeof useFanChat>;
  readonly connectionStatus: ConnectionStatus;
  readonly isAuthenticated: boolean;
  readonly currentUserId: string | null;
  readonly currentUserName: string | null;
  readonly scorecard: ScorecardResponse;
  readonly liveOverlay: LiveScoreOverlay | null;
  readonly feedDeliveries: readonly PublicBall[];
  readonly playerNamesById: ReadonlyMap<string, string>;
  readonly lastAnimatedSeq: number | null;
  readonly predictionState: PredictionStateResponse | null;
  readonly onOpenPredictions: () => void;
}

export function FanChatPanel({
  sheet,
  chat,
  connectionStatus,
  isAuthenticated,
  currentUserId,
  currentUserName,
  scorecard,
  liveOverlay,
  feedDeliveries,
  playerNamesById,
  lastAnimatedSeq,
  predictionState,
  onOpenPredictions,
}: FanChatPanelProps) {
  const {
    state: chatState,
    draft,
    setDraft,
    selectedReference,
    selectDeliveryReference,
    clearDeliveryReference,
    pendingSubmission,
    restorableSubmission,
    restoreFailedSubmission,
    feedback,
    rateLimitSecondsLeft,
    isNearBottom,
    updateNearBottom,
    markAsRead,
    submitDraft,
    retryLastFailedSend,
    dismissPending,
    retryInitialLoad,
    loadOlderMessages,
  } = chat;

  const panelRef = useRef<HTMLDivElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const didRevealOnEntryRef = useRef(false);
  const [isOfflineNav, setIsOfflineNav] = useState(() =>
    typeof navigator !== 'undefined' && navigator.onLine === false,
  );

  // One-time controlled tab-entry reveal so header, timeline, and composer are
  // visible together below the sticky header without ever re-scrolling on deliveries.
  useEffect(() => {
    if (didRevealOnEntryRef.current) return;
    didRevealOnEntryRef.current = true;
    const el = panelRef.current;
    if (!el || el.closest('dialog') || typeof window === 'undefined') return;
    requestAnimationFrame(() => {
      const rect = el.getBoundingClientRect();
      if (rect.bottom > window.innerHeight) {
        const targetTop = Math.max(0, window.scrollY + rect.top - 122);
        window.scrollTo({ top: targetTop, behavior: 'auto' });
      }
    });
  }, []);

  useEffect(() => {
    const onOnline = () => setIsOfflineNav(false);
    const onOffline = () => setIsOfflineNav(true);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, []);

  const handleFocusComposer = useCallback(() => {
    textareaRef.current?.focus();
  }, []);

  const handleSelectBall = useCallback(
    (ball: PublicBall, battingTeam: string) => {
      const ref = createDeliveryReference({
        ball,
        battingTeam,
        batterName: playerNamesById.get(ball.batterId) ?? null,
      });
      selectDeliveryReference(ref);
      requestAnimationFrame(() => textareaRef.current?.focus());
    },
    [playerNamesById, selectDeliveryReference],
  );

  const handleReactToMoment = useCallback(
    (moment: ChatMoment) => {
      handleSelectBall(moment.delivery, moment.battingTeam);
    },
    [handleSelectBall],
  );

  const latestBall = useMemo(
    () =>
      liveOverlay?.lastBall ??
      feedDeliveries.filter((b) => b.cycleId === scorecard.match.cycleId).at(-1) ??
      null,
    [feedDeliveries, liveOverlay?.lastBall, scorecard.match.cycleId],
  );

  const freeHitPending =
    liveOverlay?.freeHitPending ?? scorecard.currentInnings?.freeHitPending ?? false;

  const latestBallBattingTeam = latestBall
    ? resolveDeliveryBattingTeam(latestBall, scorecard)
    : scorecard.currentInnings?.battingTeam ?? scorecard.match.teamA;

  const handleReactToLatestBall = useCallback(() => {
    if (!latestBall) return;
    handleSelectBall(latestBall, latestBallBattingTeam);
  }, [handleSelectBall, latestBall, latestBallBattingTeam]);

  const handleLoadOlder = useCallback(() => {
    void loadOlderMessages();
  }, [loadOlderMessages]);

  return (
    <div
      ref={panelRef}
      className="grid scroll-mt-[122px] grid-cols-1 items-start gap-5 lg:grid-cols-[minmax(0,2fr)_minmax(280px,1fr)]"
    >
      <section
        aria-label="Fan Chat conversation"
        style={sheet ? { height: 'min(74dvh, 660px)', minHeight: 0 } : undefined}
        className="surface-card flex h-[calc(100dvh-148px)] min-h-[380px] max-h-[680px] flex-col overflow-hidden lg:h-[calc(100dvh-210px)] lg:min-h-[440px] lg:max-h-[700px]"
      >
        <ChatHeader
          connectionStatus={connectionStatus}
          historyError={chatState.historyError}
          messages={chatState.messages}
          hasOlder={chatState.hasOlder}
        />

        {(connectionStatus === 'offline' || isOfflineNav) && (
          <div
            role="status"
            className="flex items-center gap-2 border-b border-[var(--warning-border)] bg-[var(--warning-soft)] px-4 py-1.5 text-[12px] font-medium text-[var(--warning)]"
          >
            <WifiOff size={13.5} aria-hidden="true" className="shrink-0" />
            <span>
              {draft.length > 0 || selectedReference
                ? "You're offline. Your draft is safe."
                : "You're offline. Messages will resume when you reconnect."}
            </span>
          </div>
        )}
        {connectionStatus === 'reconnecting' && !isOfflineNav && (
          <div
            role="status"
            className="border-b border-[var(--warning-border)] bg-[var(--warning-soft)] px-4 py-1.5 text-[12px] font-medium text-[var(--warning)]"
          >
            Reconnecting to fan chat…
          </div>
        )}

        <ChatMessageList
          messages={chatState.messages}
          deliveries={feedDeliveries}
          scorecard={scorecard}
          playerNamesById={playerNamesById}
          currentUserId={currentUserId}
          isAuthenticated={isAuthenticated}
          loadingInitial={chatState.loadingInitial}
          loadingOlder={chatState.loadingOlder}
          historyError={chatState.historyError}
          olderError={chatState.olderError}
          hasOlder={chatState.hasOlder}
          unreadCount={chatState.unreadCount}
          firstUnreadSeq={chatState.firstUnreadSeq}
          lastAnimatedChatSeq={chatState.lastAnimatedChatSeq}
          lastAnimatedBallSeq={lastAnimatedSeq}
          isNearBottom={isNearBottom}
          onNearBottomChange={updateNearBottom}
          onLoadOlder={handleLoadOlder}
          onRetryInitial={retryInitialLoad}
          onMarkRead={markAsRead}
          onFocusComposer={handleFocusComposer}
          onReactToBall={handleReactToMoment}
          onReactToLatestBall={latestBall ? handleReactToLatestBall : undefined}
          signInUrl={`/login?next=${encodeURIComponent('/?tab=chat')}`}
        />

        <ChatComposer
          isAuthenticated={isAuthenticated}
          currentUserId={currentUserId}
          currentUserName={currentUserName}
          draft={draft}
          selectedReference={selectedReference}
          latestBall={latestBall}
          freeHitPending={freeHitPending}
          pendingSubmission={pendingSubmission}
          restorableSubmission={restorableSubmission}
          feedback={feedback}
          rateLimitSecondsLeft={rateLimitSecondsLeft}
          textareaRef={textareaRef}
          onDraftChange={setDraft}
          onClearReference={clearDeliveryReference}
          onReactToLatestBall={latestBall ? handleReactToLatestBall : undefined}
          onRestoreFailedSubmission={restoreFailedSubmission}
          onSubmit={submitDraft}
          onRetryFailed={retryLastFailedSend}
          onDismissPending={dismissPending}
        />
      </section>

      {!sheet && <ChatMatchPulse
        scorecard={scorecard}
        liveOverlay={liveOverlay}
        feedDeliveries={feedDeliveries}
        playerNamesById={playerNamesById}
        lastAnimatedSeq={lastAnimatedSeq}
        predictionState={predictionState}
        isAuthenticated={isAuthenticated}
        onReactToLatestBall={handleSelectBall}
        onOpenPredictions={onOpenPredictions}
      />}
    </div>
  );
}
export default FanChatPanel;
