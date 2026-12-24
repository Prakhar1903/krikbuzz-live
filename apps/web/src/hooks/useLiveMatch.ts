import { useCallback, useEffect, useReducer, useRef, useState } from 'react';
import { ApiError } from '../services/api';
import { fetchScorecard } from '../services/matches';
import {
  buildMatchWebSocketUrl,
  computeReconnectDelayMs,
  parseWsMessage,
} from '../services/matchSocket';
import type { PublicBall } from '../types/liveMatch';
import type { WsChatMessageFrame, WsChatResetFrame } from '../types/chat';
import type { WsPredictionsUpdatedFrame } from '../types/predictions';
import { formatFactualCommentary } from '../utils/deliveryFormat';
import {
  initialLiveMatchState,
  liveMatchReducer,
  type LiveMatchState,
} from '../utils/liveMatchReducer';

export interface UseLiveMatchOptions {
  readonly subscribePredictions?: boolean;
  readonly subscribeChat?: boolean;
  readonly getChatSince?: () => number | undefined;
  readonly onChatLiveEdge?: () => void;
  readonly onChatMessage?: (event: WsChatMessageFrame) => void;
  readonly onChatReset?: (event: WsChatResetFrame) => void;
  readonly onPredictionsUpdated?: (event: WsPredictionsUpdatedFrame) => void;
  readonly onSynchronized?: (isReconnect: boolean) => void;
}

export interface UseLiveMatchResult {
  readonly state: LiveMatchState;
  readonly announcement: string;
  readonly recoveryNotice: string | null;
  readonly retry: () => void;
}

export function useLiveMatch(
  matchId: string,
  options: UseLiveMatchOptions = {},
): UseLiveMatchResult {
  const subscribePredictions = Boolean(options.subscribePredictions);
  const subscribeChat = Boolean(options.subscribeChat);
  const [state, dispatch] = useReducer(liveMatchReducer, initialLiveMatchState);
  const [announcement, setAnnouncement] = useState('');
  const [recoveryNotice, setRecoveryNotice] = useState<string | null>(null);

  const chatLiveEdgeRef = useRef(options.onChatLiveEdge);
  chatLiveEdgeRef.current = options.onChatLiveEdge;
  const getChatSinceRef = useRef(options.getChatSince);
  getChatSinceRef.current = options.getChatSince;
  const onChatMessageRef = useRef(options.onChatMessage);
  onChatMessageRef.current = options.onChatMessage;
  const onChatResetRef = useRef(options.onChatReset);
  onChatResetRef.current = options.onChatReset;
  const onPredictionsUpdatedRef = useRef(options.onPredictionsUpdated);
  onPredictionsUpdatedRef.current = options.onPredictionsUpdated;
  const onSynchronizedRef = useRef(options.onSynchronized);
  onSynchronizedRef.current = options.onSynchronized;

  // Separate component lifecycle (mountIdRef) from individual connection
  // attempts (attemptIdRef) so manual retries never disable network listeners.
  const mountIdRef = useRef(0);
  const attemptIdRef = useRef(0);
  const mountedRef = useRef(false);

  const socketRef = useRef<WebSocket | null>(null);
  const reconnectTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const noticeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const initAbortRef = useRef<AbortController | null>(null);
  const refreshAbortRef = useRef<AbortController | null>(null);

  const lastAppliedSeqRef = useRef(0);
  const scorecardRef = useRef(state.scorecard);
  const retryAttemptRef = useRef(0);
  const refreshInFlightRef = useRef(false);
  const refreshQueuedRef = useRef(false);

  // Socket handlers advance this cursor synchronously, even when React batches
  // several reducer actions into a later render.
  scorecardRef.current = state.scorecard;

  const isActiveAttempt = useCallback((mountId: number, attemptId: number): boolean => {
    return (
      mountedRef.current &&
      mountId === mountIdRef.current &&
      attemptId === attemptIdRef.current
    );
  }, []);

  const showRecoveryNotice = useCallback((count: number) => {
    if (count <= 0) return;
    if (noticeTimerRef.current !== null) {
      clearTimeout(noticeTimerRef.current);
    }
    const unit = count === 1 ? 'delivery' : 'deliveries';
    setRecoveryNotice(`Back live · ${count} ${unit} recovered`);
    noticeTimerRef.current = setTimeout(() => {
      setRecoveryNotice(null);
      noticeTimerRef.current = null;
    }, 5_000);
  }, []);

  const clearReconnectTimer = useCallback(() => {
    if (reconnectTimerRef.current !== null) {
      clearTimeout(reconnectTimerRef.current);
      reconnectTimerRef.current = null;
    }
  }, []);

  const closeCurrentSocket = useCallback(() => {
    const ws = socketRef.current;
    socketRef.current = null;
    if (ws) {
      ws.onopen = null;
      ws.onmessage = null;
      ws.onerror = null;
      ws.onclose = null;
      if (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING) {
        ws.close(1000, 'Client cleanup');
      }
    }
  }, []);

  const announceDelivery = useCallback((ball: PublicBall, battingTeamName?: string) => {
    const { text } = formatFactualCommentary(ball);
    const teamPrefix = battingTeamName ? `${battingTeamName} ` : '';
    setAnnouncement(
      `Over ${ball.label}. ${text} ${teamPrefix}${ball.scoreAfter.runs} for ${ball.scoreAfter.wickets}.`,
    );
  }, []);

  const runCoalescedScorecardRefresh = useCallback(
    async (mountId: number, attemptId: number) => {
      if (!isActiveAttempt(mountId, attemptId)) return;
      if (refreshInFlightRef.current) {
        refreshQueuedRef.current = true;
        return;
      }

      refreshInFlightRef.current = true;
      refreshQueuedRef.current = false;
      refreshAbortRef.current?.abort();
      const controller = new AbortController();
      refreshAbortRef.current = controller;

      try {
        const scorecard = await fetchScorecard(matchId, controller.signal);
        if (!isActiveAttempt(mountId, attemptId)) return;
        dispatch({ type: 'APPLY_SCORECARD', scorecard });
      } catch (error) {
        if (error instanceof DOMException && error.name === 'AbortError') return;
        // Preserve visible live score on transient background refresh failures.
      } finally {
        if (refreshAbortRef.current !== controller) return;
        refreshInFlightRef.current = false;
        if (refreshQueuedRef.current && isActiveAttempt(mountId, attemptId)) {
          refreshQueuedRef.current = false;
          void runCoalescedScorecardRefresh(mountId, attemptId);
        }
      }
    },
    [isActiveAttempt, matchId],
  );

  const connectWebSocketRef = useRef<
    (sinceSeq: number, mountId: number, attemptId: number, isReconnect?: boolean) => void
  >(() => {});

  const scheduleReconnect = useCallback(
    (mountId: number, attemptId: number, minDelayMs = 0) => {
      if (!isActiveAttempt(mountId, attemptId)) return;
      if (reconnectTimerRef.current !== null) return;

      const offline = typeof navigator !== 'undefined' && navigator.onLine === false;
      dispatch({
        type: 'SET_CONNECTION_STATUS',
        status: offline ? 'offline' : 'reconnecting',
      });

      const delay = Math.max(minDelayMs, computeReconnectDelayMs(retryAttemptRef.current));
      retryAttemptRef.current += 1;

      reconnectTimerRef.current = setTimeout(() => {
        reconnectTimerRef.current = null;
        if (!isActiveAttempt(mountId, attemptId)) return;
        connectWebSocketRef.current(lastAppliedSeqRef.current, mountId, attemptId);
      }, delay);
    },
    [isActiveAttempt],
  );

  const connectWebSocket = useCallback(
    (sinceSeq: number, mountId: number, attemptId: number, isReconnect = true) => {
      if (!isActiveAttempt(mountId, attemptId)) return;
      clearReconnectTimer();
      closeCurrentSocket();

      refreshAbortRef.current?.abort();
      refreshAbortRef.current = null;
      refreshInFlightRef.current = false;
      refreshQueuedRef.current = false;
      initAbortRef.current?.abort();

      let synchronized = false;
      let catchupTarget: number | null = isReconnect ? null : sinceSeq;
      let recoveredCount = 0;

      dispatch({
        type: 'SET_CONNECTION_STATUS',
        status: isReconnect ? 'synchronizing' : 'connecting',
      });

      const chatSince = subscribeChat ? getChatSinceRef.current?.() : undefined;
      const url = buildMatchWebSocketUrl(matchId, sinceSeq, undefined, {
        subscribePredictions,
        subscribeChat,
        chatSince,
      });
      const ws = new WebSocket(url);
      socketRef.current = ws;

      const isCurrentSocket = () =>
        isActiveAttempt(mountId, attemptId) && socketRef.current === ws;

      const finishCatchup = () => {
        if (
          !isCurrentSocket() || ws.readyState !== WebSocket.OPEN || synchronized ||
          catchupTarget === null || lastAppliedSeqRef.current < catchupTarget
        ) return;

        synchronized = true;
        retryAttemptRef.current = 0;
        dispatch({ type: 'SET_CONNECTION_STATUS', status: 'live' });
        showRecoveryNotice(recoveredCount);
        onSynchronizedRef.current?.(isReconnect);
        if (lastAppliedSeqRef.current > catchupTarget) {
          void runCoalescedScorecardRefresh(mountId, attemptId);
        }
      };

      ws.onopen = () => {
        if (!isCurrentSocket()) {
          ws.close(1000, 'Stale socket');
          return;
        }
        if (subscribeChat && chatSince === undefined) chatLiveEdgeRef.current?.();
        if (!isReconnect) {
          finishCatchup();
          return;
        }

        // Frames may arrive before the authoritative catch-up target is known.
        const controller = new AbortController();
        initAbortRef.current = controller;
        void fetchScorecard(matchId, controller.signal).then((scorecard) => {
          if (!isCurrentSocket()) return;
          catchupTarget = scorecard.match.latestSeq;
          dispatch({ type: 'APPLY_SCORECARD', scorecard });
          finishCatchup();
        }).catch(() => {
          if (!isCurrentSocket() || controller.signal.aborted) return;
          closeCurrentSocket();
          scheduleReconnect(mountId, attemptId);
        });
      };

      ws.onmessage = (event: MessageEvent) => {
        if (!isActiveAttempt(mountId, attemptId) || socketRef.current !== ws) {
          return;
        }

        const msg = parseWsMessage(event.data);
        if (!msg) return;

        if (msg.type === 'error') {
          if (msg.code === 'CURSOR_AHEAD_OF_MATCH') {
            closeCurrentSocket();
            initAbortRef.current?.abort();
            const controller = new AbortController();
            initAbortRef.current = controller;
            void (async () => {
              try {
                const scorecard = await fetchScorecard(matchId, controller.signal);
                if (!isActiveAttempt(mountId, attemptId)) return;
                dispatch({ type: 'RESET_FOR_CURSOR_AHEAD', scorecard });
                lastAppliedSeqRef.current = scorecard.match.latestSeq;
                connectWebSocketRef.current(scorecard.match.latestSeq, mountId, attemptId);
              } catch {
                if (controller.signal.aborted) return;
                scheduleReconnect(mountId, attemptId);
              }
            })();
          }
          return;
        }

        if (msg.type === 'predictions_updated') {
          if (msg.matchId === matchId) {
            onPredictionsUpdatedRef.current?.(msg);
          }
          return;
        }

        if (msg.type === 'chat_message') {
          if (msg.matchId === matchId) onChatMessageRef.current?.(msg);
          return;
        }

        if (msg.type === 'chat_reset') {
          if (msg.matchId === matchId) onChatResetRef.current?.(msg);
          return;
        }

        if (msg.seq <= lastAppliedSeqRef.current) {
          return;
        }

        if (msg.seq !== lastAppliedSeqRef.current + 1) {
          // The server can stream the missing suffix from our contiguous cursor.
          closeCurrentSocket();
          scheduleReconnect(mountId, attemptId);
          return;
        }

        const isReplayCatchup = !synchronized;
        lastAppliedSeqRef.current = msg.seq;
        dispatch({ type: 'APPLY_BALL', ball: msg, isReplay: isReplayCatchup });

        if (isReplayCatchup) {
          recoveredCount += 1;
          finishCatchup();
        } else {
          const sc = scorecardRef.current;
          const battingTeamName =
            sc && sc.currentInnings && sc.currentInnings.inningsNumber === msg.innings
              ? sc.currentInnings.battingTeam
              : sc
                ? msg.innings === 2
                  ? sc.match.teamB
                  : sc.match.teamA
                : undefined;
          announceDelivery(msg, battingTeamName);
          void runCoalescedScorecardRefresh(mountId, attemptId);
        }
      };

      ws.onerror = () => {
        // Close handler manages reconnect scheduling.
      };

      ws.onclose = (closeEvent) => {
        if (socketRef.current === ws) {
          socketRef.current = null;
        }
        if (!isActiveAttempt(mountId, attemptId)) return;

        const minDelay = closeEvent.code === 4008 ? 1500 : 0;
        scheduleReconnect(mountId, attemptId, minDelay);
      };
    },
    [
      announceDelivery,
      clearReconnectTimer,
      closeCurrentSocket,
      isActiveAttempt,
      matchId,
      subscribeChat,
      runCoalescedScorecardRefresh,
      scheduleReconnect,
      showRecoveryNotice,
    ],
  );

  connectWebSocketRef.current = connectWebSocket;

  const bootstrap = useCallback(
    async (mountId: number, attemptId: number) => {
      initAbortRef.current?.abort();
      const controller = new AbortController();
      initAbortRef.current = controller;

      dispatch({ type: 'SET_CONNECTION_STATUS', status: 'loading' });
      dispatch({ type: 'SET_ERROR', message: null });

      try {
        const scorecard = await fetchScorecard(matchId, controller.signal);
        if (!isActiveAttempt(mountId, attemptId)) return;

        dispatch({ type: 'APPLY_SCORECARD', scorecard });
        scorecardRef.current = scorecard;
        lastAppliedSeqRef.current = scorecard.match.latestSeq;

        connectWebSocket(scorecard.match.latestSeq, mountId, attemptId, false);
      } catch (error) {
        if (error instanceof DOMException && error.name === 'AbortError') return;
        if (!isActiveAttempt(mountId, attemptId)) return;

        const offline =
          error instanceof ApiError &&
          error.kind === 'network' &&
          typeof navigator !== 'undefined' &&
          navigator.onLine === false;

        const isNotFound = error instanceof ApiError && error.status === 404;

        dispatch({
          type: 'SET_ERROR',
          status: offline ? 'offline' : 'unavailable',
          message: isNotFound
            ? `Match "${matchId}" was not found.`
            : offline
              ? "You're offline. Showing the last available state."
              : "Couldn't load the live match right now. Please try again.",
        });
      }
    },
    [connectWebSocket, isActiveAttempt, matchId],
  );

  const startFreshAttempt = useCallback(() => {
    if (!mountedRef.current) return;
    const mountId = mountIdRef.current;
    attemptIdRef.current += 1;
    const attemptId = attemptIdRef.current;

    retryAttemptRef.current = 0;
    clearReconnectTimer();
    closeCurrentSocket();

    if (scorecardRef.current !== null) {
      connectWebSocket(lastAppliedSeqRef.current, mountId, attemptId);
    } else {
      void bootstrap(mountId, attemptId);
    }
  }, [bootstrap, clearReconnectTimer, closeCurrentSocket, connectWebSocket]);

  const retry = useCallback(() => {
    startFreshAttempt();
  }, [startFreshAttempt]);

  useEffect(() => {
    mountedRef.current = true;
    mountIdRef.current += 1;
    const mountId = mountIdRef.current;
    attemptIdRef.current += 1;
    const attemptId = attemptIdRef.current;

    void bootstrap(mountId, attemptId);

    const onOnline = () => {
      if (!mountedRef.current || mountId !== mountIdRef.current) return;
      startFreshAttempt();
    };

    const onOffline = () => {
      if (!mountedRef.current || mountId !== mountIdRef.current) return;
      dispatch({ type: 'SET_CONNECTION_STATUS', status: 'offline' });
    };

    const onVisibilityChange = () => {
      if (
        document.visibilityState === 'visible' &&
        mountedRef.current &&
        mountId === mountIdRef.current &&
        !socketRef.current &&
        scorecardRef.current !== null
      ) {
        startFreshAttempt();
      }
    };

    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    document.addEventListener('visibilitychange', onVisibilityChange);

    return () => {
      mountedRef.current = false;
      mountIdRef.current += 1;
      attemptIdRef.current += 1;
      clearReconnectTimer();
      if (noticeTimerRef.current !== null) {
        clearTimeout(noticeTimerRef.current);
      }
      closeCurrentSocket();
      initAbortRef.current?.abort();
      refreshAbortRef.current?.abort();
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, [bootstrap, clearReconnectTimer, closeCurrentSocket, startFreshAttempt]);

  return {
    state,
    announcement,
    recoveryNotice,
    retry,
  };
}
