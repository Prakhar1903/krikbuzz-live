import { useCallback, useEffect, useRef, useState } from 'react';
import { fetchCycleBallsPage } from '../services/matches';
import type { ConnectionStatus, PublicBall } from '../types/liveMatch';
import {
  type CycleHistoryLoad,
  isCycleHistoryContiguous,
  loadCycleBallPages,
  mergeCycleBalls,
} from '../utils/wagonWheel';

export interface CycleWagonHistoryState {
  readonly balls: readonly PublicBall[];
  readonly firstSeq: number | null;
  readonly highWaterSeq: number;
  readonly loaded: boolean;
  readonly loading: boolean;
  readonly refreshing: boolean;
  readonly complete: boolean;
  readonly error: string | null;
}

const EMPTY_HISTORY: CycleWagonHistoryState = {
  balls: [],
  firstSeq: null,
  highWaterSeq: 0,
  loaded: false,
  loading: true,
  refreshing: false,
  complete: false,
  error: null,
};

function getLastSeq(balls: readonly PublicBall[]): number {
  return balls.reduce((maxSeq, ball) => Math.max(maxSeq, ball.seq), 0);
}

export function useCycleWagonHistory({
  matchId,
  cycleId,
  liveDeliveries,
  connectionStatus,
  gapDetected,
  enabled = true,
}: {
  readonly matchId: string;
  readonly cycleId: string | null;
  readonly liveDeliveries: readonly PublicBall[];
  readonly connectionStatus: ConnectionStatus;
  readonly gapDetected: boolean;
  readonly enabled?: boolean;
}) {
  const [history, setHistory] = useState<CycleWagonHistoryState>(EMPTY_HISTORY);
  const [retryToken, setRetryToken] = useState(0);
  const requestControllerRef = useRef<AbortController | null>(null);
  const previousConnectionRef = useRef(connectionStatus);
  const pendingCatchupRef = useRef(false);
  const previousGapRef = useRef(false);

  const requestHistory = useCallback(
    async (since: number) => {
      if (!cycleId || !enabled) return;
      requestControllerRef.current?.abort();
      const controller = new AbortController();
      requestControllerRef.current = controller;
      setHistory((current) => ({
        ...current,
        loading: !current.loaded,
        refreshing: current.loaded,
        error: null,
      }));

      let result: CycleHistoryLoad;
      try {
        result = await loadCycleBallPages(fetchCycleBallsPage, {
          matchId,
          cycleId,
          since,
          signal: controller.signal,
        });
      } catch (error) {
        if (controller.signal.aborted) return;
        setHistory((current) => ({
          ...current,
          loaded: true,
          loading: false,
          refreshing: false,
          complete: false,
          error: error instanceof Error ? error.message : 'Cycle history could not be verified.',
        }));
        return;
      }
      if (controller.signal.aborted) return;

      setHistory((current) => {
        const balls = mergeCycleBalls(current.balls, result.balls, matchId, cycleId);
        // The live feed is capped. Only the cycle endpoint can establish its first ball.
        const firstSeq = result.firstSeq ?? current.firstSeq;
        const highWaterSeq = Math.max(current.highWaterSeq, result.highWaterSeq);
        const throughSeq = Math.max(highWaterSeq, getLastSeq(balls));
        const complete = result.error === null && (
          firstSeq === null
            ? throughSeq === 0 && balls.length === 0 && result.complete
            : isCycleHistoryContiguous(balls, firstSeq, throughSeq));
        const error = complete ? null : result.error ?? 'Cycle history has missing delivery sequences.';
        return {
          balls,
          firstSeq,
          highWaterSeq,
          loaded: true,
          loading: false,
          refreshing: false,
          complete,
          error,
        };
      });
    },
    [cycleId, matchId],
  );

  useEffect(() => {
    if (!enabled) return;
    if (!cycleId) {
      setHistory({
        ...EMPTY_HISTORY,
        loaded: true,
        loading: false,
        complete: true,
      });
      return;
    }

    void requestHistory(0);
    return () => {
      requestControllerRef.current?.abort();
      requestControllerRef.current = null;
    };
  }, [cycleId, enabled, matchId, requestHistory, retryToken]);

  useEffect(() => {
    if (!enabled || !cycleId || liveDeliveries.length === 0) return;
    setHistory((current) => {
      const balls = mergeCycleBalls(current.balls, liveDeliveries, matchId, cycleId);
      if (balls.length === current.balls.length) return current;

      const firstSeq = current.firstSeq;
      const throughSeq = Math.max(current.highWaterSeq, getLastSeq(balls));
      const complete =
        firstSeq !== null && !current.error
          ? isCycleHistoryContiguous(balls, firstSeq, throughSeq)
          : throughSeq === 0 && current.complete;
      return {
        ...current,
        balls,
        firstSeq,
        complete,
        error: current.error,
      };
    });
  }, [cycleId, liveDeliveries, matchId]);

  useEffect(() => {
    const previous = previousConnectionRef.current;
    previousConnectionRef.current = connectionStatus;
    if (previous !== 'live' && connectionStatus === 'live') {
      pendingCatchupRef.current = true;
    }
    if (gapDetected && !previousGapRef.current) pendingCatchupRef.current = true;
    previousGapRef.current = gapDetected;

    // A snapshot can advance beyond the bounded feed during reconnect. Repair
    // an actual gap once, without retrying a failed request on every delivery.
    const needsRepair = !history.complete && !history.error && !history.refreshing &&
      connectionStatus === 'live';
    if ((pendingCatchupRef.current || needsRepair) && history.loaded && cycleId) {
      pendingCatchupRef.current = false;
      const cursor = history.complete ? getLastSeq(history.balls) : 0;
      void requestHistory(cursor);
    }
  }, [
    connectionStatus,
    cycleId,
    gapDetected,
    history.complete,
    history.balls,
    history.highWaterSeq,
    history.error,
    history.refreshing,
    history.loaded,
    requestHistory,
  ]);

  const retry = useCallback(() => {
    setRetryToken((value) => value + 1);
  }, []);

  return { history, retry };
}

