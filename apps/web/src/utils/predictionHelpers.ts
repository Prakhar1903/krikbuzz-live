import { ApiError } from '../services/api';
import type { PublicBall, ScorecardResponse } from '../types/liveMatch';
import type {
  PredictionBucket,
  PredictionWindow,
  PublicPrediction,
} from '../types/predictions';
import type { LiveScoreOverlay } from './liveMatchReducer';

export const PREDICTION_BUCKETS: readonly PredictionBucket[] = ['0-5', '6-10', '11+'];

export interface BucketMeta {
  readonly apiValue: PredictionBucket;
  readonly displayLabel: string;
  readonly descriptor: string;
  readonly ariaLabel: string;
}

const BUCKET_META_MAP: Record<PredictionBucket, BucketMeta> = {
  '0-5': {
    apiValue: '0-5',
    displayLabel: '0–5',
    descriptor: 'Quiet',
    ariaLabel: '0 to 5 runs, Quiet',
  },
  '6-10': {
    apiValue: '6-10',
    displayLabel: '6–10',
    descriptor: 'Steady',
    ariaLabel: '6 to 10 runs, Steady',
  },
  '11+': {
    apiValue: '11+',
    displayLabel: '11+',
    descriptor: 'Explosive',
    ariaLabel: '11 or more runs, Explosive',
  },
};

export function formatPredictionBucket(bucket: PredictionBucket): string {
  return BUCKET_META_MAP[bucket].displayLabel;
}

export function getBucketMeta(bucket: PredictionBucket): BucketMeta {
  return BUCKET_META_MAP[bucket];
}

export function classifyRunsIntoBucket(runs: number): PredictionBucket {
  if (runs <= 5) return '0-5';
  if (runs <= 10) return '6-10';
  return '11+';
}

export function buildPredictionTargetKey(
  matchId: string,
  window: PredictionWindow | null | undefined,
): string | null {
  if (!window || window.status !== 'open') return null;
  return `${matchId}:${window.cycleNumber}:${window.innings}:${window.over}`;
}

export function describeTargetTransition(
  prevWindow: PredictionWindow | null,
  nextWindow: PredictionWindow | null,
): string | null {
  if (!prevWindow || prevWindow.status !== 'open') return null;
  if (!nextWindow || nextWindow.status !== 'open') {
    return `Over ${prevWindow.displayOver} is no longer open for predictions.`;
  }
  if (
    prevWindow.cycleNumber === nextWindow.cycleNumber &&
    prevWindow.innings === nextWindow.innings &&
    prevWindow.over === nextWindow.over
  ) {
    return null;
  }
  if (
    prevWindow.cycleNumber === nextWindow.cycleNumber &&
    prevWindow.innings === nextWindow.innings &&
    nextWindow.over > prevWindow.over
  ) {
    return `Over ${prevWindow.displayOver} has started. Choose a prediction for Over ${nextWindow.displayOver}.`;
  }
  if (prevWindow.cycleNumber !== nextWindow.cycleNumber) {
    return `A new match has started. Choose a prediction for Over ${nextWindow.displayOver}.`;
  }
  return `The prediction window moved to Over ${nextWindow.displayOver}.`;
}

export interface OverProgressInfo {
  readonly currentDisplayOver: number | null;
  readonly targetDisplayOver: number | null;
  readonly legalBalls: number;
  readonly illegalDeliveries: number;
  readonly isBoundaryComplete: boolean;
  readonly statusText: string;
}

export function deriveOverProgress(params: {
  readonly window: PredictionWindow | null;
  readonly feedDeliveries: readonly PublicBall[];
  readonly scorecard: ScorecardResponse | null;
  readonly liveOverlay: LiveScoreOverlay | null;
}): OverProgressInfo {
  const { window, feedDeliveries, scorecard, liveOverlay } = params;
  if (!window || window.status !== 'open') {
    return {
      currentDisplayOver: null,
      targetDisplayOver: null,
      legalBalls: 0,
      illegalDeliveries: 0,
      isBoundaryComplete: false,
      statusText: 'Waiting for next prediction window',
    };
  }

  // Predicting Over 1 (over === 0): match/innings hasn't bowled a ball in Over 1 yet.
  if (window.over === 0) {
    const firstOverDeliveries = feedDeliveries.filter(
      (d) =>
        d.cycleNumber === window.cycleNumber &&
        d.innings === window.innings &&
        d.over === 0,
    );
    const legalBalls = firstOverDeliveries.filter((d) => d.isLegal).length;
    const illegalDeliveries = firstOverDeliveries.length - legalBalls;
    return {
      currentDisplayOver: null,
      targetDisplayOver: window.displayOver,
      legalBalls,
      illegalDeliveries,
      isBoundaryComplete: false,
      statusText: `Closes when Over ${window.displayOver} begins`,
    };
  }

  const watchedOver = window.over - 1;
  const watchedDisplayOver = window.displayOver - 1;

  const sameOverDeliveries = feedDeliveries.filter(
    (d) =>
      d.cycleNumber === window.cycleNumber &&
      d.innings === window.innings &&
      d.over === watchedOver,
  );

  let legalBalls = sameOverDeliveries.filter((d) => d.isLegal).length;
  const illegalDeliveries = sameOverDeliveries.length - legalBalls;

  // Fallback to authoritative innings legalBalls if feedDeliveries hasn't loaded that over.
  const overlayMatches =
    liveOverlay !== null &&
    scorecard !== null &&
    liveOverlay.cycleId === scorecard.match.cycleId &&
    liveOverlay.innings === window.innings &&
    scorecard.match.cycleNumber === window.cycleNumber;

  const authoritativeLegalBalls = overlayMatches
    ? liveOverlay.legalBalls
    : scorecard?.currentInnings &&
        scorecard.match.cycleNumber === window.cycleNumber &&
        scorecard.currentInnings.inningsNumber === window.innings
      ? scorecard.currentInnings.legalBalls
      : null;

  if (sameOverDeliveries.length === 0 && authoritativeLegalBalls !== null) {
    const completedOvers = Math.floor(authoritativeLegalBalls / 6);
    if (completedOvers >= watchedOver + 1) {
      legalBalls = 6;
    } else if (completedOvers === watchedOver) {
      legalBalls = authoritativeLegalBalls % 6;
    }
  }

  const clampedLegal = Math.max(0, Math.min(6, legalBalls));
  const isBoundaryComplete = clampedLegal === 6;

  const statusText = isBoundaryComplete
    ? `Next over starts shortly · Closes when Over ${window.displayOver} begins`
    : `Closes when Over ${window.displayOver} begins`;

  return {
    currentDisplayOver: watchedDisplayOver,
    targetDisplayOver: window.displayOver,
    legalBalls: clampedLegal,
    illegalDeliveries,
    isBoundaryComplete,
    statusText,
  };
}

export interface ActiveOverProgress {
  readonly runs: number;
  readonly legalBalls: number;
  readonly totalDeliveries: number;
  readonly currentBucket: PredictionBucket;
  readonly isSyncing: boolean;
}

export function deriveActiveOverProgress(params: {
  readonly activePrediction: PublicPrediction | null;
  readonly feedDeliveries: readonly PublicBall[];
  readonly scorecard: ScorecardResponse | null;
  readonly liveOverlay: LiveScoreOverlay | null;
}): ActiveOverProgress | null {
  const { activePrediction, feedDeliveries, scorecard, liveOverlay } = params;
  if (!activePrediction) return null;

  const sameOver = feedDeliveries.filter(
    (d) =>
      d.cycleNumber === activePrediction.cycleNumber &&
      d.innings === activePrediction.innings &&
      d.over === activePrediction.over,
  );

  const legalBalls = sameOver.filter((d) => d.isLegal).length;
  const totalDeliveries = sameOver.length;
  const runs = sameOver.reduce((sum, d) => sum + d.totalRuns, 0);

  // Check if authoritative state says balls have been bowled in this over that we don't have yet.
  let expectedLegalInOver = 0;
  const overlayMatches =
    liveOverlay !== null &&
    scorecard !== null &&
    liveOverlay.cycleId === scorecard.match.cycleId &&
    liveOverlay.innings === activePrediction.innings &&
    scorecard.match.cycleNumber === activePrediction.cycleNumber;

  const authLegal = overlayMatches
    ? liveOverlay.legalBalls
    : scorecard?.currentInnings &&
        scorecard.match.cycleNumber === activePrediction.cycleNumber &&
        scorecard.currentInnings.inningsNumber === activePrediction.innings
      ? scorecard.currentInnings.legalBalls
      : null;

  if (authLegal !== null) {
    const overStart = activePrediction.over * 6;
    if (authLegal > overStart) {
      expectedLegalInOver = Math.min(6, authLegal - overStart);
    }
  }

  const isSyncing =
    (expectedLegalInOver > 0 && legalBalls < expectedLegalInOver) ||
    (totalDeliveries > 0 && sameOver[0]!.ball > 1 && sameOver[0]!.isLegal);

  return {
    runs,
    legalBalls,
    totalDeliveries,
    currentBucket: classifyRunsIntoBucket(runs),
    isSyncing,
  };
}

export interface MappedPredictionError {
  readonly message: string;
  readonly shouldRefresh: boolean;
  readonly clearSelection: boolean;
  readonly isAmbiguousNetworkError: boolean;
}

export function mapPredictionSubmitError(error: unknown): MappedPredictionError {
  if (error instanceof ApiError) {
    switch (error.code) {
      case 'PREDICTION_ALREADY_EXISTS':
        return {
          message: "You've already predicted this over.",
          shouldRefresh: true,
          clearSelection: false,
          isAmbiguousNetworkError: false,
        };
      case 'PREDICTION_LOCKED':
        return {
          message: 'This over has started. Pick the next one.',
          shouldRefresh: true,
          clearSelection: true,
          isAmbiguousNetworkError: false,
        };
      case 'INVALID_PREDICTION_TARGET':
        return {
          message: 'The prediction window has changed.',
          shouldRefresh: true,
          clearSelection: true,
          isAmbiguousNetworkError: false,
        };
      case 'STALE_MATCH_CYCLE':
        return {
          message: 'A new match has started. Choose a fresh prediction.',
          shouldRefresh: true,
          clearSelection: true,
          isAmbiguousNetworkError: false,
        };
      case 'FINAL_OVER_IN_PROGRESS':
        return {
          message: 'Final over in progress.',
          shouldRefresh: true,
          clearSelection: true,
          isAmbiguousNetworkError: false,
        };
      case 'RUNTIME_UNAVAILABLE':
      case 'INVALID_RUNTIME_STATE':
      case 'PREDICTION_WINDOW_UNAVAILABLE':
        return {
          message: 'Predictions are temporarily unavailable.',
          shouldRefresh: true,
          clearSelection: false,
          isAmbiguousNetworkError: false,
        };
      default:
        break;
    }

    if (error.kind === 'forbidden') {
      return {
        message: 'Your account cannot submit predictions for this match.',
        shouldRefresh: false,
        clearSelection: false,
        isAmbiguousNetworkError: false,
      };
    }

    if (error.kind === 'network' || error.kind === 'timeout') {
      return {
        message: "We couldn't confirm your prediction.",
        shouldRefresh: true,
        clearSelection: false,
        isAmbiguousNetworkError: true,
      };
    }
  }

  return {
    message: 'Could not lock in your prediction right now. Please try again.',
    shouldRefresh: true,
    clearSelection: false,
    isAmbiguousNetworkError: false,
  };
}

const MAX_SEEN_IDS = 50;

function getSeenStorageKey(userId: string, matchId: string): string {
  return `krikbuzz:pred-seen:${userId}:${matchId}`;
}

export function loadSeenPredictionIds(userId: string, matchId: string): string[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.sessionStorage.getItem(getSeenStorageKey(userId, matchId));
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((item): item is string => typeof item === 'string').slice(-MAX_SEEN_IDS);
  } catch {
    return [];
  }
}

export function saveSeenPredictionIds(
  userId: string,
  matchId: string,
  ids: readonly string[],
): void {
  if (typeof window === 'undefined') return;
  try {
    const bounded = ids.slice(-MAX_SEEN_IDS);
    window.sessionStorage.setItem(getSeenStorageKey(userId, matchId), JSON.stringify(bounded));
  } catch {
    // Ignore storage errors in private browsing or restricted contexts.
  }
}

/**
 * Tracks newly settled/void predictions without replaying animations across
 * page refreshes, reconnects, or tab switches.
 */
export function detectNewSettledResult(params: {
  readonly userId: string | null;
  readonly matchId: string;
  readonly recentResults: readonly PublicPrediction[];
  readonly baselineInitialized: boolean;
  readonly seenIds: Set<string>;
}): { readonly latestNewResult: PublicPrediction | null; readonly updatedSeenIds: Set<string> } {
  const { userId, matchId, recentResults, baselineInitialized, seenIds } = params;
  if (!userId) {
    return { latestNewResult: null, updatedSeenIds: seenIds };
  }

  const nextSeen = new Set(seenIds);
  if (!baselineInitialized) {
    for (const storedId of loadSeenPredictionIds(userId, matchId)) {
      nextSeen.add(storedId);
    }
    for (const item of recentResults) {
      nextSeen.add(item.id);
    }
    saveSeenPredictionIds(userId, matchId, Array.from(nextSeen));
    return { latestNewResult: null, updatedSeenIds: nextSeen };
  }

  const newlySettled: PublicPrediction[] = [];
  for (const item of recentResults) {
    if (!nextSeen.has(item.id)) {
      newlySettled.push(item);
      nextSeen.add(item.id);
    }
  }

  if (newlySettled.length > 0) {
    saveSeenPredictionIds(userId, matchId, Array.from(nextSeen));
  }

  // Surface only the most recently settled result to avoid replaying multiple animations.
  return {
    latestNewResult: newlySettled[0] ?? null,
    updatedSeenIds: nextSeen,
  };
}

export function shouldAcceptPredictionResponse(params: {
  readonly incomingSeq: number;
  readonly incomingEpoch: number;
  readonly currentSeq: number;
  readonly currentEpoch: number;
  readonly isPostConfirmation?: boolean;
}): boolean {
  if (params.incomingEpoch !== params.currentEpoch) {
    return false;
  }
  if (params.isPostConfirmation) {
    return params.incomingSeq >= params.currentSeq;
  }
  return params.incomingSeq >= params.currentSeq;
}
