import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '../src/services/api';
import { buildMatchWebSocketUrl, parseWsMessage } from '../src/services/matchSocket';
import type { PublicBall } from '../src/types/liveMatch';
import type { PredictionWindow, PublicPrediction } from '../src/types/predictions';
import {
  buildPredictionTargetKey,
  classifyRunsIntoBucket,
  deriveActiveOverProgress,
  deriveOverProgress,
  describeTargetTransition,
  detectNewSettledResult,
  formatPredictionBucket,
  getBucketMeta,
  mapPredictionSubmitError,
  PREDICTION_BUCKETS,
  shouldAcceptPredictionResponse,
} from '../src/utils/predictionHelpers';

function makeBall(overrides: Partial<PublicBall> = {}): PublicBall {
  return {
    id: `ball-${overrides.seq ?? 1}`,
    matchId: 'demo',
    cycleId: 'cycle-1',
    cycleNumber: 1,
    seq: 1,
    innings: 1,
    over: 0,
    ball: 1,
    label: '0.1',
    batterId: 'bat-1',
    nonStrikerId: 'bat-2',
    bowlerId: 'bowl-1',
    runsOffBat: 1,
    penaltyRuns: 0,
    runsRun: 1,
    boundary: null,
    extras: 0,
    extrasType: null,
    totalRuns: 1,
    isLegal: true,
    isWicket: false,
    wicketType: null,
    isFreeHit: false,
    scoreAfter: { runs: 1, wickets: 0, legalBalls: 1, overs: '0.1' },
    tracking: null,
    commentary: null,
    commentaryStatus: 'pending',
    createdAt: '2026-12-22T00:00:00.000Z',
    ...overrides,
  };
}

function makePrediction(overrides: Partial<PublicPrediction> = {}): PublicPrediction {
  return {
    id: 'pred-1',
    matchId: 'demo',
    cycleNumber: 1,
    innings: 1,
    over: 1,
    displayOver: 2,
    bucket: '6-10',
    status: 'settled',
    pointsAwarded: 10,
    actualRuns: 8,
    actualBucket: '6-10',
    submittedAt: '2026-12-22T00:00:00.000Z',
    settledAt: '2026-12-22T00:01:00.000Z',
    ...overrides,
  };
}

describe('A. Bucket selection and formatting', () => {
  it('maps exact API bucket values to en-dash display labels', () => {
    expect(PREDICTION_BUCKETS).toEqual(['0-5', '6-10', '11+']);
    expect(formatPredictionBucket('0-5')).toBe('0–5');
    expect(formatPredictionBucket('6-10')).toBe('6–10');
    expect(formatPredictionBucket('11+')).toBe('11+');

    expect(getBucketMeta('0-5')).toMatchObject({ apiValue: '0-5', displayLabel: '0–5', descriptor: 'Quiet' });
    expect(getBucketMeta('6-10')).toMatchObject({ apiValue: '6-10', displayLabel: '6–10', descriptor: 'Steady' });
    expect(getBucketMeta('11+')).toMatchObject({ apiValue: '11+', displayLabel: '11+', descriptor: 'Explosive' });
  });

  it('classifies live over run totals into the three buckets', () => {
    expect(classifyRunsIntoBucket(0)).toBe('0-5');
    expect(classifyRunsIntoBucket(5)).toBe('0-5');
    expect(classifyRunsIntoBucket(6)).toBe('6-10');
    expect(classifyRunsIntoBucket(10)).toBe('6-10');
    expect(classifyRunsIntoBucket(11)).toBe('11+');
    expect(classifyRunsIntoBucket(24)).toBe('11+');
  });
});

describe('B. Target identity and transitions', () => {
  const over8Win: PredictionWindow = {
    status: 'open',
    cycleNumber: 2,
    innings: 1,
    over: 7,
    displayOver: 8,
    battingTeam: 'India',
  };

  it('builds stable target keys and detects over, innings, and cycle transitions', () => {
    expect(buildPredictionTargetKey('demo', over8Win)).toBe('demo:2:1:7');
    expect(
      buildPredictionTargetKey('demo', {
        status: 'unavailable',
        cycleNumber: 2,
        reason: 'FINAL_OVER_IN_PROGRESS',
      }),
    ).toBeNull();

    // Same target returns null transition
    expect(describeTargetTransition(over8Win, { ...over8Win })).toBeNull();

    // New over
    expect(
      describeTargetTransition(over8Win, { ...over8Win, over: 8, displayOver: 9 }),
    ).toBe('Over 8 has started. Choose a prediction for Over 9.');

    // New cycle
    expect(
      describeTargetTransition(over8Win, {
        status: 'open',
        cycleNumber: 3,
        innings: 1,
        over: 0,
        displayOver: 1,
        battingTeam: 'India',
      }),
    ).toBe('A new match has started. Choose a prediction for Over 1.');

    // New innings
    expect(
      describeTargetTransition(over8Win, {
        status: 'open',
        cycleNumber: 2,
        innings: 2,
        over: 0,
        displayOver: 1,
        battingTeam: 'Australia',
      }),
    ).toBe('The prediction window moved to Over 1.');
  });
});

describe('C. Realtime WebSocket URL and message parsing', () => {
  it('preserves existing URL behavior and adds opt-in updates=predictions', () => {
    expect(buildMatchWebSocketUrl('demo', 42, 'http://localhost:5173/')).toBe(
      'ws://localhost:5173/ws?matchId=demo&since=42',
    );
    expect(
      buildMatchWebSocketUrl('demo', 42, 'https://krikbuzz.example.com/', {
        subscribePredictions: true,
      }),
    ).toBe('wss://krikbuzz.example.com/ws?matchId=demo&since=42&updates=predictions');
  });

  it('parses ball, error, and valid predictions_updated frames and ignores invalid notifications', () => {
    const ball = makeBall({ seq: 5 });
    expect(parseWsMessage(JSON.stringify({ type: 'ball', ...ball }))?.type).toBe('ball');
    expect(
      parseWsMessage(JSON.stringify({ type: 'error', code: 'CURSOR_AHEAD_OF_MATCH', message: 'ahead' }))
        ?.type,
    ).toBe('error');

    const overStarted = parseWsMessage(
      JSON.stringify({
        type: 'predictions_updated',
        matchId: 'demo',
        asOfSeq: 144,
        cycleNumber: 3,
        innings: 1,
        over: 7,
        reason: 'over_started',
        leaderboardChanged: true,
      }),
    );
    expect(overStarted).toMatchObject({
      type: 'predictions_updated',
      reason: 'over_started',
      leaderboardChanged: true,
      asOfSeq: 144,
    });

    // Invalid reason or over out of range is ignored safely
    expect(
      parseWsMessage(
        JSON.stringify({
          type: 'predictions_updated',
          matchId: 'demo',
          asOfSeq: 144,
          cycleNumber: 3,
          innings: 1,
          over: 7,
          reason: 'unknown_reason',
          leaderboardChanged: false,
        }),
      ),
    ).toBeNull();

    expect(
      parseWsMessage(
        JSON.stringify({
          type: 'predictions_updated',
          matchId: 'demo',
          asOfSeq: -1,
          cycleNumber: 3,
          innings: 1,
          over: 0,
          reason: 'over_completed',
          leaderboardChanged: true,
        }),
      ),
    ).toBeNull();
  });
});

describe('D. Delivery-based over progress and boundaries', () => {
  const openOver2: PredictionWindow = {
    status: 'open',
    cycleNumber: 1,
    innings: 1,
    over: 1,
    displayOver: 2,
    battingTeam: 'India',
  };

  it('counts legal balls accurately across wides, no-balls, and completed-over boundaries', () => {
    // 0 legal balls, 1 wide
    const wideFirst = [
      makeBall({ seq: 1, over: 0, ball: 0, isLegal: false, extras: 1, extrasType: 'wide', totalRuns: 1 }),
    ];
    const p0 = deriveOverProgress({
      window: openOver2,
      feedDeliveries: wideFirst,
      scorecard: null,
      liveOverlay: null,
    });
    expect(p0.legalBalls).toBe(0);
    expect(p0.illegalDeliveries).toBe(1);
    expect(p0.isBoundaryComplete).toBe(false);

    // 3 legal balls + 1 no-ball
    const midOver = [
      makeBall({ seq: 1, over: 0, ball: 1, isLegal: true }),
      makeBall({ seq: 2, over: 0, ball: 1, isLegal: false, extrasType: 'no_ball', extras: 1 }),
      makeBall({ seq: 3, over: 0, ball: 2, isLegal: true }),
      makeBall({ seq: 4, over: 0, ball: 3, isLegal: true }),
    ];
    const p3 = deriveOverProgress({
      window: openOver2,
      feedDeliveries: midOver,
      scorecard: null,
      liveOverlay: null,
    });
    expect(p3.legalBalls).toBe(3);
    expect(p3.illegalDeliveries).toBe(1);

    // 6 legal balls (exact boundary before Over 2 starts)
    const fullOver = Array.from({ length: 6 }, (_, i) =>
      makeBall({ seq: i + 1, over: 0, ball: i + 1, isLegal: true }),
    );
    const p6 = deriveOverProgress({
      window: openOver2,
      feedDeliveries: fullOver,
      scorecard: null,
      liveOverlay: null,
    });
    expect(p6.legalBalls).toBe(6);
    expect(p6.isBoundaryComplete).toBe(true);
    expect(p6.statusText).toContain('Next over starts shortly');
  });
});

describe('E. Active prediction live run tracking', () => {
  it('sums total runs including extras strictly for the matching cycle, innings, and over', () => {
    const active = makePrediction({
      cycleNumber: 2,
      innings: 1,
      over: 3,
      displayOver: 4,
      bucket: '6-10',
      status: 'pending',
      pointsAwarded: null,
      actualRuns: null,
      actualBucket: null,
      settledAt: null,
    });

    const deliveries = [
      // Wrong cycle
      makeBall({ seq: 1, cycleNumber: 1, innings: 1, over: 3, totalRuns: 6, isLegal: true }),
      // Wrong over
      makeBall({ seq: 2, cycleNumber: 2, innings: 1, over: 2, totalRuns: 4, isLegal: true }),
      // Matching over: wide (2) + 4 + 1 = 7 runs from 2 legal balls
      makeBall({ seq: 3, cycleNumber: 2, innings: 1, over: 3, ball: 0, totalRuns: 2, isLegal: false, extrasType: 'wide' }),
      makeBall({ seq: 4, cycleNumber: 2, innings: 1, over: 3, ball: 1, totalRuns: 4, isLegal: true }),
      makeBall({ seq: 5, cycleNumber: 2, innings: 1, over: 3, ball: 2, totalRuns: 1, isLegal: true }),
    ];

    const progress = deriveActiveOverProgress({
      activePrediction: active,
      feedDeliveries: deliveries,
      scorecard: null,
      liveOverlay: null,
    });

    expect(progress).toEqual({
      runs: 7,
      legalBalls: 2,
      totalDeliveries: 3,
      currentBucket: '6-10',
      isSyncing: false,
    });
  });
});

describe('F. Errors, stale responses, and result deduplication', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('maps backend prediction error codes without parsing English strings', () => {
    const err = (code: string, kind: ApiError['kind'] = 'conflict', status = 409) =>
      new ApiError({ kind, status, code, message: 'backend internal msg' });

    expect(mapPredictionSubmitError(err('PREDICTION_ALREADY_EXISTS'))).toMatchObject({
      message: "You've already predicted this over.",
      shouldRefresh: true,
      clearSelection: false,
    });
    expect(mapPredictionSubmitError(err('PREDICTION_LOCKED'))).toMatchObject({
      message: 'This over has started. Pick the next one.',
      shouldRefresh: true,
      clearSelection: true,
    });
    expect(mapPredictionSubmitError(err('STALE_MATCH_CYCLE'))).toMatchObject({
      clearSelection: true,
      shouldRefresh: true,
    });
    expect(
      mapPredictionSubmitError(new ApiError({ kind: 'timeout', status: null, code: 'TIMEOUT', message: 't' })),
    ).toMatchObject({
      isAmbiguousNetworkError: true,
      shouldRefresh: true,
    });
  });

  it('rejects older sequence and cross-epoch responses', () => {
    expect(
      shouldAcceptPredictionResponse({
        incomingSeq: 99,
        incomingEpoch: 2,
        currentSeq: 100,
        currentEpoch: 2,
      }),
    ).toBe(false);
    expect(
      shouldAcceptPredictionResponse({
        incomingSeq: 105,
        incomingEpoch: 1,
        currentSeq: 100,
        currentEpoch: 2,
      }),
    ).toBe(false);
    expect(
      shouldAcceptPredictionResponse({
        incomingSeq: 105,
        incomingEpoch: 2,
        currentSeq: 100,
        currentEpoch: 2,
      }),
    ).toBe(true);
  });

  it('deduplicates result animations on baseline load and multi-result reconnects', () => {
    const r1 = makePrediction({ id: 'p-1', displayOver: 1 });
    const r2 = makePrediction({ id: 'p-2', displayOver: 2 });
    const r3 = makePrediction({ id: 'p-3', displayOver: 3 });

    // Initial baseline does NOT trigger animation
    const base = detectNewSettledResult({
      userId: 'user-1',
      matchId: 'demo',
      recentResults: [r1],
      baselineInitialized: false,
      seenIds: new Set(),
    });
    expect(base.latestNewResult).toBeNull();
    expect(base.updatedSeenIds.has('p-1')).toBe(true);

    // Multi-result reconnect surfaces only the newest result (r3) and marks r2+r3 seen
    const reconnect = detectNewSettledResult({
      userId: 'user-1',
      matchId: 'demo',
      recentResults: [r3, r2, r1],
      baselineInitialized: true,
      seenIds: base.updatedSeenIds,
    });
    expect(reconnect.latestNewResult?.id).toBe('p-3');
    expect(reconnect.updatedSeenIds.has('p-2')).toBe(true);
    expect(reconnect.updatedSeenIds.has('p-3')).toBe(true);

    // Repeating same results triggers nothing
    const repeat = detectNewSettledResult({
      userId: 'user-1',
      matchId: 'demo',
      recentResults: [r3, r2, r1],
      baselineInitialized: true,
      seenIds: reconnect.updatedSeenIds,
    });
    expect(repeat.latestNewResult).toBeNull();
  });
});
