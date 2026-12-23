import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useAuth } from './useAuth';
import { ApiError } from '../services/api';
import { fetchPredictionState, submitPrediction } from '../services/predictions';
import type { ScorecardResponse } from '../types/liveMatch';
import type {
  PredictionBucket,
  PredictionStateResponse,
  PublicPrediction,
} from '../types/predictions';
import {
  buildPredictionTargetKey,
  describeTargetTransition,
  detectNewSettledResult,
  formatPredictionBucket,
  mapPredictionSubmitError,
} from '../utils/predictionHelpers';

export interface UsePredictionsParams {
  readonly matchId: string;
  readonly cursorEpoch: number;
  readonly scorecard: ScorecardResponse | null;
}

export interface UsePredictionsResult {
  readonly predictionState: PredictionStateResponse | null;
  readonly loading: boolean;
  readonly syncing: boolean;
  readonly stateError: string | null;
  readonly selectedBucket: PredictionBucket | null;
  readonly submitting: boolean;
  readonly submitError: string | null;
  readonly ambiguousSubmitError: boolean;
  readonly transitionNotice: string | null;
  readonly newlySettledResult: PublicPrediction | null;
  readonly predictionAnnouncement: string;
  readonly selectBucket: (bucket: PredictionBucket) => void;
  readonly lockInPrediction: () => Promise<void>;
  readonly retryLoad: () => void;
  readonly dismissResultReveal: () => void;
  readonly dismissTransitionNotice: () => void;
  readonly handlePredictionsUpdated: (asOfSeq: number) => void;
  readonly handleLiveSynchronized: () => void;
}

export function usePredictions({
  matchId,
  cursorEpoch,
  scorecard,
}: UsePredictionsParams): UsePredictionsResult {
  const { user, token, status: authStatus, isAuthenticated, expireSession } = useAuth();

  const [predictionState, setPredictionState] = useState<PredictionStateResponse | null>(null);
  const [requiredSeq, setRequiredSeq] = useState(0);
  const [syncing, setSyncing] = useState(true);
  const [loading, setLoading] = useState(true);
  const [stateError, setStateError] = useState<string | null>(null);

  const [selectedBucket, setSelectedBucket] = useState<PredictionBucket | null>(null);
  const [selectedTargetKey, setSelectedTargetKey] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [ambiguousSubmitError, setAmbiguousSubmitError] = useState(false);
  const [transitionNotice, setTransitionNotice] = useState<string | null>(null);
  const [newlySettledResult, setNewlySettledResult] = useState<PublicPrediction | null>(null);
  const [predictionAnnouncement, setPredictionAnnouncement] = useState('');

  // Lifecycle and race-condition guards
  const mountedRef = useRef(true);
  const sessionEpochRef = useRef(0);
  const stateRequestGenRef = useRef(0);
  const lastStateSeqRef = useRef(0);

  const stateAbortRef = useRef<AbortController | null>(null);
  const stateInFlightRef = useRef(false);
  const stateQueuedRef = useRef(false);
  const submittingRef = useRef(false);

  const prevWindowRef = useRef<PredictionStateResponse['window'] | null>(null);
  const selectedBucketRef = useRef<PredictionBucket | null>(null);
  const selectedTargetKeyRef = useRef<string | null>(null);
  selectedBucketRef.current = selectedBucket;
  selectedTargetKeyRef.current = selectedTargetKey;

  // Seen settled IDs for deduplicating result reveal animations
  const baselineInitRef = useRef(false);
  const seenIdsRef = useRef<Set<string>>(new Set());

  // Track latest auth values in refs for async checks
  const authSessionRef = useRef({ userId: user?.id ?? null, token, isAuthenticated });
  authSessionRef.current = { userId: user?.id ?? null, token, isAuthenticated };

  const applyServerState = useCallback(
    (
      next: PredictionStateResponse,
      epoch: number,
      userId: string | null,
    ) => {
      if (!mountedRef.current || epoch !== sessionEpochRef.current) return;

      const prevWindow = prevWindowRef.current;
      const nextTargetKey = buildPredictionTargetKey(matchId, next.window);

      // Clear local selection if the target window changed while user had an unsubmitted pick.
      if (
        selectedTargetKeyRef.current !== null &&
        selectedTargetKeyRef.current !== nextTargetKey
      ) {
        if (selectedBucketRef.current !== null) {
          const msg = describeTargetTransition(prevWindow, next.window);
          if (msg) {
            setTransitionNotice(msg);
            setPredictionAnnouncement(msg);
          }
        }
        setSelectedBucket(null);
        setSelectedTargetKey(null);
        setSubmitError(null);
        setAmbiguousSubmitError(false);
      }

      prevWindowRef.current = next.window;
      lastStateSeqRef.current = Math.max(lastStateSeqRef.current, next.asOfSeq);

      // Result reveal detection & deduplication (authenticated users only)
      if (userId) {
        const { latestNewResult, updatedSeenIds } = detectNewSettledResult({
          userId,
          matchId,
          recentResults: next.recentResults,
          baselineInitialized: baselineInitRef.current,
          seenIds: seenIdsRef.current,
        });
        baselineInitRef.current = true;
        seenIdsRef.current = updatedSeenIds;

        if (latestNewResult) {
          setNewlySettledResult(latestNewResult);
          if (latestNewResult.status === 'void') {
            setPredictionAnnouncement(
              `Prediction for Over ${latestNewResult.displayOver} was voided.`,
            );
          } else {
            const pts = latestNewResult.pointsAwarded ?? 0;
            setPredictionAnnouncement(
              `Over ${latestNewResult.displayOver} settled: ${latestNewResult.actualRuns ?? 0} runs. You earned ${pts} points.`,
            );
          }
        }
      }

      setPredictionState(next);
      setStateError(null);
      setLoading(false);
    },
    [matchId],
  );

  const refreshState = useCallback(async () => {
    if (!mountedRef.current) return;
    if (authStatus === 'restoring') return;

    if (stateInFlightRef.current) {
      stateQueuedRef.current = true;
      return;
    }

    stateInFlightRef.current = true;
    stateQueuedRef.current = false;

    const epoch = sessionEpochRef.current;
    const reqGen = ++stateRequestGenRef.current;
    const activeToken = authSessionRef.current.isAuthenticated ? authSessionRef.current.token : null;
    const activeUserId = authSessionRef.current.userId;

    stateAbortRef.current?.abort();
    const controller = new AbortController();
    stateAbortRef.current = controller;

    try {
      const data = await fetchPredictionState(matchId, {
        token: activeToken,
        signal: controller.signal,
      });

      if (!mountedRef.current || epoch !== sessionEpochRef.current) return;
      if (reqGen !== stateRequestGenRef.current) return;
      if (data.asOfSeq < lastStateSeqRef.current) return;

      applyServerState(data, epoch, activeUserId);
      if (!stateQueuedRef.current) setSyncing(false);
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') return;
      if (!mountedRef.current || epoch !== sessionEpochRef.current) return;
      if (reqGen !== stateRequestGenRef.current) return;

      if (error instanceof ApiError && error.kind === 'unauthorized' && activeToken) {
        expireSession('Your session expired. Sign in again to submit predictions.');
        return;
      }

      setLoading(false);
      setStateError(
        error instanceof ApiError && error.status === 404
          ? 'Match predictions were not found.'
          : 'Unable to load predictions right now.',
      );
    } finally {
      if (stateAbortRef.current === controller) {
        stateInFlightRef.current = false;
        if (stateQueuedRef.current && mountedRef.current && epoch === sessionEpochRef.current) {
          stateQueuedRef.current = false;
          void refreshState();
        }
      }
    }
  }, [applyServerState, authStatus, expireSession, matchId]);

  // Reset private state & re-fetch whenever matchId or authenticated user session changes.
  useLayoutEffect(() => {
    mountedRef.current = true;
    if (authStatus === 'restoring') {
      return;
    }

    sessionEpochRef.current += 1;
    stateRequestGenRef.current += 1;
    lastStateSeqRef.current = 0;
    stateInFlightRef.current = false;
    stateQueuedRef.current = false;
    submittingRef.current = false;
    baselineInitRef.current = false;
    seenIdsRef.current = new Set();

    stateAbortRef.current?.abort();

    setSubmitting(false);
    setSubmitError(null);
    setAmbiguousSubmitError(false);
    setNewlySettledResult(null);
    setTransitionNotice(null);

    prevWindowRef.current = null;
    setRequiredSeq(0);
    setPredictionState(null);
    setSelectedBucket(null);
    setSelectedTargetKey(null);
    setStateError(null);
    setPredictionAnnouncement('');
    setLoading(true);
    setSyncing(true);
    void refreshState();
  }, [matchId, cursorEpoch, authStatus, user?.id, token]);

  useEffect(() => {
    return () => {
      mountedRef.current = false;
      stateAbortRef.current?.abort();
    };
  }, []);

  // Refresh when tab becomes visible after being hidden.
  useEffect(() => {
    const onVisibility = () => {
      if (document.visibilityState === 'visible' && authStatus !== 'restoring') {
        void refreshState();
      }
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => document.removeEventListener('visibilitychange', onVisibility);
  }, [authStatus, refreshState]);

  // Refresh once when the scorecard has advanced beyond an open target.
  // A first-over window may legitimately be ahead of the current scorecard.
  const window = predictionState?.window;
  const windowKey = buildPredictionTargetKey(matchId, window);
  const scorecardPastWindow =
    window?.status === 'open' && scorecard !== null && scorecard.match.cycleNumber !== null &&
    (scorecard.match.cycleNumber > window.cycleNumber ||
      (scorecard.match.cycleNumber === window.cycleNumber &&
        scorecard.currentInnings !== null &&
        (scorecard.currentInnings.inningsNumber > window.innings ||
          (scorecard.currentInnings.inningsNumber === window.innings &&
            (scorecard.currentInnings.legalBalls > window.over * 6 ||
              scorecard.currentInnings.currentOverDeliveries.some((delivery) => delivery.over === window.over))))));

  useEffect(() => {
    if (scorecardPastWindow) void refreshState();
  }, [refreshState, scorecardPastWindow, windowKey]);

  const windowSyncing =
    syncing || scorecardPastWindow || (predictionState?.asOfSeq ?? 0) < requiredSeq;

  const selectBucket = useCallback(
    (bucket: PredictionBucket) => {
      if (submittingRef.current || windowSyncing) return;
      if (!predictionState || predictionState.window.status !== 'open') return;
      if (predictionState.myPrediction !== null) return;

      const targetKey = buildPredictionTargetKey(matchId, predictionState.window);
      setSelectedBucket(bucket);
      setSelectedTargetKey(targetKey);
      setSubmitError(null);
      setAmbiguousSubmitError(false);
      setTransitionNotice(null);
    },
    [matchId, predictionState, windowSyncing],
  );

  const lockInPrediction = useCallback(async () => {
    if (submittingRef.current || windowSyncing) return;
    if (authStatus !== 'authenticated' || !token) return;
    if (!predictionState || predictionState.window.status !== 'open') return;
    if (predictionState.myPrediction !== null) return;
    if (!selectedBucket) return;

    const targetWindow = predictionState.window;
    const expectedTargetKey = buildPredictionTargetKey(matchId, targetWindow);
    if (selectedTargetKey !== expectedTargetKey) {
      setSelectedBucket(null);
      setSelectedTargetKey(null);
      setSubmitError('The prediction window changed. Please select a run range again.');
      return;
    }

    if (ambiguousSubmitError) return;

    submittingRef.current = true;
    setSubmitting(true);
    setSubmitError(null);
    setAmbiguousSubmitError(false);

    const epoch = sessionEpochRef.current;

    try {
      const response = await submitPrediction(
        matchId,
        {
          innings: targetWindow.innings,
          over: targetWindow.over,
          bucket: selectedBucket,
          expectedCycleNumber: targetWindow.cycleNumber,
        },
        { token },
      );

      if (!mountedRef.current || epoch !== sessionEpochRef.current) return;

      // Invalidate any older in-flight GET so same-sequence GET cannot erase confirmed POST.
      stateRequestGenRef.current += 1;
      setSelectedBucket(null);
      setSelectedTargetKey(null);
      setTransitionNotice(null);
      setPredictionAnnouncement(
        `Prediction locked: ${formatPredictionBucket(response.prediction.bucket)} runs for Over ${response.prediction.displayOver}.`,
      );

      setPredictionState((prev) =>
        prev && buildPredictionTargetKey(matchId, prev.window) === expectedTargetKey
          ? {
              ...prev,
              myPrediction: response.prediction,
            }
          : prev,
      );

      void refreshState();
    } catch (error) {
      if (!mountedRef.current || epoch !== sessionEpochRef.current) return;

      if (error instanceof ApiError && error.kind === 'unauthorized') {
        expireSession('Your session expired. Please sign in again.');
        return;
      }

      const mapped = mapPredictionSubmitError(error);

      if (mapped.isAmbiguousNetworkError) {
        // Attempt authoritative GET reconciliation before claiming failure.
        try {
          const reconciled = await fetchPredictionState(matchId, { token });
          if (!mountedRef.current || epoch !== sessionEpochRef.current) return;

          const matchesTarget = (p: PublicPrediction | null) =>
            p !== null &&
            p.cycleNumber === targetWindow.cycleNumber &&
            p.innings === targetWindow.innings &&
            p.over === targetWindow.over;

          if (reconciled.asOfSeq >= lastStateSeqRef.current && (
            matchesTarget(reconciled.myPrediction) ||
            matchesTarget(reconciled.activePrediction) ||
            reconciled.recentResults.some((r) => matchesTarget(r))
          )) {
            stateRequestGenRef.current += 1;
            setSelectedBucket(null);
            setSelectedTargetKey(null);
            setSubmitError(null);
            setAmbiguousSubmitError(false);
            applyServerState(reconciled, epoch, authSessionRef.current.userId);
            return;
          }
        } catch {
          // Reconciliation also failed; surface ambiguous network notice.
        }
      }

      if (!mountedRef.current || epoch !== sessionEpochRef.current) return;
      setSubmitError(mapped.message);
      setAmbiguousSubmitError(mapped.isAmbiguousNetworkError);
      if (mapped.clearSelection) {
        setSelectedBucket(null);
        setSelectedTargetKey(null);
      }
      if (mapped.shouldRefresh) {
        void refreshState();
      }
    } finally {
      if (mountedRef.current && epoch === sessionEpochRef.current) {
        submittingRef.current = false;
        setSubmitting(false);
      }
    }
  }, [
    applyServerState,
    authStatus,
    expireSession,
    matchId,
    predictionState,
    refreshState,
    selectedBucket,
    selectedTargetKey,
    token,
    windowSyncing,
    ambiguousSubmitError,
  ]);

  const handlePredictionsUpdated = useCallback(
    (asOfSeq: number) => {
      if (asOfSeq <= lastStateSeqRef.current) return;
      setRequiredSeq((previous) => Math.max(previous, asOfSeq));
      void refreshState();
    },
    [refreshState],
  );

  const handleLiveSynchronized = useCallback(
    () => {
      setSyncing(true);
      void refreshState();
    },
    [refreshState],
  );

  const retryLoad = useCallback(() => {
    setStateError(null);
    setSubmitError(null);
    setAmbiguousSubmitError(false);
    setSyncing(true);
    void refreshState();
  }, [refreshState]);

  const dismissResultReveal = useCallback(() => {
    setNewlySettledResult(null);
  }, []);

  const dismissTransitionNotice = useCallback(() => {
    setTransitionNotice(null);
  }, []);

  // Keep local selection valid only if it matches the current open window.
  const currentTargetKey = useMemo(
    () => buildPredictionTargetKey(matchId, predictionState?.window),
    [matchId, predictionState?.window],
  );
  const effectiveSelectedBucket =
    selectedTargetKey !== null && selectedTargetKey === currentTargetKey ? selectedBucket : null;

  return {
    predictionState,
    loading,
    syncing: windowSyncing,
    stateError,
    selectedBucket: effectiveSelectedBucket,
    submitting,
    submitError,
    ambiguousSubmitError,
    transitionNotice,
    newlySettledResult,
    predictionAnnouncement,
    selectBucket,
    lockInPrediction,
    retryLoad,
    dismissResultReveal,
    dismissTransitionNotice,
    handlePredictionsUpdated,
    handleLiveSynchronized,
  };
}
