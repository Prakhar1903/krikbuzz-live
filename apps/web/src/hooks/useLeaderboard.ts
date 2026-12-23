import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useAuth } from './useAuth';
import { ApiError } from '../services/api';
import { fetchLeaderboard } from '../services/leaderboard';
import type {
  LeaderboardEntry,
  LeaderboardResponse,
  PersonalLeaderboardStats,
} from '../types/predictions';
import {
  computeEntryDeltas,
  LEADERBOARD_PAGE_SIZE,
  type EntryDelta,
  type RankSnapshotEntry,
} from '../utils/leaderboardHelpers';

export type LeaderboardViewMode = 'live' | 'predictions' | 'leaderboard' | 'background';

export interface UseLeaderboardParams {
  readonly matchId: string;
  readonly cursorEpoch: number;
  readonly viewMode: LeaderboardViewMode;
}

export interface UseLeaderboardResult {
  readonly data: LeaderboardResponse | null;
  readonly entries: readonly LeaderboardEntry[];
  readonly me: PersonalLeaderboardStats | null;
  readonly totalParticipants: number;
  readonly page: number;
  readonly pageSize: number;
  readonly loading: boolean;
  readonly refreshing: boolean;
  readonly error: string | null;
  readonly stale: boolean;
  readonly deltasByUser: ReadonlyMap<string, EntryDelta>;
  readonly myRankDelta: number | null;
  readonly myAnnouncement: string;
  readonly setPage: (nextPage: number) => void;
  readonly retry: () => void;
  readonly handleLeaderboardInvalidated: (asOfSeq?: number) => void;
  readonly handleLiveSynchronized: (isReconnect: boolean) => void;
}

const MOVEMENT_DISPLAY_MS = 6_500;

export function useLeaderboard({
  matchId,
  cursorEpoch,
  viewMode,
}: UseLeaderboardParams): UseLeaderboardResult {
  const { user, token, status: authStatus, isAuthenticated, expireSession } = useAuth();

  const [data, setData] = useState<LeaderboardResponse | null>(null);
  const [page, setPageState] = useState(0);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [stale, setStale] = useState(false);
  const [deltasByUser, setDeltasByUser] = useState<ReadonlyMap<string, EntryDelta>>(new Map());
  const [myRankDelta, setMyRankDelta] = useState<number | null>(null);
  const [myAnnouncement, setMyAnnouncement] = useState('');

  // Lifecycle & race-condition guards
  const mountedRef = useRef(true);
  const sessionEpochRef = useRef(0);
  const requestGenRef = useRef(0);
  const lastAcceptedSeqRef = useRef(0);
  const latestInvalidatedSeqRef = useRef(0);
  const lastScopeKeyRef = useRef<string | null>(null);
  const needsRefreshRef = useRef(false);

  const abortRef = useRef<AbortController | null>(null);
  const inFlightRef = useRef(false);
  const queuedRef = useRef(false);
  const deltaTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Baseline snapshot for session-local rank movement (keyed by userId)
  const baselineScopeRef = useRef<string | null>(null);
  const baselineEntriesRef = useRef<Map<string, RankSnapshotEntry> | null>(null);
  const baselineMyRankRef = useRef<number | null>(null);
  const suppressNextMovementRef = useRef(false);

  const viewModeRef = useRef(viewMode);
  const pageRef = useRef(page);
  viewModeRef.current = viewMode;
  pageRef.current = page;

  const authRef = useRef({ userId: user?.id ?? null, token, isAuthenticated });
  authRef.current = { userId: user?.id ?? null, token, isAuthenticated };

  const clearDeltaTimer = useCallback(() => {
    if (deltaTimerRef.current !== null) {
      clearTimeout(deltaTimerRef.current);
      deltaTimerRef.current = null;
    }
  }, []);

  const clearMovementBaselines = useCallback(() => {
    clearDeltaTimer();
    baselineEntriesRef.current = null;
    baselineMyRankRef.current = null;
    baselineScopeRef.current = null;
    setDeltasByUser(new Map());
    setMyRankDelta(null);
    setMyAnnouncement('');
  }, [clearDeltaTimer]);

  const getRequestParamsForMode = useCallback(
    (mode: LeaderboardViewMode, currentPage: number): { limit: number; offset: number } | null => {
      if (mode === 'leaderboard') {
        return { limit: LEADERBOARD_PAGE_SIZE, offset: currentPage * LEADERBOARD_PAGE_SIZE };
      }
      if (mode === 'live') {
        return { limit: 3, offset: 0 };
      }
      if (mode === 'predictions') {
        if (!authRef.current.isAuthenticated) return null;
        return { limit: 1, offset: 0 };
      }
      return null;
    },
    [],
  );

  const applyResponse = useCallback(
    (
      response: LeaderboardResponse,
      params: {
        readonly limit: number;
        readonly offset: number;
        readonly isFullTable: boolean;
      },
    ) => {
      const { limit, offset, isFullTable } = params;
      const pageScopeKey = `${matchId}:${limit}:${offset}`;

      // Handle empty page recovery when participants shrunk
      if (isFullTable && response.leaderboard.length === 0 && offset > 0) {
        const lastValidPage = Math.max(0, Math.ceil(response.totalParticipants / limit) - 1);
        if (lastValidPage !== pageRef.current) {
          suppressNextMovementRef.current = true;
          needsRefreshRef.current = true;
          setPageState(lastValidPage);
          return;
        }
      }

      if (isFullTable) {
        const canCompare = baselineScopeRef.current === pageScopeKey && !suppressNextMovementRef.current;
        const previousRank = baselineMyRankRef.current;
        const rank = response.me?.rank ?? null;
        if (canCompare) {
          const deltas = computeEntryDeltas({
            previousByUser: baselineEntriesRef.current,
            nextEntries: response.leaderboard,
          });
          // A fan outside this page can move even if every visible row stayed put.
          const moved = previousRank !== null && rank !== null && previousRank !== rank;
          if (moved || deltas.size > 0) {
            setDeltasByUser(deltas);
            setMyRankDelta(moved ? previousRank - rank : null);
            if (moved) {
              setMyAnnouncement(
                `You moved from rank ${previousRank} to rank ${rank}. You now have ${response.me?.points} points.`,
              );
            }
            clearDeltaTimer();
            deltaTimerRef.current = setTimeout(() => {
              setDeltasByUser(new Map());
              setMyRankDelta(null);
              setMyAnnouncement('');
            }, MOVEMENT_DISPLAY_MS);
          }
        } else {
          clearMovementBaselines();
        }
        baselineScopeRef.current = pageScopeKey;
        baselineEntriesRef.current = new Map(response.leaderboard.map(
          ({ userId, rank, points }) => [userId, { rank, points }],
        ));
        baselineMyRankRef.current = rank;
        suppressNextMovementRef.current = false;
      }

      lastAcceptedSeqRef.current = Math.max(lastAcceptedSeqRef.current, response.asOfSeq);
      lastScopeKeyRef.current = pageScopeKey;
      needsRefreshRef.current = false;

      setData(response);
      setError(null);
      setStale(false);
      setLoading(false);
      setRefreshing(false);
    },
    [clearDeltaTimer, clearMovementBaselines, matchId],
  );

  const performFetch = useCallback(
    async (options?: { readonly force?: boolean; readonly recovery?: boolean }) => {
      if (!mountedRef.current) return;
      if (authStatus === 'restoring') return;

      const mode = viewModeRef.current;
      const reqParams = getRequestParamsForMode(mode, pageRef.current);
      if (!reqParams) {
        setLoading(false);
        return;
      }

      if (inFlightRef.current && !options?.force) {
        queuedRef.current = true;
        return;
      }

      inFlightRef.current = true;
      queuedRef.current = false;

      const epoch = sessionEpochRef.current;
      const reqGen = ++requestGenRef.current;
      const activeToken = authRef.current.isAuthenticated ? authRef.current.token : null;
      const isFullTable = mode === 'leaderboard';

      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;

      setError(null);
      setRefreshing(true);

      try {
        const res = await fetchLeaderboard(matchId, {
          limit: reqParams.limit,
          offset: reqParams.offset,
          token: activeToken,
          signal: controller.signal,
        });

        if (!mountedRef.current || epoch !== sessionEpochRef.current) return;
        if (reqGen !== requestGenRef.current) return;

        // Ignore response if mode/page changed while request was in flight
        const currentParams = getRequestParamsForMode(viewModeRef.current, pageRef.current);
        if (
          !currentParams ||
          currentParams.limit !== reqParams.limit ||
          currentParams.offset !== reqParams.offset
        ) {
          return;
        }

        const required = Math.max(lastAcceptedSeqRef.current, latestInvalidatedSeqRef.current);
        if (res.asOfSeq < required) {
          if (options?.recovery) throw new Error('Standings are behind the latest settlement.');
          void performFetch({ force: true, recovery: true });
          return;
        }
        // This response already includes any settlements queued during the request.
        queuedRef.current = false;
        applyResponse(res, {
          limit: reqParams.limit,
          offset: reqParams.offset,
          isFullTable,
        });

      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') return;
        if (!mountedRef.current || epoch !== sessionEpochRef.current) return;
        if (reqGen !== requestGenRef.current) return;

        if (err instanceof ApiError && err.kind === 'unauthorized' && activeToken) {
          expireSession('Your session expired. Sign in again to view your personal ranking.');
          return;
        }

        setLoading(false);
        setRefreshing(false);
        setStale(true);
        setError(
          err instanceof ApiError && err.status === 404
            ? 'Match leaderboard was not found.'
            : 'Unable to refresh standings right now.',
        );
      } finally {
        if (abortRef.current === controller) {
          inFlightRef.current = false;
          if (queuedRef.current && mountedRef.current && epoch === sessionEpochRef.current) {
            queuedRef.current = false;
            void performFetch();
          }
        }
      }
    },
    [applyResponse, authStatus, expireSession, getRequestParamsForMode, matchId],
  );

  // Clear user-specific state before painting a new session.
  useLayoutEffect(() => {
    mountedRef.current = true;
    sessionEpochRef.current += 1;
    requestGenRef.current += 1;
    lastAcceptedSeqRef.current = 0;
    latestInvalidatedSeqRef.current = 0;
    lastScopeKeyRef.current = null;
    clearMovementBaselines();
    setPageState(0);
    setData(null);
    setError(null);
    setStale(false);
    setLoading(true);
    needsRefreshRef.current = true;
  }, [matchId, cursorEpoch, authStatus, user?.id, token, clearMovementBaselines]);

  useEffect(() => {
    const params = getRequestParamsForMode(viewMode, page);
    setError(null);
    if (authStatus === 'restoring' || !params) return;
    const scope = `${matchId}:${params.limit}:${params.offset}`;
    if (lastScopeKeyRef.current && !needsRefreshRef.current &&
        (lastScopeKeyRef.current === scope || viewMode === 'predictions')) {
      setRefreshing(false);
      return;
    }
    // Defer until React has finished mounting so a discarded mount sends no request.
    const timer = setTimeout(() => void performFetch({ force: true }), 0);
    return () => {
      clearTimeout(timer);
      requestGenRef.current += 1;
      abortRef.current?.abort();
      abortRef.current = null;
      inFlightRef.current = false;
      queuedRef.current = false;
    };
  }, [viewMode, page, cursorEpoch, authStatus, matchId, token, user?.id, performFetch, getRequestParamsForMode]);

  // Refresh when hidden tab becomes visible
  useEffect(() => {
    const onVisibility = () => {
      if (document.visibilityState === 'visible' && authStatus !== 'restoring') {
        if (viewModeRef.current !== 'background') {
          suppressNextMovementRef.current = true;
          void performFetch();
        } else {
          needsRefreshRef.current = true;
        }
      }
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => document.removeEventListener('visibilitychange', onVisibility);
  }, [authStatus, performFetch]);

  useEffect(() => {
    return () => {
      mountedRef.current = false;
      clearDeltaTimer();
      abortRef.current?.abort();
    };
  }, [clearDeltaTimer]);

  const setPage = useCallback((nextPage: number) => {
    const clamped = Math.max(0, Math.floor(nextPage));
    if (clamped === pageRef.current) return;
    needsRefreshRef.current = true;
    suppressNextMovementRef.current = true;
    setPageState(clamped);
  }, []);

  const retry = useCallback(() => {
    setError(null);
    void performFetch({ force: true });
  }, [performFetch]);

  const handleLeaderboardInvalidated = useCallback(
    (asOfSeq?: number) => {
      if (asOfSeq !== undefined && asOfSeq <= lastAcceptedSeqRef.current) return;
      if (typeof asOfSeq === 'number' && asOfSeq > latestInvalidatedSeqRef.current) {
        latestInvalidatedSeqRef.current = asOfSeq;
      }
      needsRefreshRef.current = true;
      if (viewModeRef.current === 'background' || document.hidden) {
        setStale(true);
        return;
      }
      void performFetch();
    },
    [performFetch],
  );

  const handleLiveSynchronized = useCallback(
    (isReconnect: boolean) => {
      if (!isReconnect) return;
      clearMovementBaselines();
      setStale(true);
      needsRefreshRef.current = true;
      if (viewModeRef.current === 'background' || document.hidden) {
        setStale(true);
        return;
      }
      void performFetch({ force: true });
    },
    [clearMovementBaselines, performFetch],
  );

  // Never present the previous page as the top three or a preview as a full table.
  const compatible = data && (
    viewMode === 'leaderboard'
      ? data.pagination.limit === LEADERBOARD_PAGE_SIZE && data.pagination.offset === page * LEADERBOARD_PAGE_SIZE
      : viewMode !== 'live' || (data.pagination.offset === 0 && data.pagination.limit >= 3)
  );
  const visible = compatible ? data : null;

  return {
    data: visible,
    entries: visible?.leaderboard ?? [],
    me: isAuthenticated ? (data?.me ?? null) : null,
    totalParticipants: data?.totalParticipants ?? 0,
    page,
    pageSize: LEADERBOARD_PAGE_SIZE,
    loading: loading || (!visible && !error),
    refreshing,
    error,
    stale,
    deltasByUser,
    myRankDelta,
    myAnnouncement,
    setPage,
    retry,
    handleLeaderboardInvalidated,
    handleLiveSynchronized,
  };
}
