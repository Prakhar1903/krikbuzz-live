import { lazyPanel } from '../utils/lazyPanel';
import { InstallPrompt } from '../pwa/InstallPrompt';
import { offlineSnapshot, formatSavedAt, type ScorecardSnapshotEnvelope } from '../utils/offlineSnapshot';
import { Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { DEMO_MATCH_ID } from '@krikbuzz/shared';
import { Sparkles, PanelTopClose, Check, Share2, Scan, Minimize2, MessagesSquare, ChevronRight, Crosshair } from 'lucide-react';
import { useSearchParams } from 'react-router-dom';
import { Button } from '../components/common/Button';
import { ErrorState } from '../components/common/ErrorState';
import { Skeleton } from '../components/common/Skeleton';
import { AppLayout } from '../components/layout/AppLayout';
import { CommentaryFeed } from '../components/matches/CommentaryFeed';
import { ConnectionStatus } from '../components/matches/ConnectionStatus';
import { LiveBatters } from '../components/matches/LiveBatters';
import { MatchDetails } from '../components/matches/MatchDetails';
import { useViewingPreference } from '../hooks/useViewingPreference';
import { MatchNavigation, isPrimaryTab, type MatchTab } from '../components/matches/MatchNavigation';
import { MatchScoreboard } from '../components/matches/MatchScoreboard';

import { StickyScoreboard } from '../components/matches/StickyScoreboard';
import type { PlayerRosterOption } from '../types/players';
import { ChatPreview } from '../components/chat/ChatPreview';
import { PredictionCard } from '../components/predictions/PredictionCard';
import { PredictionResult } from '../components/predictions/PredictionResult';
import { useAskMatch } from '../hooks/useAskMatch';
import { useAuth } from '../hooks/useAuth';
import { useFanChat } from '../hooks/useFanChat';
import { useInningsSummaries } from '../hooks/useInningsSummaries';
import { useWicketPush } from '../hooks/useWicketPush';
import { WicketPushToggle } from '../components/matches/WicketPushToggle';
import { useLeaderboard, type LeaderboardViewMode } from '../hooks/useLeaderboard';
import { useLiveMatch } from '../hooks/useLiveMatch';
import { useLiveDeliveryMoment } from '../hooks/useLiveDeliveryMoment';
import { usePredictions } from '../hooks/usePredictions';
import type { WsChatMessageFrame, WsChatResetFrame } from '../types/chat';
import type { WsInningsSummaryUpdatedFrame } from '../types/inningsSummary';
import type { WsPredictionsUpdatedFrame } from '../types/predictions';
import { deriveCricketMoments } from '../utils/chatMoments';
import { createDeliveryReference } from '../utils/chatDeliveryReference';
import { getTeamAbbreviation } from '../utils/format';
import { computeRunRate, formatCompactChase } from '../utils/scoreFormat';

const LiveChatSheet = lazyPanel(() =>
  import('../components/chat/LiveChatSheet').then((m) => ({ default: m.LiveChatSheet })),
);
const PlayerProfileDrawer = lazyPanel(() => import('../components/players/PlayerProfileDrawer').then(m=>({default:m.PlayerProfileDrawer})));
const FullScorecard = lazyPanel(() =>
  import('../components/matches/FullScorecard').then((m) => ({ default: m.FullScorecard })),
);
const PredictionsPanel = lazyPanel(() =>
  import('../components/predictions/PredictionsPanel').then((m) => ({ default: m.PredictionsPanel })),
);
const LeaderboardPanel = lazyPanel(() =>
  import('../components/leaderboard/LeaderboardPanel').then((m) => ({ default: m.LeaderboardPanel })),
);
const FanChatPanel = lazyPanel(() =>
  import('../components/chat/FanChatPanel').then((m) => ({ default: m.FanChatPanel })),
);
const AskMatchPanel = lazyPanel(() =>
  import('../components/ask/AskMatchPanel').then((m) => ({ default: m.AskMatchPanel })),
);
const InningsRecapPanel = lazyPanel(() =>
  import('../components/innings-summary/InningsRecapPanel').then((m) => ({
    default: m.InningsRecapPanel,
  })),
);
import type { AnalyticsView } from '../components/matches/AnalyticsPanel';

const AnalyticsPanel = lazyPanel(() =>
  import('../components/matches/AnalyticsPanel').then((m) => ({
    default: m.AnalyticsPanel,
  })),
);

function parseAnalyticsViewParam(raw: string | null): AnalyticsView {
  return raw === 'pitch' || raw === 'trajectory' || raw === 'trends' || raw === 'stadium'
    ? raw
    : 'wagon';
}

function parseTabParam(raw: string | null): MatchTab {
  if (
    raw === 'scorecard' ||
    raw === 'analytics' ||
    raw === 'predictions' ||
    raw === 'leaderboard' ||
    raw === 'chat' ||
    raw === 'ask' ||
    raw === 'recap' ||
    raw === 'info'
  ) {
    return raw;
  }
  return 'live';
}

function toLeaderboardViewMode(tab: MatchTab): LeaderboardViewMode {
  if (tab === 'predictions' || tab === 'leaderboard') return tab;
  return 'background';
}

export function HomePage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const activeTab = parseTabParam(searchParams.get('tab'));
  const activeAnalyticsView = parseAnalyticsViewParam(searchParams.get('view'));
  const selectedPlayerId = searchParams.get('player');
  const [focusMode, setFocusMode] = useViewingPreference('focus', ['on', 'off'] as const, 'off');
  const [layout, setLayout] = useViewingPreference('scoreboard', ['full', 'compact'] as const, 'full');
  const compact = activeTab !== 'live' && layout === 'compact';
  const [chatOpen, setChatOpen] = useState(false);
  const closeChat = useCallback(() => setChatOpen(false), []);
  const focused = activeTab === 'live' && focusMode === 'on';
  useEffect(() => {
    if (activeTab !== 'live') {
      setChatOpen(false);
    }
  }, [activeTab]);
  useEffect(() => {
    if (!focused || selectedPlayerId) return;
    const exit = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !event.defaultPrevented) setFocusMode('off');
    };
    window.addEventListener('keydown', exit);
    return () => window.removeEventListener('keydown', exit);
  }, [focused, selectedPlayerId, setFocusMode]);

  const comparePlayerId = searchParams.get('compare');
  const { token: authToken, user: authUser, isAuthenticated, expireSession } = useAuth();

  const handleSelectPlayer = useCallback(
    (playerId: string | null) => {
      setSearchParams(
        (prev) => {
          const next = new URLSearchParams(prev);
          if (playerId) next.set('player', playerId);
          else {
            next.delete('player');
            next.delete('compare');
          }
          return next;
        },
        { replace: false },
      );
    },
    [setSearchParams],
  );

  const handleSelectCompare = useCallback(
    (compareId: string | null) => {
      setSearchParams(
        (prev) => {
          const next = new URLSearchParams(prev);
          if (compareId !== null) next.set('compare', compareId);
          else next.delete('compare');
          return next;
        },
        { replace: true },
      );
    },
    [setSearchParams],
  );

  const handleSwapPlayers = useCallback(
    (nextPrimaryId: string, nextCompareId: string) => {
      setSearchParams(
        (prev) => {
          const next = new URLSearchParams(prev);
          next.set('player', nextPrimaryId);
          next.set('compare', nextCompareId);
          return next;
        },
        { replace: true },
      );
    },
    [setSearchParams],
  );

  const predBridgeRef = useRef<{
    onUpdated: (event: WsPredictionsUpdatedFrame) => void;
    onSynchronized: (isReconnect: boolean) => void;
  }>({
    onUpdated: () => {},
    onSynchronized: () => {},
  });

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

  const recapBridgeRef = useRef<{
    onUpdated: (event: WsInningsSummaryUpdatedFrame) => void;
    onSynchronized: () => void;
  }>({
    onUpdated: () => {},
    onSynchronized: () => {},
  });

  const { state, announcement, recoveryNotice, retry, retryCommentary } = useLiveMatch(DEMO_MATCH_ID, {
    subscribePredictions: true,
    subscribeChat: true,
    subscribeCommentary: true,
    subscribeSummaries: true,
    getChatSince: () => chatBridgeRef.current.getChatSince(),
    onChatLiveEdge: () => chatBridgeRef.current.onChatLiveEdge(),
    onChatMessage: (event) => chatBridgeRef.current.onChatMessage(event),
    onChatReset: (event) => chatBridgeRef.current.onChatReset(event),
    onPredictionsUpdated: (event) => predBridgeRef.current.onUpdated(event),
    onSummaryUpdated: (event) => recapBridgeRef.current.onUpdated(event),
    onSynchronized: (isReconnect) => {
      predBridgeRef.current.onSynchronized(isReconnect);
      recapBridgeRef.current.onSynchronized();
    },
  });
  const liveMoment = useLiveDeliveryMoment(DEMO_MATCH_ID, state);

  const chat = useFanChat({
    matchId: DEMO_MATCH_ID,
    token: authToken,
    currentUserId: authUser?.id ?? null,
    isChatTabActive: activeTab === 'chat' || chatOpen,
    onAuthExpired: () => expireSession('Your session expired. Please sign in again.'),
  });

  const ask = useAskMatch({
    cursorEpoch: state.cursorEpoch,
    matchId: DEMO_MATCH_ID,
    activeCycleNumber: state.activeCycleNumber,
    token: authToken,
    onAuthExpired: () => expireSession('Your session expired. Please sign in again.'),
  });

  const recap = useInningsSummaries({
    matchId: DEMO_MATCH_ID,
    activeCycleNumber: state.activeCycleNumber,
    activeTabIsRecap: activeTab === 'recap',
    completedCount: state.scorecard?.completedInnings.length ?? 0,
    cursorEpoch: state.cursorEpoch,
  });

  const wicketPush = useWicketPush({
    matchId: DEMO_MATCH_ID,
    token: authToken,
    userId: authUser?.id ?? null,
    isAuthenticated,
    isOnline: state.connectionStatus !== 'offline',
  });

  recapBridgeRef.current = {
    onUpdated: recap.handleWsSummaryUpdated,
    onSynchronized: recap.handleLiveSynchronized,
  };

  chatBridgeRef.current = {
    getChatSince: chat.getChatSince,
    onChatLiveEdge: chat.retryInitialLoad,
    onChatMessage: chat.handleWsChatMessage,
    onChatReset: chat.handleWsChatReset,
  };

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
  useLayoutEffect(() => {
    lastPredictionNotice.current = 0;
  }, [state.cursorEpoch]);
  const lastBall = state.feedDeliveries.at(-1);
  const { handlePredictionsUpdated } = predictions;
  const { handleLeaderboardInvalidated } = leaderboard;
  useEffect(() => {
    if (state.connectionStatus !== 'live' || !lastBall?.isLegal || lastBall.ball !== 6) return;
    // Allow the normal post-commit notice to arrive before falling back to REST.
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
          setShowSticky(
            !entry.isIntersecting && entry.boundingClientRect.bottom <= (entry.rootBounds?.top ?? 0),
          );
        }
      },
      {
        threshold: 0,
        rootMargin: `-${document.querySelector('header')?.offsetHeight ?? 64}px 0px 0px 0px`,
      },
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [state.initialized, Boolean(state.scorecard), state.connectionStatus === 'offline']);

  const [recapScorecard, setRecapScorecard] = useState<1 | 2 | null>(null);
  const handleSelectTab = useCallback(
    (tab: MatchTab) => {
      if (tab !== 'scorecard') setRecapScorecard(null);
      const next = new URLSearchParams(searchParams);
      if (tab === 'live') {
        next.delete('tab');
      } else {
        next.set('tab', tab);
      }
      if (tab !== 'analytics') {
        next.delete('view');
      }
      setSearchParams(next, { replace: false });
    },
    [searchParams, setSearchParams],
  );

  const handleSelectAnalyticsView = useCallback(
    (view: AnalyticsView) => {
      const next = new URLSearchParams(searchParams);
      next.set('tab', 'analytics');
      if (view === 'wagon') {
        next.delete('view');
      } else {
        next.set('view', view);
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

    const addInnings = (
      inn: NonNullable<typeof sc.currentInnings> | (typeof sc.completedInnings)[number],
    ) => {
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

  // The looping demo stays live on the server even between the win and the next toss.
  const scorecard = useMemo(() => {
    const sc = state.scorecard;
    return sc?.result && sc.match.cycleNumber === state.activeCycleNumber
      ? { ...sc, match: { ...sc.match, status: 'completed' as const } }
      : sc;
  }, [state.scorecard, state.activeCycleNumber]);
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
      : (currentInnings?.currentRunRate ?? null);
  const activeInningsNumber = overlay?.innings ?? currentInnings?.inningsNumber ?? null;
  const activeBattingTeam =
    currentInnings && (!overlay || overlay.innings === currentInnings.inningsNumber)
      ? currentInnings.battingTeam
      : activeInningsNumber === 2
        ? (scorecard?.match.teamB ?? 'Australia')
        : (scorecard?.match.teamA ?? 'India');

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

  const latestChatMoment = useMemo(() => {
    if (!scorecard || focused || activeTab !== 'live') return null;
    const moments = deriveCricketMoments({
      deliveries: state.feedDeliveries,
      scorecard,
      playerNamesById,
      activeCycleId: scorecard.match.cycleId,
    });
    return moments.at(-1) ?? null;
  }, [activeTab, focused, playerNamesById, scorecard, state.feedDeliveries]);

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

  const { selectDeliveryReference } = chat;
  const handleReactInChat = useCallback(
    (ball: (typeof state.feedDeliveries)[number]) => {
      const battingTeam = battingTeamByInnings.get(ball.innings) ?? scorecard?.match.teamA ?? 'Team';
      const batterName = playerNamesById.get(ball.batterId) ?? null;
      const ref = createDeliveryReference({
        ball,
        battingTeam,
        batterName,
      });
      selectDeliveryReference(ref);
      if (window.matchMedia('(max-width: 1023px)').matches) setChatOpen(true);
      else handleSelectTab('chat');
    },
    [
      battingTeamByInnings,
      selectDeliveryReference,
      handleSelectTab,
      playerNamesById,
      scorecard?.match.teamA,
    ],
  );

  // A saved card is presentation only. Never seed the socket cursor from storage.
  const [saved, setSaved] = useState<ScorecardSnapshotEnvelope | null>();
  const disconnected = ['offline', 'unavailable', 'reconnecting'].includes(state.connectionStatus);
  useEffect(() => {
    if (!disconnected && state.initialized) return;
    let cancelled = false;
    void offlineSnapshot.load(DEMO_MATCH_ID).then((value) => {
      if (!cancelled) setSaved(value);
    });
    return () => {
      cancelled = true;
    };
  }, [disconnected, state.initialized]);

  useEffect(() => {
    if (state.initialized || !['unavailable', 'offline'].includes(state.connectionStatus)) return;
    const timer = window.setTimeout(() => {
      if (navigator.onLine) retry();
    }, 5000);
    return () => window.clearTimeout(timer);
  }, [state.connectionStatus, state.initialized, retry]);

  const showSavedScorecard =
    state.connectionStatus === 'offline' ||
    (disconnected && Boolean(scorecard)) ||
    (saved && state.connectionStatus !== 'live');

  if (showSavedScorecard) {
    const useMemory = scorecard && (!saved || scorecard.match.latestSeq > saved.latestSeq);
    const card = useMemory ? scorecard : saved?.payload;
    const timestamp = useMemory ? scorecard.match.lastUpdatedAt : saved?.savedAt;
    return (
      <AppLayout>
        <div className="container-shell space-y-4 py-5">
          <section className="rounded-2xl border border-slate-700 bg-[#0b192b] p-5 text-white">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h1 className="font-display text-2xl font-bold">
                {card ? 'Saved scorecard' : 'Offline scorecard'}
              </h1>
              <button
                onClick={retry}
                className="min-h-11 rounded-xl bg-[#c5f64a] px-4 text-sm font-bold text-slate-950"
              >
                Reconnect
              </button>
            </div>
            <p role="status" className="mt-2 text-sm text-slate-300">
              {card ? (
                <>
                  Read only · Last updated{' '}
                  <time dateTime={timestamp ?? undefined}>{formatSavedAt(timestamp)}</time>
                </>
              ) : saved === undefined ? (
                'Opening saved score…'
              ) : (
                'No saved score yet. Connect once to save the match on this device.'
              )}
            </p>
            {card && (
              <p className="mt-3 text-lg font-bold">
                {card.match.teamA} vs {card.match.teamB}
              </p>
            )}
          </section>
          {card && (
            <Suspense fallback={<Skeleton className="h-72 w-full" />}>
              <FullScorecard
                currentInnings={card.currentInnings}
                completedInnings={card.completedInnings}
                teamA={card.match.teamA}
                teamB={card.match.teamB}
                result={card.result}
              />
            </Suspense>
          )}
        </div>
      </AppLayout>
    );
  }

  const otherTeam =
    activeBattingTeam === scorecard?.match.teamA ? scorecard.match.teamB : scorecard?.match.teamA;
  const otherInnings = completedInnings.find((innings) => innings.battingTeam === otherTeam);
  const ribbon = {
    matchStatus: scorecard?.match.status ?? ('scheduled' as const),
    connectionStatus: state.connectionStatus,
    battingTeam: activeBattingTeam,
    runs: activeRuns,
    wickets: activeWickets,
    overs: activeOvers,
    currentRunRate: activeRunRate,
    situationText: stickySituation,
    moment: liveMoment,
    opponent: otherTeam
      ? getTeamAbbreviation(otherTeam) +
        (otherInnings ? ` ${otherInnings.runs}/${otherInnings.wickets}` : ' —')
      : undefined,
    deliveries: state.feedDeliveries
      .slice(-6)
      .filter(
        (ball) => ball.cycleId === scorecard?.match.cycleId && ball.innings === activeInningsNumber,
      ),
  };
  const predictionWindow = predictions.predictionState?.window;
  const chatPanel = scorecard && (
    <Suspense fallback={<Skeleton className="h-[440px] w-full" />}>
      <FanChatPanel
        sheet={chatOpen}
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
  );

  return (
    <AppLayout focused={focused}>
      {/* Polite screen-reader live announcement for newly committed deliveries */}
      <div className="sr-only" aria-live="polite" aria-atomic="true">
        {announcement}
      </div>
      {/* Polite screen-reader announcement for prediction transitions & settlement */}
      <div className="sr-only" aria-live="polite" aria-atomic="true">
        {predictions.predictionAnnouncement}
      </div>
      {/* Polite screen-reader announcement for active fan chat messages & errors */}
      <div className="sr-only" aria-live="polite" aria-atomic="true">
        {chat.chatAnnouncement}
      </div>

      {scorecard && (
        <StickyScoreboard
          visible={showSticky && !focused}
          {...ribbon}
          onReturnToTop={() => {
            window.scrollTo({
              top: 0,
              behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches
                ? 'instant'
                : 'smooth',
            });
          }}
        />
      )}

      <div
        className="container-shell space-y-3 py-3 sm:space-y-5 sm:py-5"
        style={focused ? { maxWidth: 900 } : undefined}
      >
        {/* Compact editorial match heading row */}
        <div className="relative flex min-h-11 items-center justify-between gap-2">
          <div className="flex min-w-0 flex-wrap items-center gap-x-2 sm:gap-x-3 gap-y-1">
            <h1 className="max-[419px]:sr-only text-[20px] font-bold tracking-[-0.02em] text-[var(--text-primary)] sm:text-[24px]">
              {scorecard ? (
                <>
                  <span className="hidden sm:inline">{`${scorecard.match.teamA} vs ${scorecard.match.teamB}`}</span>
                  <span className="font-display text-lg tracking-wide sm:hidden">
                    {getTeamAbbreviation(scorecard.match.teamA)} vs{' '}
                    {getTeamAbbreviation(scorecard.match.teamB)}
                  </span>
                </>
              ) : (
                'Match Centre'
              )}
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

          <div className="flex shrink-0 items-center gap-1.5 sm:gap-2.5">
            {shareFeedback && (
              <span
                role="status"
                aria-live="polite"
                className="absolute top-full right-0 z-30 inline-flex items-center gap-1 rounded-[var(--radius-control)] border border-[var(--success-border)] bg-[var(--success-soft)] px-2.5 py-1 text-[12px] font-medium text-[var(--success)]"
              >
                <Check size={13} aria-hidden="true" />
                {shareFeedback}
              </span>
            )}
            {activeTab === 'live' && scorecard && (
              <Button
                size="sm"
                variant="secondary"
                aria-pressed={focused}
                aria-label={focused ? 'Exit focus' : 'Focus mode'}
                onClick={() => setFocusMode(focused ? 'off' : 'on')}
                className="min-h-11 min-w-11"
              >
                {focused ? <Minimize2 size={16} aria-hidden /> : <Scan size={16} aria-hidden />}
                <span className={focused ? '' : 'hidden sm:inline'}>
                  {focused ? 'Exit focus' : 'Focus mode'}
                </span>
              </Button>
            )}
            {!focused && (
              <>
                {scorecard && activeTab !== 'live' && !compact && (
                  <Button
                    size="sm"
                    variant="secondary"
                    aria-label="Collapse scoreboard"
                    title="Collapse scoreboard"
                    onClick={() => setLayout('compact')}
                  >
                    <PanelTopClose size={16} aria-hidden />
                    <span className="hidden md:inline">Compact</span>
                  </Button>
                )}
                {scorecard && (
                  <button
                    type="button"
                    className="kb-mobile-ask sm:hidden"
                    aria-label="Ask the Match shortcut"
                    onClick={() => handleSelectTab('ask')}
                  >
                    <Sparkles size={16} aria-hidden />
                  </button>
                )}
                <WicketPushToggle push={wicketPush} />
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={handleShare}
                  disabled={!scorecard}
                  aria-label="Share match link"
                  className="min-h-11 min-w-11"
                >
                  <Share2 size={14} aria-hidden="true" />
                  <span className="hidden sm:inline">Share</span>
                </Button>
              </>
            )}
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
          <ErrorState title="Unable to load match" message={state.errorMessage} onRetry={retry} />
        )}

        {/* Ready match UI */}
        {scorecard && (
          <>
            <div ref={scoreboardRef}>
              {compact ? (
                <StickyScoreboard inline visible {...ribbon} onReturnToTop={() => setLayout('full')} />
              ) : (
                <MatchScoreboard
                  match={scorecard.match}
                  currentInnings={currentInnings}
                  completedInnings={completedInnings}
                  liveOverlay={overlay}
                  feedDeliveries={state.feedDeliveries}
                  result={scorecard.result}
                  connectionStatus={state.connectionStatus}
                  lastAnimatedSeq={state.lastAnimatedSeq}
                  moment={liveMoment}
                  playerNamesById={playerNamesById}
                />
              )}
            </div>

            {!focused && (
              <MatchNavigation
                activeTab={activeTab}
                onSelectTab={handleSelectTab}
                chatUnreadCount={chat.state.unreadCount}
                hasRecapIndicator={recap.hasNewRecapIndicator}
              />
            )}

            <div
              role={focused || !isPrimaryTab(activeTab) ? 'region' : 'tabpanel'}
              aria-label={focused ? 'Live match' : undefined}
              tabIndex={0}
              className="kb-match-panel"
              id={`tabpanel-${activeTab}`}
              aria-labelledby={focused ? undefined : `tab-${activeTab}`}
            >
              {activeTab === 'live' && (
                <div
                  className={
                    focused
                      ? 'space-y-4'
                      : 'grid grid-cols-1 items-start gap-3 sm:gap-5 lg:grid-cols-[minmax(0,1.85fr)_minmax(300px,1fr)] lg:grid-rows-[auto_1fr]'
                  }
                >
                  <LiveBatters
                    innings={currentInnings}
                    freeHitPending={freeHitPending}
                    staleInningsPending={staleInningsPending}
                    onSelectPlayer={handleSelectPlayer}
                  />
                  {!focused && (
                    <div className="flex gap-2 lg:hidden">
                      <button
                        type="button"
                        onClick={() => handleSelectTab('predictions')}
                        className="surface-card flex min-h-12 flex-1 items-center gap-2 px-3 text-sm font-semibold"
                      >
                        <Crosshair size={17} className="text-[var(--primary)]" aria-hidden />
                        {predictionWindow?.status === 'open'
                          ? predictions.predictionState?.myPrediction
                            ? `Over ${predictionWindow.displayOver} · ${predictions.predictionState.myPrediction.bucket} runs`
                            : `Predict over ${predictionWindow.displayOver}`
                          : 'Predictions'}
                        <ChevronRight size={16} className="ml-auto" aria-hidden />
                      </button>
                      <button
                        type="button"
                        aria-label="Open fan chat"
                        aria-haspopup="dialog"
                        onClick={() => setChatOpen(true)}
                        className="flex items-center gap-1.5 rounded-xl bg-[var(--primary)] px-3 text-sm font-semibold text-[var(--primary-contrast)]"
                      >
                        <MessagesSquare size={17} aria-hidden /> Chat
                        {chat.state.unreadCount > 0 && Math.min(99, chat.state.unreadCount)}
                      </button>
                    </div>
                  )}
                  <div className="min-w-0">
                    <CommentaryFeed
                      key={scorecard.match.cycleId}
                      matchId={scorecard.match.id}
                      cycleId={scorecard.match.cycleId}
                      deliveriesOldestFirst={state.feedDeliveries}
                      playerNamesById={playerNamesById}
                      battingTeamByInnings={battingTeamByInnings}
                      firstInningsSummary={firstInningsSummary}
                      lastAnimatedSeq={state.lastAnimatedSeq}
                      connectionStatus={state.connectionStatus}
                      matchStatus={scorecard?.match.status}
                      hasVerifiedAiCommentary={state.hasVerifiedAiCommentary}
                      commentaryDegraded={state.commentaryDegraded}
                      onRetryCommentary={retryCommentary}
                      onReactInChat={focused ? undefined : handleReactInChat}
                    />
                  </div>
                  {!focused && (
                    <aside
                      aria-label="Fan zone"
                      className="hidden min-w-0 space-y-5 lg:col-start-2 lg:row-span-2 lg:row-start-1 lg:block"
                    >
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
                    </aside>
                  )}
                </div>
              )}

              {activeTab === 'scorecard' && (
                <Suspense fallback={<Skeleton className="h-72 w-full" />}>
                  <FullScorecard
                    initialInnings={recapScorecard}
                    currentInnings={currentInnings}
                    completedInnings={completedInnings}
                    result={scorecard.result}
                    teamA={scorecard.match.teamA}
                    teamB={scorecard.match.teamB}
                    playerNamesById={playerNamesById}
                    onSelectPlayer={handleSelectPlayer}
                    onViewInningsRecap={(inn) => {
                      const cyc = scorecard.match.cycleNumber ?? recap.currentCycleNumber;
                      if (cyc !== null) {
                        recap.openRecapFor(cyc, inn);
                      }
                      handleSelectTab('recap');
                    }}
                  />
                </Suspense>
              )}

              {activeTab === 'analytics' && (
                <Suspense fallback={<Skeleton className="h-[540px] w-full" />}>
                  <AnalyticsPanel
                    key={`${scorecard.match.id}:${scorecard.match.cycleId ?? 'no-cycle'}`}
                    liveOverlay={overlay}
                    scorecard={scorecard}
                    activeView={activeAnalyticsView}
                    onSelectView={handleSelectAnalyticsView}
                    matchId={scorecard.match.id}
                    cycleId={scorecard.match.cycleId}
                    liveDeliveries={state.feedDeliveries}
                    lastAnimatedSeq={state.lastAnimatedSeq}
                    playerNamesById={playerNamesById}
                    currentInningsNumber={
                      overlay?.innings ?? scorecard.currentInnings?.inningsNumber ?? null
                    }
                    currentBattingTeam={activeBattingTeam}
                    completedInnings={scorecard.completedInnings}
                    currentInnings={scorecard.currentInnings}
                    connectionStatus={state.connectionStatus}
                    gapDetected={state.gapDetected}
                    visibleSeq={state.visibleSeq}
                    scorecardLatestSeq={scorecard.match.latestSeq}
                  />
                </Suspense>
              )}

              {activeTab === 'predictions' && (
                <Suspense fallback={<Skeleton className="h-72 w-full" />}>
                  <PredictionsPanel
                    predictionState={predictions.predictionState}
                    personalStats={leaderboard.me}
                    loading={predictions.loading}
                    syncing={predictions.syncing}
                    statsLoading={leaderboard.loading && !leaderboard.data}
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
                    newlySettledResult={predictions.newlySettledResult}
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

              {activeTab === 'chat' && chatPanel}
              {activeTab === 'live' && chatOpen && (
                <Suspense fallback={null}>
                  <LiveChatSheet onClose={closeChat}>{chatPanel}</LiveChatSheet>
                </Suspense>
              )}

              {activeTab === 'ask' && (
                <div className="min-w-0">
                  <Suspense fallback={<Skeleton className="h-[460px] w-full" />}>
                    <AskMatchPanel
                      ask={ask}
                      scorecard={scorecard}
                      currentInnings={currentInnings}
                      recentDeliveries={state.feedDeliveries}
                      playerNamesById={playerNamesById}
                      connectionStatus={state.connectionStatus}
                      visibleSeq={state.visibleSeq}
                      activeCycleNumber={state.activeCycleNumber}
                      activeRuns={activeRuns}
                      activeWickets={activeWickets}
                      activeLegalBalls={activeLegalBalls}
                    />
                  </Suspense>
                </div>
              )}

              {activeTab === 'recap' && (
                <div className="min-w-0">
                  <Suspense fallback={<Skeleton className="h-[460px] w-full" />}>
                    <InningsRecapPanel
                      recap={recap}
                      scorecard={scorecard}
                      connectionStatus={state.connectionStatus}
                      onBackToLive={() => handleSelectTab('live')}
                      onViewScorecard={() => {
                        setRecapScorecard(recap.selectedSummary?.innings ?? null);
                        handleSelectTab('scorecard');
                      }}
                      onAskQuestion={(q) => {
                        handleSelectTab('ask');
                        void ask.submitQuestion(q, { contextOverride: null });
                      }}
                    />
                  </Suspense>
                </div>
              )}

              {activeTab === 'info' && (
                <MatchDetails
                  match={scorecard.match}
                  cycleNumber={scorecard.match.cycleNumber}
                  inningsNumber={activeInningsNumber}
                  currentInnings={currentInnings}
                  completedInnings={completedInnings}
                  showSquads
                  onSelectPlayer={handleSelectPlayer}
                />
              )}
            </div>
          </>
        )}
        {!focused && <InstallPrompt />}
      </div>
      {scorecard && selectedPlayerId && (
        <Suspense fallback={<p role="status">Loading player…</p>}>
          <PlayerProfileDrawer
            liveDeliveries={state.feedDeliveries}
            connectionStatus={state.connectionStatus}
            gapDetected={state.gapDetected}
            scorecard={scorecard}
            matchId={scorecard.match.id}
            playerId={selectedPlayerId}
            comparePlayerId={comparePlayerId}
            currentSeq={state.visibleSeq}
            currentCycleNumber={scorecard.match.cycleNumber}
            roster={(() => {
              const seen = new Map<string, PlayerRosterOption>();
              const addFromInnings = (
                inn: typeof currentInnings | (typeof completedInnings)[number],
              ) => {
                if (!inn) return;
                for (const b of inn.battingScorecard) {
                  if (!seen.has(b.playerId)) {
                    seen.set(b.playerId, { id: b.playerId, name: b.name, teamName: inn.battingTeam });
                  }
                }
                for (const bw of inn.bowlingScorecard) {
                  if (!seen.has(bw.playerId)) {
                    seen.set(bw.playerId, { id: bw.playerId, name: bw.name, teamName: inn.bowlingTeam });
                  }
                }
              };
              addFromInnings(currentInnings);
              for (const c of completedInnings) addFromInnings(c);
              return Array.from(seen.values());
            })()}
            onClose={() => handleSelectPlayer(null)}
            onSelectPlayer={(id) => handleSelectPlayer(id)}
            onSelectCompare={handleSelectCompare}
            onSwapPlayers={handleSwapPlayers}
          />
        </Suspense>
      )}
    </AppLayout>
  );
}
