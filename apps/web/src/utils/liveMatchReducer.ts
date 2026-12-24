import type {
  ConnectionStatus,
  PublicBall,
  ScorecardResponse,
  WsBallFrame,
  WsCommentaryUpdatedFrame,
} from '../types/liveMatch';
import { formatOversFromLegalBalls } from './scoreFormat';

export const MAX_FEED_DELIVERIES = 150;
export const MAX_PENDING_COMMENTARY_UPDATES = 64;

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

/** Where the currently displayed scorecard data came from. */
export type ScorecardProvenance = 'live' | 'saved' | null;

export interface LiveMatchState {
  /** Changes only when the server explicitly replaces the sequence baseline. */
  readonly cursorEpoch: number;
  readonly initialized: boolean;
  readonly connectionStatus: ConnectionStatus;
  readonly scorecard: ScorecardResponse | null;
  /** 'saved' only while displaying the last offline snapshot; cleared by any live source. */
  readonly scorecardProvenance: ScorecardProvenance;
  /** Absolute time the displayed saved snapshot was verified and stored. */
  readonly savedSnapshotAt: string | null;
  readonly liveOverlay: LiveScoreOverlay | null;
  /** Oldest-first bounded feed for the active cycle. */
  readonly feedDeliveries: readonly PublicBall[];
  readonly activeCycleId: string | null;
  readonly activeCycleNumber: number | null;
  readonly lastAppliedSeq: number;
  readonly latestScorecardSeq: number;
  readonly visibleSeq: number;
  readonly lastAnimatedSeq: number | null;
  readonly lastCommentarySeq: number;
  readonly pendingCommentaryUpdates: Readonly<Record<string, WsCommentaryUpdatedFrame>>;
  readonly hasVerifiedAiCommentary: boolean;
  readonly commentaryDegraded: boolean;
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
  | { readonly type: 'SET_COMMENTARY_CURSOR'; readonly commentarySeq: number }
  | { readonly type: 'SET_COMMENTARY_DEGRADED'; readonly degraded: boolean }
  | {
      readonly type: 'APPLY_SAVED_SNAPSHOT';
      readonly scorecard: ScorecardResponse;
      readonly savedAt: string;
    }
  | { readonly type: 'APPLY_COMMENTARY_UPDATE'; readonly update: WsCommentaryUpdatedFrame }
  | {
      readonly type: 'APPLY_COMMENTARY_BATCH';
      readonly updates: readonly WsCommentaryUpdatedFrame[];
      readonly latestCommentarySeq?: number;
    }
  | { readonly type: 'RESET_FOR_CURSOR_AHEAD'; readonly scorecard: ScorecardResponse };

export const initialLiveMatchState: LiveMatchState = {
  cursorEpoch: 0,
  initialized: false,
  connectionStatus: 'loading',
  scorecard: null,
  scorecardProvenance: null,
  savedSnapshotAt: null,
  liveOverlay: null,
  feedDeliveries: [],
  activeCycleId: null,
  activeCycleNumber: null,
  lastAppliedSeq: 0,
  latestScorecardSeq: 0,
  visibleSeq: 0,
  lastAnimatedSeq: null,
  lastCommentarySeq: 0,
  pendingCommentaryUpdates: {},
  hasVerifiedAiCommentary: false,
  commentaryDegraded: false,
  gapDetected: false,
  errorMessage: null,
};

function commentaryBufferKey(cycleNumber: number, ballSeq: number): string {
  return `${cycleNumber}:${ballSeq}`;
}

function hasAnyVerifiedAi(deliveries: readonly PublicBall[]): boolean {
  return deliveries.some(
    (b) => b.commentaryStatus === 'ready' && b.commentarySource !== 'fallback' && Boolean(b.commentary && b.commentary.trim().length > 0),
  );
}

// Commentary and balls replay independently. A new cycle's first line can
// arrive before its first delivery, so only discard older cycles.
function pendingFromCycle(state: LiveMatchState, cycle: number | null) {
  return Object.fromEntries(Object.entries(state.pendingCommentaryUpdates)
    .filter(([, update]) => cycle !== null && update.cycleNumber >= cycle));
}

function applyBufferedUpdatesToFeed(
  feed: PublicBall[],
  pending: Readonly<Record<string, WsCommentaryUpdatedFrame>>,
): {
  readonly feed: PublicBall[];
  readonly pending: Readonly<Record<string, WsCommentaryUpdatedFrame>>;
} {
  const keys = Object.keys(pending);
  if (keys.length === 0 || feed.length === 0) {
    return { feed, pending };
  }

  let nextPending: Record<string, WsCommentaryUpdatedFrame> | null = null;
  const nextFeed = feed.map((ball) => {
    const key = commentaryBufferKey(ball.cycleNumber, ball.seq);
    const upd = pending[key];
    if (!upd || upd.matchId !== ball.matchId) {
      return ball;
    }
    if (!nextPending) {
      nextPending = { ...pending };
    }
    delete nextPending[key];
    if (ball.commentaryStatus === 'ready' && upd.commentaryStatus !== 'ready') {
      return ball;
    }
    return {
      ...ball,
      commentary: upd.commentary,
      commentaryStatus: upd.commentaryStatus,
      commentarySource: upd.source,
    };
  });

  return {
    feed: nextFeed,
    pending: nextPending ?? pending,
  };
}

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
    const prevIsTerminal =
      prev &&
      (prev.commentaryStatus === 'ready' || prev.commentaryStatus === 'failed') &&
      Boolean(prev.commentary && prev.commentary.trim().length > 0);
    const incomingIsReady =
      b.commentaryStatus === 'ready' && Boolean(b.commentary && b.commentary.trim().length > 0);
    const incomingIsTerminal =
      (b.commentaryStatus === 'ready' || b.commentaryStatus === 'failed') &&
      Boolean(b.commentary && b.commentary.trim().length > 0);

    if (prevIsTerminal && (!incomingIsTerminal || (prev.commentaryStatus === 'ready' && !incomingIsReady))) {
      bySeq.set(b.seq, {
        ...b,
        commentary: prev.commentary,
        commentaryStatus: prev.commentaryStatus,
        commentarySource: prev.commentarySource,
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
  const mergedFeed = mergeDeliveriesOldestFirst(baseFeed, [ball]);
  const basePending = cycleChanged ? pendingFromCycle(state, ball.cycleNumber) : state.pendingCommentaryUpdates;
  const { feed: nextFeed, pending: nextPending } = applyBufferedUpdatesToFeed(mergedFeed, basePending);
  const resolvedBall = nextFeed.find((b) => b.seq === ball.seq) ?? ball;

  // A newer snapshot may already show a different innings in this cycle.
  if (ball.seq <= state.visibleSeq) {
    return {
      ...state,
      feedDeliveries: nextFeed,
      pendingCommentaryUpdates: nextPending,
      hasVerifiedAiCommentary:
        cycleChanged ? hasAnyVerifiedAi(nextFeed) : state.hasVerifiedAiCommentary || hasAnyVerifiedAi([resolvedBall]),
      lastAppliedSeq: ball.seq,
      gapDetected: false,
      errorMessage: null,
    };
  }

  const baseOverlay = cycleChanged ? null : state.liveOverlay;
  const nextOverlay = buildOverlayFromBall(baseOverlay, resolvedBall, nextFeed);

  return {
    ...state,
    initialized: true,
    activeCycleId: ball.cycleId,
    activeCycleNumber: ball.cycleNumber,
    liveOverlay: nextOverlay,
    feedDeliveries: nextFeed,
    pendingCommentaryUpdates: nextPending,
    hasVerifiedAiCommentary:
      cycleChanged ? hasAnyVerifiedAi(nextFeed) : state.hasVerifiedAiCommentary || hasAnyVerifiedAi([resolvedBall]),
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

  const mergedFeed =
    forceResetCursor || cycleChanged
      ? mergeDeliveriesOldestFirst([], incomingCycleDeliveries)
      : mergeDeliveriesOldestFirst(state.feedDeliveries, incomingCycleDeliveries);
  const basePending = forceResetCursor ? {} :
    cycleChanged ? pendingFromCycle(state, incomingCycleNum) : state.pendingCommentaryUpdates;
  const { feed: nextFeed, pending: nextPending } = applyBufferedUpdatesToFeed(mergedFeed, basePending);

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
    // Any live (networked) scorecard supersedes a saved snapshot.
    scorecardProvenance: 'live',
    savedSnapshotAt: null,
    liveOverlay: shouldClearOverlay ? null : state.liveOverlay,
    feedDeliveries: nextFeed,
    pendingCommentaryUpdates: nextPending,
    hasVerifiedAiCommentary:
      forceResetCursor || cycleChanged
        ? hasAnyVerifiedAi(nextFeed)
        : state.hasVerifiedAiCommentary || hasAnyVerifiedAi(nextFeed),
    activeCycleId: scorecard.match.cycleId,
    activeCycleNumber: scorecard.match.cycleNumber,
    lastAppliedSeq: nextLastApplied,
    latestScorecardSeq: incomingSeq,
    visibleSeq: forceResetCursor ? incomingSeq : Math.max(state.visibleSeq, incomingSeq),
    gapDetected: false,
    errorMessage: null,
  };
}

function applyCommentaryUpdate(
  state: LiveMatchState,
  update: WsCommentaryUpdatedFrame,
): LiveMatchState {
  if (update.commentarySeq <= state.lastCommentarySeq) {
    return state;
  }

  const nextLastCommentarySeq = Math.max(state.lastCommentarySeq, update.commentarySeq);

  // Ignore old-cycle updates cleanly while still advancing the match-scoped cursor.
  if (state.activeCycleNumber !== null && update.cycleNumber < state.activeCycleNumber) {
    return {
      ...state,
      lastCommentarySeq: nextLastCommentarySeq,
    };
  }

  const idx = state.feedDeliveries.findIndex(
    (b) =>
      b.matchId === update.matchId &&
      b.cycleNumber === update.cycleNumber &&
      b.seq === update.ballSeq,
  );

  const isAi = update.commentaryStatus === 'ready' && update.source === 'ai';

  if (idx >= 0) {
    const existing = state.feedDeliveries[idx]!;
    if (
      existing.commentaryStatus === update.commentaryStatus &&
      existing.commentary === update.commentary &&
      existing.commentarySource === update.source
    ) {
      return {
        ...state,
        lastCommentarySeq: nextLastCommentarySeq,
        hasVerifiedAiCommentary: state.hasVerifiedAiCommentary || isAi,
      };
    }

    const updatedBall: PublicBall = {
      ...existing,
      commentary: update.commentary,
      commentaryStatus: update.commentaryStatus,
      commentarySource: update.source,
    };

    const nextFeed = state.feedDeliveries.slice();
    nextFeed[idx] = updatedBall;

    const nextOverlay =
      state.liveOverlay &&
      state.liveOverlay.cycleNumber === update.cycleNumber &&
      state.liveOverlay.lastBall.seq === update.ballSeq
        ? { ...state.liveOverlay, lastBall: updatedBall }
        : state.liveOverlay;

    return {
      ...state,
      feedDeliveries: nextFeed,
      liveOverlay: nextOverlay,
      lastCommentarySeq: nextLastCommentarySeq,
      hasVerifiedAiCommentary: state.hasVerifiedAiCommentary || isAi,
      commentaryDegraded: false,
    };
  }

  // If the ball has already fallen outside the bounded visible window, advance cursor only.
  const oldestVisible = state.feedDeliveries[0];
  if (
    oldestVisible &&
    update.cycleNumber === oldestVisible.cycleNumber &&
    update.ballSeq < oldestVisible.seq
  ) {
    return {
      ...state,
      lastCommentarySeq: nextLastCommentarySeq,
    };
  }

  // Delivery not yet hydrated: buffer within bounded limit.
  const key = commentaryBufferKey(update.cycleNumber, update.ballSeq);
  const nextPending: Record<string, WsCommentaryUpdatedFrame> = {
    ...state.pendingCommentaryUpdates,
    [key]: update,
  };
  const pendingKeys = Object.keys(nextPending);
  if (pendingKeys.length > MAX_PENDING_COMMENTARY_UPDATES) {
    pendingKeys
      .sort((a, b) => nextPending[a]!.commentarySeq - nextPending[b]!.commentarySeq)
      .slice(0, pendingKeys.length - MAX_PENDING_COMMENTARY_UPDATES)
      .forEach((k) => {
        delete nextPending[k];
      });
  }

  return {
    ...state,
    lastCommentarySeq: nextLastCommentarySeq,
    pendingCommentaryUpdates: nextPending,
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

    case 'APPLY_SAVED_SNAPSHOT':
      // Cold offline launch: display the last verified public snapshot as
      // read-only data. Provenance is 'saved' (clears any live state) and the
      // absolute save time is surfaced for the "Saved score" label.
      return {
        ...state,
        initialized: true,
        scorecard: action.scorecard,
        scorecardProvenance: 'saved',
        savedSnapshotAt: action.savedAt,
        liveOverlay: null,
        lastAppliedSeq: action.scorecard.match.latestSeq,
        latestScorecardSeq: action.scorecard.match.latestSeq,
        visibleSeq: action.scorecard.match.latestSeq,
        activeCycleId: action.scorecard.match.cycleId,
        activeCycleNumber: action.scorecard.match.cycleNumber,
        errorMessage: null,
      };

    case 'RESET_FOR_CURSOR_AHEAD':
      return applyScorecard(
        {
          ...initialLiveMatchState,
          connectionStatus: state.connectionStatus,
          cursorEpoch: state.cursorEpoch + 1,
          lastCommentarySeq: action.scorecard.latestCommentarySeq ?? 0,
        },
        action.scorecard,
        true,
      );

    case 'SET_COMMENTARY_CURSOR':
      return {
        ...state,
        lastCommentarySeq: Math.max(0, action.commentarySeq),
        pendingCommentaryUpdates: {},
        commentaryDegraded: false,
      };

    case 'SET_COMMENTARY_DEGRADED':
      return {
        ...state,
        commentaryDegraded: action.degraded,
      };

    case 'APPLY_COMMENTARY_UPDATE':
      return applyCommentaryUpdate(state, action.update);

    case 'APPLY_COMMENTARY_BATCH': {
      let current = state;
      for (const update of action.updates) {
        current = applyCommentaryUpdate(current, update);
      }
      if (action.latestCommentarySeq !== undefined) {
        current = {
          ...current,
          lastCommentarySeq: Math.max(current.lastCommentarySeq, action.latestCommentarySeq),
        };
      }
      return current;
    }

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
