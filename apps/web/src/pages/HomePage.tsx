import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { DEMO_MATCH_ID } from '@krikbuzz/shared';
import { Check, Share2 } from 'lucide-react';
import { useSearchParams } from 'react-router-dom';
import { Button } from '../components/common/Button';
import { ErrorState } from '../components/common/ErrorState';
import { Skeleton } from '../components/common/Skeleton';
import { AppLayout } from '../components/layout/AppLayout';
import { LeaderboardPreview } from '../components/leaderboard/LeaderboardPreview';
import { ChatPreview } from '../components/chat/ChatPreview';
import { CommentaryFeed } from '../components/matches/CommentaryFeed';
import { ConnectionStatus } from '../components/matches/ConnectionStatus';
import { FullScorecard } from '../components/matches/FullScorecard';
import { InningsInsights } from '../components/matches/InningsInsights';
import { LiveBatters } from '../components/matches/LiveBatters';
import { MatchDetails } from '../components/matches/MatchDetails';
import { MatchNavigation, type MatchTab } from '../components/matches/MatchNavigation';
import { MatchScoreboard } from '../components/matches/MatchScoreboard';
import { StickyScoreboard } from '../components/matches/StickyScoreboard';
import { PredictionCard } from '../components/predictions/PredictionCard';
import { PredictionResult } from '../components/predictions/PredictionResult';
import { useAuth } from '../hooks/useAuth';
import { useFanChat } from '../hooks/useFanChat';
import { useLeaderboard, type LeaderboardViewMode } from '../hooks/useLeaderboard';
import { useLiveMatch } from '../hooks/useLiveMatch';
import { usePredictions } from '../hooks/usePredictions';
import type { WsChatMessageFrame, WsChatResetFrame } from '../types/chat';
import type { WsPredictionsUpdatedFrame } from '../types/predictions';
import { deriveCricketMoments } from '../utils/chatMoments';
import { getTeamAbbreviation } from '../utils/format';
import { computeRunRate, formatCompactChase } from '../utils/scoreFormat';

const PredictionsPanel = lazy(() =>
  import('../components/predictions/PredictionsPanel').then((m) => ({ default: m.PredictionsPanel })),
);
const LeaderboardPanel = lazy(() =>
  import('../components/leaderboard/LeaderboardPanel').then((m) => ({ default: m.LeaderboardPanel })),
);
const FanChatPanel = lazy(() =>
  import('../components/chat/FanChatPanel').then((m) => ({ default: m.FanChatPanel })),
);

function parseTabParam(raw: string | null): MatchTab {
  if (raw === 'scorecard' || raw === 'predictions' || raw === 'leaderboard' || raw === 'chat' || raw === 'info') {
    return raw;
  }
  return 'live';
}

function toLeaderboardViewMode(tab: MatchTab): LeaderboardViewMode {
  if (tab === 'leaderboard') return 'full';
  if (tab === 'live' || tab === 'predictions') return 'preview';
  return 'inactive';
}

export function HomePage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const activeTab = parseTabParam(searchParams.get('tab'));
  const { token: authToken, user: authUser, isAuthenticated, expireSession } = useAuth();

  const chatBridgeRef = useRef<{
    getChatSince: () => number | undefined;
    onChatLiveEdge: () => void;
    onChatMessage: (event: WsChatMessageFrame) => void;
    onChatReset: (event: WsChatResetFrame) => void;
  }>({
    getChatSince: () => undefined,
    onChatLiveEdge: () => {},
    onChatMessage: () => {},
    onChatReset: () => {},
  });

  const predBridgeRef = useRef<{
    onUpdated: (event: WsPredictionsUpdatedFrame) => void;
    onSynchronized: (isReconnect: boolean) => void;
  }>({
    onUpdated: () => {},
    onSynchronized: () => {},
  });

  const { state, announcement, recoveryNotice, retry } = useLiveMatch(DEMO_MATCH_ID, {
    subscribePredictions: true,
    subscribeChat: true,
    getChatSince: () => chatBridgeRef.current.getChatSince(),
    onChatLiveEdge: () => chatBridgeRef.current.onChatLiveEdge(),
    onChatMessage: (event) => chatBridgeRef.current.onChatMessage(event),
    onChatReset: (event) => chatBridgeRef.current.onChatReset(event),
    onPredictionsUpdated: (event) => predBridgeRef.current.onUpdated(event),
    onSynchronized: (isReconnect) => predBridgeRef.current.onSynchronized(isReconnect),
  });

  const chat = useFanChat({
    matchId: DEMO_MATCH_ID,
    token: authToken,
    currentUserId: authUser?.id ?? null,
    isChatTabActive: activeTab === 'chat',
    onAuthExpired: () => expireSession('Your session expired. Please sign in again.'),
  });

  const predictions = usePredictions({
    matchId: DEMO_MATCH_ID,
    cursorEpoch: state.cursorEpoch,
    scorecard: state.scorecard,
  });

  const leaderboard = useLeaderboard({
    matchId: DEMO_MATCH_ID,
    cursorEpoch: state.cursorEpoch,
    viewMode: toLeaderboardViewMode(activeTab),
  });

  const lastPredictionNotice = useRef(0);
  useLayoutEffect(() => { lastPredictionNotice.current = 0; }, [state.cursorEpoch]);
  const lastBall = state.feedDeliveries.at(-1);
  const { handlePredictionsUpdated } = predictions;
  const { handleLeaderboardInvalidated } = leaderboard;
  useEffect(() => {
    if (state.connectionStatus !== 'live' || !lastBall?.isLegal || lastBall.ball !== 6) return;
    const timer = setTimeout(() => {
      if (lastPredictionNotice.current < lastBall.seq) {
        handlePredictionsUpdated(lastBall.seq);
        handleLeaderboardInvalidated(lastBall.seq);
      }
    }, 400);
    return () => clearTimeout(timer);
  }, [lastBall, state.connectionStatus, handleLeaderboardInvalidated, handlePredictionsUpdated]);

  predBridgeRef.current = {
    onUpdated: (event) => {
      lastPredictionNotice.current = event.asOfSeq;
      handlePredictionsUpdated(event.asOfSeq);
      if (event.leaderboardChanged) {
        leaderboard.handleLeaderboardInvalidated(event.asOfSeq);
      }
    },
    onSynchronized: (isReconnect) => {
      predictions.handleLiveSynchronized();
      leaderboard.handleLiveSynchronized(isReconnect);
    },
  };

  chatBridgeRef.current = {
    getChatSince: chat.getChatSince,
    onChatLiveEdge: chat.retryInitialLoad,
    onChatMessage: chat.handleWsChatMessage,
    onChatReset: chat.handleWsChatReset,
  };

  const { dismissResultReveal } = predictions;
  useLayoutEffect(() => {
    dismissResultReveal();
  }, [activeTab, dismissResultReveal]);

  const [shareFeedback, setShareFeedback] = useState<string | null>(null);
  const [showSticky, setShowSticky] = useState(false);
  const scoreboardRef = useRef<HTMLDivElement | null>(null);
  const feedbackTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (feedbackTimerRef.current) clearTimeout(feedbackTimerRef.current);
    };
  }, []);

  useEffect(() => {
    const el = scoreboardRef.current;
    if (!el || typeof IntersectionObserver === 'undefined') return;

    const observer = new IntersectionObserver(
      (entries) => {
        const entry = entries[0];
        if (entry) {
          setShowSticky(!entry.isIntersecting);
        }
      },
      { threshold: 0.15, rootMargin: '-68px 0px 0px 0px' },
    );

    observer.observe(el);
    return () => observer.disconnect();
  }, [state.initialized]);

  const handleSelectTab = useCallback(
    (tab: MatchTab) => {
      const next = new URLSearchParams(searchParams);
      if (tab === 'live') {
        next.delete('tab');
      } else {
        next.set('tab', tab);
      }
      setSearchParams(next, { replace: false });
    },
    [searchParams, setSearchParams],
  );

  const showShareMessage = useCallback((message: string) => {
    setShareFeedback(message);
    if (feedbackTimerRef.current) clearTimeout(feedbackTimerRef.current);
    feedbackTimerRef.current = setTimeout(() => {
      setShareFeedback(null);
    }, 2800);
  }, []);

  const handleShare = useCallback(async () => {
    const shareUrl = window.location.href;
    const matchTitle = state.scorecard
      ? `${state.scorecard.match.teamA} vs ${state.scorecard.match.teamB} — Krikbuzz Live`
      : 'Krikbuzz Live — Match Centre';

    if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
      try {
        await navigator.share({
          title: matchTitle,
          text: `Follow ${matchTitle}`,
          url: shareUrl,
        });
        return;
      } catch (error) {
        if (error instanceof DOMException && error.name === 'AbortError') return;
      }
    }

    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      try {
        await navigator.clipboard.writeText(shareUrl);
        showShareMessage('Match link copied');
        return;
      } catch {
        showShareMessage('Copy unavailable');
        return;
      }
    }

    showShareMessage('Share not supported');
  }, [showShareMessage, state.scorecard]);

  // Build player ID -> display name lookup from authoritative scorecard data.
  const playerNamesById = useMemo(() => {
    const map = new Map<string, string>();
    const sc = state.scorecard;
    if (!sc) return map;

    const addInnings = (inn: NonNullable<typeof sc.currentInnings> | (typeof sc.completedInnings)[number]) => {
      for (const b of inn.battingScorecard) map.set(b.playerId, b.name);
      for (const bw of inn.bowlingScorecard) map.set(bw.playerId, bw.name);
      for (const fow of inn.fallOfWickets) map.set(fow.dismissedBatterId, fow.dismissedBatterName);
    };

    for (const c of sc.completedInnings) addInnings(c);
    if (sc.currentInnings) {
      addInnings(sc.currentInnings);
      map.set(sc.currentInnings.striker.id, sc.currentInnings.striker.name);
      map.set(sc.currentInnings.nonStriker.id, sc.currentInnings.nonStriker.name);
      map.set(sc.currentInnings.currentBowler.id, sc.currentInnings.currentBowler.name);
    }
    return map;
  }, [state.scorecard]);

  const scorecard = state.scorecard;
  const latestChatMoment = useMemo(() => {
    if (!scorecard) return null;
    const moments = deriveCricketMoments({
      deliveries: state.feedDeliveries,
      scorecard,
      playerNamesById,
      activeCycleId: scorecard.match.cycleId,
    });
    return moments.at(-1) ?? null;
  }, [playerNamesById, scorecard, state.feedDeliveries]);
  const overlay = state.liveOverlay;
  const currentInnings = scorecard?.currentInnings ?? null;
  const completedInnings = scorecard?.completedInnings ?? [];

  const activeRuns = overlay?.runs ?? currentInnings?.runs ?? null;
  const activeWickets = overlay?.wickets ?? currentInnings?.wickets ?? null;
  const activeLegalBalls = overlay?.legalBalls ?? currentInnings?.legalBalls ?? null;
  const activeOvers = overlay?.overs ?? currentInnings?.overs ?? null;
  const activeRunRate =
    activeRuns !== null && activeLegalBalls !== null
      ? computeRunRate(activeRuns, activeLegalBalls)
      : currentInnings?.currentRunRate ?? null;
  const activeInningsNumber = overlay?.innings ?? currentInnings?.inningsNumber ?? null;
  const activeBattingTeam =
    currentInnings && (!overlay || overlay.innings === currentInnings.inningsNumber)
      ? currentInnings.battingTeam
      : activeInningsNumber === 2
        ? scorecard?.match.teamB ?? 'Australia'
        : scorecard?.match.teamA ?? 'India';

  const battingTeamByInnings = useMemo(() => {
    const map = new Map<1 | 2, string>();
    for (const c of completedInnings) {
      map.set(c.inningsNumber, c.battingTeam);
    }
    if (currentInnings) {
      map.set(currentInnings.inningsNumber, currentInnings.battingTeam);
    }
    return map;
  }, [completedInnings, currentInnings]);

  const firstInningsSummary = useMemo(
    () => completedInnings.find((i) => i.inningsNumber === 1) ?? null,
    [completedInnings],
  );

  const freeHitPending = overlay?.freeHitPending ?? currentInnings?.freeHitPending ?? false;

  useEffect(() => {
    if (!scorecard) return;
    if (scorecard.match.status === 'live' && activeRuns !== null && activeWickets !== null) {
      const abbr = getTeamAbbreviation(activeBattingTeam);
      document.title = `${abbr} ${activeRuns}/${activeWickets} (${activeOvers ?? '0.0'}) — ${scorecard.match.teamA} vs ${scorecard.match.teamB} | Krikbuzz Live`;
    } else {
      document.title = `${scorecard.match.teamA} vs ${scorecard.match.teamB} | Krikbuzz Live`;
    }
  }, [activeBattingTeam, activeOvers, activeRuns, activeWickets, scorecard]);
  const staleInningsPending =
    overlay !== null &&
    scorecard !== null &&
    (overlay.cycleId !== scorecard.match.cycleId ||
      (currentInnings !== null && overlay.innings !== currentInnings.inningsNumber));

  const stickySituation = useMemo(() => {
    if (!scorecard) return '';
    if (scorecard.match.status === 'completed' && scorecard.result) {
      return scorecard.result.description;
    }
    if (
      activeInningsNumber === 2 &&
      currentInnings?.target !== null &&
      currentInnings?.target !== undefined &&
      activeRuns !== null
    ) {
      const legalBalls = overlay?.legalBalls ?? currentInnings.legalBalls;
      return formatCompactChase({
        runsRequired: Math.max(0, currentInnings.target - activeRuns),
        ballsRemaining: Math.max(0, 120 - legalBalls),
      });
    }
    return `${activeBattingTeam} batting`;
  }, [activeBattingTeam, activeInningsNumber, activeRuns, currentInnings, overlay, scorecard]);

  return (
    <AppLayout>
      {/* Polite screen-reader live announcement for newly committed deliveries */}
      <div className="sr-only" aria-live="polite" aria-atomic="true">
        {announcement}
      </div>
      <div className="sr-only" aria-live="polite" aria-atomic="true">
        {chat.chatAnnouncement}
      </div>

      {scorecard && (
        <StickyScoreboard
          visible={showSticky}
          matchStatus={scorecard.match.status}
          connectionStatus={state.connectionStatus}
          battingTeam={activeBattingTeam}
          runs={activeRuns}
          wickets={activeWickets}
          overs={activeOvers}
          currentRunRate={activeRunRate}
          situationText={stickySituation}
          onReturnToTop={() => {
            window.scrollTo({ top: 0, behavior: 'smooth' });
          }}
        />
      )}

      <div className="container-shell space-y-3 py-3 sm:space-y-5 sm:py-5">
        {/* Compact editorial match heading row */}
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <h1 className="text-[20px] font-bold tracking-[-0.02em] text-[var(--text-primary)] sm:text-[24px]">
              {scorecard ? `${scorecard.match.teamA} vs ${scorecard.match.teamB}` : 'Match Centre'}
            </h1>
            {state.initialized && (
              <ConnectionStatus status={state.connectionStatus} onRetry={retry} compact />
            )}
            {recoveryNotice && (
              <span
                role="status"
                className="rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-0.5 text-[12px] font-medium text-emerald-600 dark:text-emerald-300"
              >
                {recoveryNotice}
              </span>
            )}
          </div>

          <div className="flex items-center gap-2.5">
            {shareFeedback && (
              <span
                role="status"
                aria-live="polite"
                className="inline-flex items-center gap-1 rounded-[var(--radius-control)] border border-[var(--success-border)] bg-[var(--success-soft)] px-2.5 py-1 text-[12px] font-medium text-[var(--success)]"
              >
                <Check size={13} aria-hidden="true" />
                {shareFeedback}
              </span>
            )}
            <Button
              variant="secondary"
              size="sm"
              onClick={handleShare}
              disabled={!scorecard}
              aria-label="Share match link"
            >
              <Share2 size={14} aria-hidden="true" />
              <span>Share</span>
            </Button>
          </div>
        </div>

        {/* Initial loading skeleton */}
        {!state.initialized && !state.errorMessage && (
          <div className="space-y-5" aria-label="Loading match">
            <div className="scoreboard-shell p-5 sm:p-7">
              <div className="flex items-center justify-between">
                <Skeleton className="h-4 w-32 bg-white/15" />
                <Skeleton className="h-5 w-20 rounded-full bg-white/15" />
              </div>
              <div className="my-6 flex items-center justify-between gap-4">
                <Skeleton className="h-16 w-40 bg-white/15" />
                <Skeleton className="h-16 w-40 bg-white/15" />
              </div>
              <Skeleton className="h-4 w-56 bg-white/15" />
            </div>
            <div className="grid gap-5 lg:grid-cols-[minmax(0,1.8fr)_minmax(280px,1fr)]">
              <Skeleton className="h-64 w-full" />
              <Skeleton className="h-64 w-full" />
            </div>
          </div>
        )}

        {/* Initial bootstrap error */}
        {!state.initialized && state.errorMessage && (
          <ErrorState
            title={state.connectionStatus === 'offline' ? "You're offline" : 'Unable to load match'}
            message={state.errorMessage}
            onRetry={retry}
          />
        )}

        {/* Ready match UI */}
        {scorecard && (
          <>
            {(state.connectionStatus === 'offline' || state.connectionStatus === 'unavailable') && (
              <div
                role="status"
                className="flex flex-wrap items-center justify-between gap-2 rounded-[12px] border border-[var(--warning-border)] bg-[var(--warning-soft)] px-4 py-2.5 text-[13px] text-[var(--warning)]"
              >
                <span>
                  {state.connectionStatus === 'offline'
                    ? "You're offline. Showing the last received score."
                    : 'Live connection temporarily unavailable. Showing last received score.'}
                </span>
                <button
                  type="button"
                  onClick={retry}
                  className="font-semibold underline underline-offset-2"
                >
                  Reconnect
                </button>
              </div>
            )}

            <div ref={scoreboardRef}>
              <MatchScoreboard
                match={scorecard.match}
                currentInnings={currentInnings}
                completedInnings={completedInnings}
                liveOverlay={overlay}
                feedDeliveries={state.feedDeliveries}
                result={scorecard.result}
                connectionStatus={state.connectionStatus}
                lastAnimatedSeq={state.lastAnimatedSeq}
                playerNamesById={playerNamesById}
              />
            </div>

            <MatchNavigation
              activeTab={activeTab}
              onSelectTab={handleSelectTab}
              chatUnreadCount={chat.state.unreadCount}
            />

            <div
              role="tabpanel"
              id={`tabpanel-${activeTab}`}
              aria-labelledby={`tab-${activeTab}`}
            >
              {activeTab === 'live' && (
                <div className="grid grid-cols-1 items-start gap-5 lg:grid-cols-[minmax(0,1.85fr)_minmax(290px,1fr)] lg:grid-rows-[auto_1fr]">
                  <div className="order-1 min-w-0 space-y-4 lg:order-none lg:col-start-2 lg:row-start-1">
                    <PredictionCard
                      variant="compact"
                      predictionState={predictions.predictionState}
                      loading={predictions.loading}
                      syncing={predictions.syncing}
                      stateError={predictions.stateError}
                      connectionStatus={state.connectionStatus}
                      scorecard={scorecard}
                      liveOverlay={overlay}
                      feedDeliveries={state.feedDeliveries}
                      selectedBucket={predictions.selectedBucket}
                      submitting={predictions.submitting}
                      submitError={predictions.submitError}
                      ambiguousSubmitError={predictions.ambiguousSubmitError}
                      transitionNotice={predictions.transitionNotice}
                      onSelectBucket={predictions.selectBucket}
                      onLockIn={predictions.lockInPrediction}
                      onRetryLoad={predictions.retryLoad}
                      onDismissTransitionNotice={predictions.dismissTransitionNotice}
                      onOpenPredictionsTab={() => handleSelectTab('predictions')}
                    />
                    {predictions.newlySettledResult && (
                      <PredictionResult
                        result={predictions.newlySettledResult}
                        onDismiss={predictions.dismissResultReveal}
                      />
                    )}
                  </div>

                  <div className="order-2 min-w-0 space-y-5 lg:order-none lg:col-start-1 lg:row-span-2 lg:row-start-1">
                    <LiveBatters
                      innings={currentInnings}
                      freeHitPending={freeHitPending}
                      staleInningsPending={staleInningsPending}
                    />
                    <CommentaryFeed
                      deliveriesOldestFirst={state.feedDeliveries}
                      playerNamesById={playerNamesById}
                      battingTeamByInnings={battingTeamByInnings}
                      firstInningsSummary={firstInningsSummary}
                      lastAnimatedSeq={state.lastAnimatedSeq}
                    />
                  </div>

                  <div className="order-3 min-w-0 space-y-5 lg:order-none lg:col-start-2 lg:row-start-2">
                    <LeaderboardPreview
                      entries={leaderboard.entries}
                      totalParticipants={leaderboard.totalParticipants}
                      loading={leaderboard.loading}
                      stale={leaderboard.stale}
                      error={leaderboard.error}
                      onRetry={leaderboard.retry}
                      connectionStatus={state.connectionStatus}
                      onViewStandings={() => handleSelectTab('leaderboard')}
                      onGoToPredictions={() => handleSelectTab('predictions')}
                    />
                    <ChatPreview
                      messages={chat.state.messages}
                      loading={chat.state.loadingInitial}
                      historyError={chat.state.historyError}
                      connectionStatus={state.connectionStatus}
                      unreadCount={chat.state.unreadCount}
                      currentUserId={authUser?.id ?? null}
                      latestMoment={latestChatMoment}
                      onOpenChat={() => handleSelectTab('chat')}
                    />
                    <InningsInsights
                      innings={currentInnings}
                      liveOverlay={overlay}
                      feedDeliveries={state.feedDeliveries}
                    />
                    <MatchDetails
                      match={scorecard.match}
                      cycleNumber={scorecard.match.cycleNumber}
                      inningsNumber={activeInningsNumber}
                    />
                  </div>
                </div>
              )}

              {activeTab === 'scorecard' && (
                <FullScorecard
                  currentInnings={currentInnings}
                  completedInnings={completedInnings}
                  result={scorecard.result}
                  teamA={scorecard.match.teamA}
                  teamB={scorecard.match.teamB}
                  playerNamesById={playerNamesById}
                />
              )}

              {activeTab === 'predictions' && (
                <Suspense fallback={<Skeleton className="h-72 w-full" />}>
                  <PredictionsPanel
                    predictionState={predictions.predictionState}
                    personalStats={leaderboard.personalStats}
                    loading={predictions.loading}
                    syncing={predictions.syncing}
                    stateError={predictions.stateError}
                    connectionStatus={state.connectionStatus}
                    scorecard={scorecard}
                    liveOverlay={overlay}
                    feedDeliveries={state.feedDeliveries}
                    selectedBucket={predictions.selectedBucket}
                    submitting={predictions.submitting}
                    submitError={predictions.submitError}
                    ambiguousSubmitError={predictions.ambiguousSubmitError}
                    newlySettledResult={predictions.newlySettledResult}
                    transitionNotice={predictions.transitionNotice}
                    onSelectBucket={predictions.selectBucket}
                    onLockIn={predictions.lockInPrediction}
                    onRetryLoad={predictions.retryLoad}
                    onDismissResultReveal={predictions.dismissResultReveal}
                    onDismissTransitionNotice={predictions.dismissTransitionNotice}
                  />
                </Suspense>
              )}

              {activeTab === 'leaderboard' && (
                <Suspense fallback={<Skeleton className="h-72 w-full" />}>
                  <LeaderboardPanel
                    leaderboard={leaderboard}
                    connectionStatus={state.connectionStatus}
                    hasPendingPrediction={Boolean(
                      predictions.predictionState?.myPrediction ||
                        predictions.predictionState?.activePrediction,
                    )}
                    onGoToPredictions={() => handleSelectTab('predictions')}
                  />
                </Suspense>
              )}

              {activeTab === 'chat' && (
                <Suspense fallback={<Skeleton className="h-[440px] w-full" />}>
                  <FanChatPanel
                    chat={chat}
                    connectionStatus={state.connectionStatus}
                    isAuthenticated={isAuthenticated}
                    currentUserId={authUser?.id ?? null}
                    currentUserName={authUser?.name ?? null}
                    scorecard={scorecard}
                    liveOverlay={overlay}
                    feedDeliveries={state.feedDeliveries}
                    playerNamesById={playerNamesById}
                    lastAnimatedSeq={state.lastAnimatedSeq}
                    predictionState={predictions.predictionState}
                    onOpenPredictions={() => handleSelectTab('predictions')}
                  />
                </Suspense>
              )}

              {activeTab === 'info' && (
                <MatchDetails
                  match={scorecard.match}
                  cycleNumber={scorecard.match.cycleNumber}
                  inningsNumber={activeInningsNumber}
                  currentInnings={currentInnings}
                  completedInnings={completedInnings}
                  showSquads
                />
              )}
            </div>
          </>
        )}
      </div>
    </AppLayout>
  );
}
