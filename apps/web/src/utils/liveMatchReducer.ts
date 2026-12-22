import type {
  ConnectionStatus,
  PublicBall,
  ScorecardResponse,
  WsBallFrame,
} from '../types/liveMatch';
import { formatOversFromLegalBalls } from './scoreFormat';

export const MAX_FEED_DELIVERIES = 150;

export interface LiveScoreOverlay {
  readonly seq: number;
  readonly cycleId: string;
  readonly cycleNumber: number;
  readonly innings: 1 | 2;
  readonly runs: number;
  readonly wickets: number;
  readonly legalBalls: number;
  readonly overs: string;
  readonly freeHitPending: boolean;
  readonly currentOverNumber: number;
  readonly currentOverDeliveries: readonly PublicBall[];
  readonly lastBall: PublicBall;
}

export interface LiveMatchState {
  readonly initialized: boolean;
  readonly connectionStatus: ConnectionStatus;
  readonly scorecard: ScorecardResponse | null;
  readonly liveOverlay: LiveScoreOverlay | null;
  /** Oldest-first bounded feed for the active cycle. */
  readonly feedDeliveries: readonly PublicBall[];
  readonly activeCycleId: string | null;
  readonly activeCycleNumber: number | null;
  readonly lastAppliedSeq: number;
  readonly latestScorecardSeq: number;
  readonly visibleSeq: number;
  readonly lastAnimatedSeq: number | null;
  readonly gapDetected: boolean;
  readonly errorMessage: string | null;
}

export type LiveMatchAction =
  | { readonly type: 'SET_CONNECTION_STATUS'; readonly status: ConnectionStatus }
  | { readonly type: 'SET_ERROR'; readonly message: string | null; readonly status?: ConnectionStatus }
  | { readonly type: 'APPLY_SCORECARD'; readonly scorecard: ScorecardResponse }
  | {
      readonly type: 'APPLY_BALL';
      readonly ball: PublicBall | WsBallFrame;
      readonly isReplay?: boolean;
    }
  | {
      readonly type: 'APPLY_BALL_BATCH';
      readonly balls: readonly PublicBall[];
      readonly isReplay?: boolean;
    }
  | { readonly type: 'RESET_FOR_CURSOR_AHEAD'; readonly scorecard: ScorecardResponse };

export const initialLiveMatchState: LiveMatchState = {
  initialized: false,
  connectionStatus: 'loading',
  scorecard: null,
  liveOverlay: null,
  feedDeliveries: [],
  activeCycleId: null,
  activeCycleNumber: null,
  lastAppliedSeq: 0,
  latestScorecardSeq: 0,
  visibleSeq: 0,
  lastAnimatedSeq: null,
  gapDetected: false,
  errorMessage: null,
};

function mergeDeliveriesOldestFirst(
  existing: readonly PublicBall[],
  incoming: readonly PublicBall[],
): PublicBall[] {
  const bySeq = new Map<number, PublicBall>();
  for (const b of existing) {
    bySeq.set(b.seq, b);
  }
  for (const b of incoming) {
    const prev = bySeq.get(b.seq);
    if (
      prev &&
      prev.commentaryStatus === 'ready' &&
      prev.commentary &&
      (b.commentaryStatus !== 'ready' || !b.commentary)
    ) {
      bySeq.set(b.seq, {
        ...b,
        commentary: prev.commentary,
        commentaryStatus: prev.commentaryStatus,
      });
    } else {
      bySeq.set(b.seq, b);
    }
  }
  const sorted = Array.from(bySeq.values()).sort((a, b) => a.seq - b.seq);
  if (sorted.length > MAX_FEED_DELIVERIES) {
    return sorted.slice(sorted.length - MAX_FEED_DELIVERIES);
  }
  return sorted;
}

function buildOverlayFromBall(
  prevOverlay: LiveScoreOverlay | null,
  ball: PublicBall,
  cycleFeed: readonly PublicBall[],
): LiveScoreOverlay {
  const sameInnings =
    prevOverlay !== null &&
    prevOverlay.cycleId === ball.cycleId &&
    prevOverlay.innings === ball.innings;

  const nextOverDeliveries = cycleFeed.filter(
    (d) =>
      d.cycleId === ball.cycleId &&
      d.innings === ball.innings &&
      d.over === ball.over,
  );

  return {
    seq: ball.seq,
    cycleId: ball.cycleId,
    cycleNumber: ball.cycleNumber,
    innings: ball.innings,
    runs: ball.scoreAfter.runs,
    wickets: ball.scoreAfter.wickets,
    legalBalls: ball.scoreAfter.legalBalls,
    overs: ball.scoreAfter.overs || formatOversFromLegalBalls(ball.scoreAfter.legalBalls),
    freeHitPending: ball.extrasType === 'no_ball' || (sameInnings && prevOverlay.freeHitPending && !ball.isLegal),
    currentOverNumber: ball.over,
    currentOverDeliveries: nextOverDeliveries,
    lastBall: ball,
  };
}

function applySingleBall(
  state: LiveMatchState,
  ball: PublicBall,
  isReplay: boolean,
): LiveMatchState {
  // Ignore duplicates or already-applied sequences.
  if (ball.seq <= state.lastAppliedSeq) {
    return state;
  }

  // Detect sequence gap (including missing seq 1 when initialized at seq 0).
  if ((state.lastAppliedSeq > 0 || state.initialized) && ball.seq > state.lastAppliedSeq + 1) {
    return {
      ...state,
      gapDetected: true,
    };
  }

  // If this is a historical replay ball from an older cycle (e.g. replaying cycle 4
  // after HTTP already loaded cycle 5), advance the global cursor only and do NOT
  // roll the visible cycle, overlay, or feed backward.
  if (
    state.activeCycleNumber !== null &&
    ball.cycleNumber < state.activeCycleNumber
  ) {
    return {
      ...state,
      lastAppliedSeq: ball.seq,
      visibleSeq: Math.max(state.visibleSeq, ball.seq),
      gapDetected: false,
      errorMessage: null,
    };
  }

  const cycleChanged =
    state.activeCycleId !== null && state.activeCycleId !== ball.cycleId;

  const baseFeed = cycleChanged ? [] : state.feedDeliveries;
  const nextFeed = mergeDeliveriesOldestFirst(baseFeed, [ball]);

  // A newer snapshot may already show a different innings in this cycle.
  if (ball.seq <= state.visibleSeq) {
    return {
      ...state,
      feedDeliveries: nextFeed,
      lastAppliedSeq: ball.seq,
      gapDetected: false,
      errorMessage: null,
    };
  }

  const baseOverlay = cycleChanged ? null : state.liveOverlay;
  const nextOverlay = buildOverlayFromBall(baseOverlay, ball, nextFeed);

  return {
    ...state,
    initialized: true,
    activeCycleId: ball.cycleId,
    activeCycleNumber: ball.cycleNumber,
    liveOverlay: nextOverlay,
    feedDeliveries: nextFeed,
    lastAppliedSeq: ball.seq,
    visibleSeq: Math.max(state.visibleSeq, ball.seq),
    lastAnimatedSeq: isReplay ? state.lastAnimatedSeq : ball.seq,
    gapDetected: false,
    errorMessage: null,
  };
}

function applyScorecard(
  state: LiveMatchState,
  scorecard: ScorecardResponse,
  forceResetCursor: boolean,
): LiveMatchState {
  const incomingSeq = scorecard.match.latestSeq;
  const incomingCycleNum = scorecard.match.cycleNumber;

  // Reject stale HTTP responses that are older than what we already display.
  if (!forceResetCursor && state.initialized) {
    if (incomingSeq < state.visibleSeq) {
      return state;
    }
    if (
      state.activeCycleNumber !== null &&
      incomingCycleNum !== null &&
      incomingCycleNum < state.activeCycleNumber
    ) {
      return state;
    }
  }

  const cycleChanged =
    state.activeCycleId !== null &&
    scorecard.match.cycleId !== null &&
    state.activeCycleId !== scorecard.match.cycleId;

  const incomingCycleDeliveries = scorecard.recentDeliveries.filter(
    (d) => scorecard.match.cycleId === null || d.cycleId === scorecard.match.cycleId,
  );

  const nextFeed =
    forceResetCursor || cycleChanged
      ? mergeDeliveriesOldestFirst([], incomingCycleDeliveries)
      : mergeDeliveriesOldestFirst(state.feedDeliveries, incomingCycleDeliveries);

  // If the HTTP snapshot is newer than our liveOverlay (or cycle changed), clear stale overlay
  // so components read directly from the authoritative scorecard.
  const shouldClearOverlay =
    forceResetCursor ||
    cycleChanged ||
    state.liveOverlay === null ||
    incomingSeq >= state.liveOverlay.seq;

  // Keep contiguous delivery history cursor separate from visibleSeq.
  // Only initialize lastAppliedSeq from the initial snapshot (when uninitialized)
  // or on an explicit CURSOR_AHEAD_OF_MATCH reset; otherwise let contiguous
  // delivery replay advance lastAppliedSeq without skipping missed balls.
  const nextLastApplied = forceResetCursor
    ? incomingSeq
    : !state.initialized
      ? incomingSeq
      : state.lastAppliedSeq;

  return {
    ...state,
    initialized: true,
    scorecard,
    liveOverlay: shouldClearOverlay ? null : state.liveOverlay,
    feedDeliveries: nextFeed,
    activeCycleId: scorecard.match.cycleId,
    activeCycleNumber: scorecard.match.cycleNumber,
    lastAppliedSeq: nextLastApplied,
    latestScorecardSeq: incomingSeq,
    visibleSeq: forceResetCursor ? incomingSeq : Math.max(state.visibleSeq, incomingSeq),
    gapDetected: false,
    errorMessage: null,
  };
}

export function liveMatchReducer(
  state: LiveMatchState,
  action: LiveMatchAction,
): LiveMatchState {
  switch (action.type) {
    case 'SET_CONNECTION_STATUS':
      return {
        ...state,
        connectionStatus: action.status,
      };

    case 'SET_ERROR':
      return {
        ...state,
        connectionStatus: action.status ?? state.connectionStatus,
        errorMessage: action.message,
      };

    case 'APPLY_SCORECARD':
      return applyScorecard(state, action.scorecard, false);

    case 'RESET_FOR_CURSOR_AHEAD':
      return applyScorecard(state, action.scorecard, true);

    case 'APPLY_BALL':
      return applySingleBall(state, action.ball, action.isReplay ?? false);

    case 'APPLY_BALL_BATCH': {
      let current = state;
      const isReplay = action.isReplay ?? true;
      for (const ball of action.balls) {
        current = applySingleBall(current, ball, isReplay);
        if (current.gapDetected) {
          break;
        }
      }
      return current;
    }

    default:
      return state;
  }
}
