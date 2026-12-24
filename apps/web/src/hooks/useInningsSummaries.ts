import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ApiError } from '../services/api';
import { fetchInningsSummaries } from '../services/inningsSummary';
import type {
  PublicInningsSummary,
  WsInningsSummaryUpdatedFrame,
} from '../types/inningsSummary';

const MAX_CACHED_CYCLES = 4;
const PENDING_RETRY_DELAYS_MS = [3000, 5000, 8000, 12000] as const;

export interface UseInningsSummariesOptions {
  readonly matchId: string;
  readonly activeCycleNumber: number | null;
  readonly completedCount: number;
  readonly cursorEpoch: number;
  readonly activeTabIsRecap: boolean;
}

export interface UseInningsSummariesResult {
  readonly currentCycleNumber: number | null;
  readonly latestCompletedCycleNumber: number | null;
  readonly selectedCycleNumber: number | null;
  readonly selectedInnings: 1 | 2;
  readonly summariesForSelectedCycle: readonly PublicInningsSummary[];
  readonly selectedSummary: PublicInningsSummary | null;
  readonly currentCycleSummaries: readonly PublicInningsSummary[];
  readonly previousCycleSummaries: readonly PublicInningsSummary[];
  readonly loading: boolean;
  readonly error: string | null;
  readonly hasNewRecapIndicator: boolean;
  readonly notice: string | null;
  readonly selectCycle: (cycleNumber: number) => void;
  readonly selectInnings: (innings: 1 | 2) => void;
  readonly openRecapFor: (cycleNumber: number, innings: 1 | 2) => void;
  readonly dismissNotice: () => void;
  readonly retry: () => void;
  readonly handleWsSummaryUpdated: (frame: WsInningsSummaryUpdatedFrame) => void;
  readonly handleLiveSynchronized: () => void;
}

function isSummaryCompleted(s: PublicInningsSummary): boolean {
  return s.status === 'ready' || s.status === 'fallback';
}

export function useInningsSummaries(
  options: UseInningsSummariesOptions,
): UseInningsSummariesResult {
  const { matchId, activeCycleNumber, activeTabIsRecap, completedCount, cursorEpoch } = options;

  const [summariesByCycle, setSummariesByCycle] = useState<
    ReadonlyMap<number, readonly PublicInningsSummary[]>
  >(() => new Map());
  const [latestCompletedCycleNumber, setLatestCompletedCycleNumber] = useState<number | null>(null);
  const [selectedCycleNumber, setSelectedCycleNumber] = useState<number | null>(activeCycleNumber);
  const [selectedInnings, setSelectedInnings] = useState<1 | 2>(1);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [hasNewRecapIndicator, setHasNewRecapIndicator] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  const cache = useRef(summariesByCycle);
  cache.current = summariesByCycle;
  const selected = useRef(selectedCycleNumber);
  selected.current = selectedCycleNumber;
  const abortControllersRef = useRef<Map<number, AbortController>>(new Map());
  const retryCountRef = useRef<Map<number, number>>(new Map());
  const retries = useRef(new Map<number, ReturnType<typeof setTimeout>>());
  const userPinnedCycleRef = useRef(false);
  const seenReadyKeysRef = useRef<Set<string>>(new Set());
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    const timers = retries.current;
    const controllers = abortControllersRef.current;
    return () => {
      mountedRef.current = false;
      timers.forEach(clearTimeout);
      timers.clear();
      for (const c of controllers.values()) c.abort();
      controllers.clear();
    };
  }, [matchId, cursorEpoch]);

  // Reset bounded cache when matchId changes
  useEffect(() => {
    setSummariesByCycle(new Map());
    setLatestCompletedCycleNumber(null);
    setSelectedCycleNumber(null);
    setSelectedInnings(1);
    setError(null);
    setHasNewRecapIndicator(false);
    setNotice(null);
    userPinnedCycleRef.current = false;
    seenReadyKeysRef.current.clear();
    retryCountRef.current.clear();
  }, [matchId, cursorEpoch]);

  const loadCycle = useCallback(
    async (cycleNumber?: number, { force = false }: { force?: boolean } = {}) => {
      const cacheKey = cycleNumber ?? activeCycleNumber ?? 0;
      if (!force && abortControllersRef.current.has(cacheKey)) {
        return;
      }

      // If all 2 innings in this cycle are already completed, avoid redundant fetches unless forced.
      if (!force && cycleNumber !== undefined) {
        const cached = cache.current.get(cycleNumber);
        if (cached && cached.length === 2 && cached.every(isSummaryCompleted)) {
          return;
        }
      }

      const prevCtrl = abortControllersRef.current.get(cacheKey);
      if (prevCtrl) prevCtrl.abort();
      const ctrl = new AbortController();
      abortControllersRef.current.set(cacheKey, ctrl);
      clearTimeout(retries.current.get(cacheKey));
      retries.current.delete(cacheKey);

      if (mountedRef.current) {
        setLoading(true);
        if (selected.current === null || selected.current === cacheKey) setError(null);
      }

      try {
        const res = await fetchInningsSummaries(matchId, {
          cycleNumber,
          signal: ctrl.signal,
        });
        if (!mountedRef.current || ctrl.signal.aborted) return;

        setSummariesByCycle((prev) => {
          const next = new Map(prev);
          next.set(res.cycleNumber, res.summaries);
          // Bound cache to MAX_CACHED_CYCLES most recent cycles
          while (next.size > MAX_CACHED_CYCLES) {
            const oldestKey = Array.from(next.keys()).filter(k => k !== selected.current && k !== activeCycleNumber).sort((a, b) => a - b)[0];
            if (oldestKey !== undefined) {
              next.delete(oldestKey);
            } else {
              break;
            }
          }
          return next;
        });

        setLatestCompletedCycleNumber(old => Math.max(old ?? 0, res.latestCompletedCycleNumber ?? 0) || null);
        setSelectedCycleNumber((prev) => prev ?? res.cycleNumber);

        for (const s of res.summaries) {
          if (isSummaryCompleted(s)) {
            seenReadyKeysRef.current.add(`${res.cycleNumber}:${s.innings}`);
            for (const key of seenReadyKeysRef.current) {
              if (Number(key.split(':')[0]) < res.cycleNumber - MAX_CACHED_CYCLES) seenReadyKeysRef.current.delete(key);
            }
          }
        }

        // Schedule bounded retry if any summary in this cycle is still pending/processing
        const hasPending = res.summaries.some((s) => !isSummaryCompleted(s));
        if (hasPending) {
          const attempts = retryCountRef.current.get(res.cycleNumber) ?? 0;
          if (attempts < PENDING_RETRY_DELAYS_MS.length) {
            const delay = PENDING_RETRY_DELAYS_MS[attempts]!;
            retryCountRef.current.set(res.cycleNumber, attempts + 1);
            retries.current.set(res.cycleNumber, setTimeout(() => {
              void loadCycle(res.cycleNumber, { force: true });
            }, delay));
          }
        } else {
          retryCountRef.current.delete(res.cycleNumber);
        }
      } catch (err) {
        if (!mountedRef.current || ctrl.signal.aborted) return;
        // Background refresh failures must not replace the selected match's UI.
        if (selected.current !== null && selected.current !== cacheKey) return;
        const msg =
          err instanceof ApiError
            ? err.message
            : 'Unable to load innings recap right now.';
        setError(msg);
      } finally {
        if (abortControllersRef.current.get(cacheKey) === ctrl) {
          abortControllersRef.current.delete(cacheKey);
        }
        if (mountedRef.current) {
          setLoading(abortControllersRef.current.size > 0);
        }
      }
    },
    [activeCycleNumber, matchId],
  );

  // Initial load & active cycle sync
  useEffect(() => {
    if (activeCycleNumber === null) return;
    setSelectedCycleNumber((prev) => {
      if (prev === null || !userPinnedCycleRef.current) {
        return activeCycleNumber;
      }
      return prev;
    });
    void loadCycle(activeCycleNumber, { force: completedCount > 0 });
  }, [activeCycleNumber, completedCount, cursorEpoch, loadCycle]);

  useEffect(() => {
    // Keep a reader on their recap across rollover only while the tab is open.
    userPinnedCycleRef.current = activeTabIsRecap && selectedCycleNumber !== null;
  }, [activeTabIsRecap, selectedCycleNumber]);

  // Also fetch latest completed cycle if different from activeCycleNumber (after rollover)
  useEffect(() => {
    if (
      latestCompletedCycleNumber !== null &&
      latestCompletedCycleNumber !== activeCycleNumber &&
      (cache.current.get(latestCompletedCycleNumber)?.length ?? 0) < 2
    ) {
      void loadCycle(latestCompletedCycleNumber, { force: false });
    }
  }, [activeCycleNumber, latestCompletedCycleNumber, loadCycle]);

  // Clear unread indicator when user opens Recap tab
  useEffect(() => {
    if (activeTabIsRecap) {
      setHasNewRecapIndicator(false);
    }
  }, [activeTabIsRecap]);

  // Visibility restoration reconciliation
  useEffect(() => {
    const onVisibility = () => {
      if (document.visibilityState === 'visible' && selectedCycleNumber !== null) {
        const current = summariesByCycle.get(selectedCycleNumber);
        if (!current || current.length < 2 || current.some((s) => !isSummaryCompleted(s))) {
          void loadCycle(selectedCycleNumber, { force: true });
        }
      }
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => document.removeEventListener('visibilitychange', onVisibility);
  }, [loadCycle, selectedCycleNumber, summariesByCycle]);

  const handleWsSummaryUpdated = useCallback(
    (frame: WsInningsSummaryUpdatedFrame) => {
      if (frame.matchId !== matchId) return;
      const key = `${frame.cycleNumber}:${frame.innings}`;
      if (seenReadyKeysRef.current.has(key) && cache.current.get(frame.cycleNumber)?.some(s => s.innings === frame.innings && isSummaryCompleted(s))) return;
      if (!seenReadyKeysRef.current.has(key)) {
        seenReadyKeysRef.current.add(key);
        if (!activeTabIsRecap) {
          setHasNewRecapIndicator(true);
        } else if (
          selectedCycleNumber !== null &&
          (selectedCycleNumber !== frame.cycleNumber || selectedInnings !== frame.innings)
        ) {
          setNotice(
            `New Innings ${frame.innings} recap is ready.`,
          );
        }
      }
      void loadCycle(frame.cycleNumber, { force: true });
    },
    [activeTabIsRecap, loadCycle, matchId, selectedCycleNumber, selectedInnings],
  );

  const handleLiveSynchronized = useCallback(() => {
    if (activeCycleNumber !== null) {
      void loadCycle(activeCycleNumber, { force: true });
    }
    if (
      latestCompletedCycleNumber !== null &&
      latestCompletedCycleNumber !== activeCycleNumber
    ) {
      void loadCycle(latestCompletedCycleNumber, { force: true });
    }
  }, [activeCycleNumber, latestCompletedCycleNumber, loadCycle]);

  const selectCycle = useCallback(
    (cycleNumber: number) => {
      userPinnedCycleRef.current = true;
      setSelectedCycleNumber(cycleNumber);
      setError(null);
      setNotice(null);
      if (!summariesByCycle.has(cycleNumber)) {
        void loadCycle(cycleNumber, { force: false });
      }
    },
    [loadCycle, summariesByCycle],
  );

  const selectInnings = useCallback((innings: 1 | 2) => {
    setSelectedInnings(innings);
  }, []);

  const openRecapFor = useCallback(
    (cycleNumber: number, innings: 1 | 2) => {
      userPinnedCycleRef.current = true;
      setSelectedCycleNumber(cycleNumber);
      setError(null);
      setSelectedInnings(innings);
      setHasNewRecapIndicator(false);
      setNotice(null);
      if (!summariesByCycle.has(cycleNumber)) {
        void loadCycle(cycleNumber, { force: false });
      }
    },
    [loadCycle, summariesByCycle],
  );

  const retry = useCallback(() => {
    const target = selectedCycleNumber ?? activeCycleNumber ?? undefined;
    if (target !== undefined) retryCountRef.current.delete(target);
    void loadCycle(target, { force: true });
  }, [activeCycleNumber, loadCycle, selectedCycleNumber]);

  const effectiveCycle = selectedCycleNumber ?? activeCycleNumber;
  const summariesForSelectedCycle = useMemo(
    () => (effectiveCycle !== null ? summariesByCycle.get(effectiveCycle) ?? [] : []),
    [effectiveCycle, summariesByCycle],
  );

  const selectedSummary = useMemo(
    () =>
      summariesForSelectedCycle.find((s) => s.innings === selectedInnings) ??
      summariesForSelectedCycle[0] ??
      null,
    [selectedInnings, summariesForSelectedCycle],
  );

  const currentCycleSummaries = useMemo(
    () => (activeCycleNumber !== null ? summariesByCycle.get(activeCycleNumber) ?? [] : []),
    [activeCycleNumber, summariesByCycle],
  );

  const previousCycleSummaries = useMemo(
    () =>
      latestCompletedCycleNumber !== null && latestCompletedCycleNumber !== activeCycleNumber
        ? summariesByCycle.get(latestCompletedCycleNumber) ?? []
        : [],
    [activeCycleNumber, latestCompletedCycleNumber, summariesByCycle],
  );

  return {
    currentCycleNumber: activeCycleNumber,
    latestCompletedCycleNumber,
    selectedCycleNumber: effectiveCycle,
    selectedInnings,
    summariesForSelectedCycle,
    selectedSummary,
    currentCycleSummaries,
    previousCycleSummaries,
    loading,
    error,
    hasNewRecapIndicator,
    notice,
    selectCycle,
    selectInnings,
    openRecapFor,
    dismissNotice: () => setNotice(null),
    retry,
    handleWsSummaryUpdated,
    handleLiveSynchronized,
  };
}
