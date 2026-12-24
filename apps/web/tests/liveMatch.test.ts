import { describe, expect, it } from 'vitest';
import type { PublicBall, ScorecardResponse } from '../src/types/liveMatch';
import { computeReconnectDelayMs, buildMatchWebSocketUrl, parseWsMessage } from '../src/services/matchSocket';
import {
  buildCompletedOverSummaryMap,
  formatDismissalText,
  formatFactualCommentary,
  getDeliveryMarker,
} from '../src/utils/deliveryFormat';
import {
  initialLiveMatchState,
  liveMatchReducer,
  MAX_FEED_DELIVERIES,
} from '../src/utils/liveMatchReducer';
import {
  computeRunRate,
  formatChaseEquation,
  formatOversFromLegalBalls,
  formatRate,
} from '../src/utils/scoreFormat';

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
    batterId: 'IND-01',
    nonStrikerId: 'IND-02',
    bowlerId: 'AUS-08',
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
    scoreAfter: {
      runs: 1,
      wickets: 0,
      legalBalls: 1,
      overs: '0.1',
    },
    tracking: {
      shotAngle: 90,
      distance: 25,
      pitchX: 0,
      pitchY: 3.5,
      speedKmh: 138,
      length: 'good',
      shotType: 'straight_drive',
    },
    commentary: null,
    commentaryStatus: 'pending',
    createdAt: '2026-12-21T16:00:00.000Z',
    ...overrides,
  };
}

function makeScorecard(overrides: Partial<ScorecardResponse['match']> = {}, withInnings = true): ScorecardResponse {
  return {
    match: {
      id: 'demo',
      teamA: 'India',
      teamB: 'Australia',
      format: 'T20',
      venue: 'Wankhede Stadium, Mumbai',
      status: withInnings ? 'live' : 'scheduled',
      cycleId: withInnings ? 'cycle-1' : null,
      cycleNumber: withInnings ? 1 : null,
      latestSeq: withInnings ? 10 : 0,
      lastUpdatedAt: '2026-12-21T16:00:00.000Z',
      ...overrides,
    },
    currentInnings: withInnings
      ? {
          inningsNumber: 1,
          battingTeam: 'India',
          bowlingTeam: 'Australia',
          runs: 14,
          wickets: 1,
          legalBalls: 10,
          overs: '1.4',
          totalDeliveries: 10,
          currentRunRate: 8.4,
          target: null,
          runsRequired: null,
          ballsRemaining: 110,
          requiredRunRate: null,
          freeHitPending: false,
          currentPartnership: { batter1Id: 'IND-01', batter2Id: 'IND-03', runs: 10, balls: 6 },
          currentOverDeliveries: [],
          striker: { id: 'IND-01', name: 'Aarav Sharma' },
          nonStriker: { id: 'IND-03', name: 'Rohan Verma' },
          currentBowler: { id: 'AUS-08', name: 'Mitchell Vance' },
          extras: { wides: 0, noBalls: 0, byes: 0, legByes: 0, penalty: 0, total: 0 },
          battingScorecard: [],
          bowlingScorecard: [],
          fallOfWickets: [],
        }
      : null,
    completedInnings: [],
    recentDeliveries: withInnings ? [makeBall({ seq: 9, label: '1.3' }), makeBall({ seq: 10, label: '1.4' })] : [],
    result: null,
  };
}

describe('scoreFormat and deliveryFormat', () => {
  it('formats overs, run rates, chase grammar, and boundary extras without NaN/Infinity', () => {
    expect(formatOversFromLegalBalls(0)).toBe('0.0');
    expect(formatOversFromLegalBalls(40)).toBe('6.4');
    expect(computeRunRate(10, 0)).toBeNull();
    expect(formatRate(null)).toBe('—');
    expect(formatRate(Number.POSITIVE_INFINITY)).toBe('—');
    expect(formatChaseEquation({ battingTeam: 'India', runsRequired: 1, ballsRemaining: 1 })).toBe(
      'India need 1 run from 1 ball',
    );
    expect(formatChaseEquation({ battingTeam: 'Australia', runsRequired: 25, ballsRemaining: 22 })).toBe(
      'Australia need 25 runs from 22 balls',
    );

    const byeBoundary = makeBall({
      runsOffBat: 0,
      runsRun: 0,
      extras: 4,
      extrasType: 'bye',
      boundary: 4,
      totalRuns: 4,
    });
    expect(getDeliveryMarker(byeBoundary)).toMatchObject({ symbol: '4B', tone: 'bye' });
    expect(formatFactualCommentary(byeBoundary)).toEqual({
      text: 'Bye. 4 extras.',
      isAiGenerated: false,
    });
  });

  it('formats wickets, free-hit no-balls, and completed over summaries only when full over exists', () => {
    const nbFour = makeBall({
      seq: 1,
      extrasType: 'no_ball',
      extras: 1,
      runsOffBat: 4,
      boundary: 4,
      totalRuns: 5,
      isLegal: false,
      label: '0.1',
    });
    expect(getDeliveryMarker(nbFour)).toMatchObject({ symbol: 'Nb+4', tone: 'extra' });
    expect(formatFactualCommentary(nbFour).text).toContain('Free hit next.');

    const wicket = makeBall({
      seq: 2,
      isWicket: true,
      wicketType: 'caught',
      totalRuns: 0,
      runsOffBat: 0,
    });
    expect(getDeliveryMarker(wicket)).toMatchObject({ symbol: 'W', tone: 'wicket' });
    expect(formatFactualCommentary(wicket).text).toBe('Caught. The batter is dismissed.');

    // Complete over (6 legal balls starting at ball=1)
    const fullOver: PublicBall[] = [
      makeBall({ seq: 1, over: 0, ball: 1, isLegal: true, totalRuns: 1, scoreAfter: { runs: 1, wickets: 0, legalBalls: 1, overs: '0.1' } }),
      makeBall({ seq: 2, over: 0, ball: 2, isLegal: false, extrasType: 'wide', extras: 1, runsOffBat: 0, totalRuns: 1, scoreAfter: { runs: 2, wickets: 0, legalBalls: 1, overs: '0.1' } }),
      makeBall({ seq: 3, over: 0, ball: 2, isLegal: true, totalRuns: 4, boundary: 4, scoreAfter: { runs: 6, wickets: 0, legalBalls: 2, overs: '0.2' } }),
      makeBall({ seq: 4, over: 0, ball: 3, isLegal: true, totalRuns: 0, runsOffBat: 0, scoreAfter: { runs: 6, wickets: 0, legalBalls: 3, overs: '0.3' } }),
      makeBall({ seq: 5, over: 0, ball: 4, isLegal: true, totalRuns: 0, runsOffBat: 0, isWicket: true, wicketType: 'bowled', scoreAfter: { runs: 6, wickets: 1, legalBalls: 4, overs: '0.4' } }),
      makeBall({ seq: 6, over: 0, ball: 5, isLegal: true, totalRuns: 2, scoreAfter: { runs: 8, wickets: 1, legalBalls: 5, overs: '0.5' } }),
      makeBall({ seq: 7, over: 0, ball: 6, isLegal: true, totalRuns: 0, runsOffBat: 0, scoreAfter: { runs: 8, wickets: 1, legalBalls: 6, overs: '1.0' } }),
    ];
    const summaries = buildCompletedOverSummaryMap(fullOver, true);
    expect(summaries.get(7)).toMatchObject({
      displayOverNumber: 1,
      totalRuns: 8,
      wickets: 1,
      endScoreRuns: 8,
      endScoreWickets: 1,
    });
  });
});

describe('liveMatchReducer and socket helpers', () => {
  it('initializes scheduled and live scorecards, preserves recentDeliveries order, and ignores duplicate seq', () => {
    const scheduled = makeScorecard({}, false);
    const s0 = liveMatchReducer(initialLiveMatchState, { type: 'APPLY_SCORECARD', scorecard: scheduled });
    expect(s0.scorecard?.currentInnings).toBeNull();
    expect(s0.lastAppliedSeq).toBe(0);

    const live = makeScorecard({ latestSeq: 10 }, true);
    const s1 = liveMatchReducer(initialLiveMatchState, { type: 'APPLY_SCORECARD', scorecard: live });
    expect(s1.lastAppliedSeq).toBe(10);
    expect(s1.feedDeliveries.map((d) => d.seq)).toEqual([9, 10]);

    // Duplicate ball seq <= 10 is ignored
    const dup = liveMatchReducer(s1, { type: 'APPLY_BALL', ball: makeBall({ seq: 10 }) });
    expect(dup).toBe(s1);

    // Next ball seq=11 updates liveOverlay and lastAnimatedSeq
    const b11 = makeBall({
      seq: 11,
      over: 1,
      ball: 5,
      label: '1.5',
      scoreAfter: { runs: 18, wickets: 1, legalBalls: 11, overs: '1.5' },
    });
    const s2 = liveMatchReducer(s1, { type: 'APPLY_BALL', ball: b11, isReplay: false });
    expect(s2.lastAppliedSeq).toBe(11);
    expect(s2.liveOverlay?.runs).toBe(18);
    expect(s2.lastAnimatedSeq).toBe(11);
  });

  it('prevents older HTTP responses from overwriting newer live scores and detects sequence gaps', () => {
    const s1 = liveMatchReducer(initialLiveMatchState, {
      type: 'APPLY_SCORECARD',
      scorecard: makeScorecard({ latestSeq: 10 }, true),
    });
    const s2 = liveMatchReducer(s1, {
      type: 'APPLY_BALL',
      ball: makeBall({ seq: 11, scoreAfter: { runs: 20, wickets: 1, legalBalls: 11, overs: '1.5' } }),
    });

    // Stale HTTP response (latestSeq=10 < visibleSeq=11) must be ignored
    const stale = liveMatchReducer(s2, {
      type: 'APPLY_SCORECARD',
      scorecard: makeScorecard({ latestSeq: 10 }, true),
    });
    expect(stale.visibleSeq).toBe(11);
    expect(stale.liveOverlay?.runs).toBe(20);

    // Out-of-order seq=13 sets gapDetected without advancing lastAppliedSeq
    const gapped = liveMatchReducer(s2, {
      type: 'APPLY_BALL',
      ball: makeBall({ seq: 13 }),
    });
    expect(gapped.gapDetected).toBe(true);
    expect(gapped.lastAppliedSeq).toBe(11);
  });

  it('resets cycle-scoped feed on cycle transition while preserving global seq and bounds feed length', () => {
    let state = liveMatchReducer(initialLiveMatchState, {
      type: 'APPLY_SCORECARD',
      scorecard: makeScorecard({ latestSeq: 200, cycleId: 'cycle-1', cycleNumber: 1 }, true),
    });

    // Cycle 2 starts at global seq 201
    state = liveMatchReducer(state, {
      type: 'APPLY_BALL',
      ball: makeBall({
        seq: 201,
        cycleId: 'cycle-2',
        cycleNumber: 2,
        innings: 1,
        over: 0,
        ball: 1,
        label: '0.1',
        scoreAfter: { runs: 4, wickets: 0, legalBalls: 1, overs: '0.1' },
      }),
    });

    expect(state.activeCycleId).toBe('cycle-2');
    expect(state.lastAppliedSeq).toBe(201);
    expect(state.feedDeliveries.map((d) => d.seq)).toEqual([201]);

    // Replay batch does not trigger live animations and respects MAX_FEED_DELIVERIES
    const batch = Array.from({ length: MAX_FEED_DELIVERIES + 20 }, (_, i) =>
      makeBall({ seq: 202 + i, cycleId: 'cycle-2', cycleNumber: 2 }),
    );
    const afterBatch = liveMatchReducer(state, {
      type: 'APPLY_BALL_BATCH',
      balls: batch,
      isReplay: true,
    });
    expect(afterBatch.feedDeliveries.length).toBe(MAX_FEED_DELIVERIES);
    expect(afterBatch.lastAnimatedSeq).toBe(201);
  });

  it('preserves contiguous lastAppliedSeq when a newer scorecard snapshot arrives before WS replay (42 -> 65 -> replay 43..53)', () => {
    // Bootstrap at seq 42
    const initial = makeScorecard({ latestSeq: 42 }, true);
    let state = liveMatchReducer(initialLiveMatchState, {
      type: 'APPLY_SCORECARD',
      scorecard: { ...initial, recentDeliveries: [makeBall({ seq: 42 })] },
    });
    expect(state.lastAppliedSeq).toBe(42);
    expect(state.visibleSeq).toBe(42);

    // Reconnect HTTP scorecard arrives with latestSeq=65 and recentDeliveries 54..65
    const recent54to65 = Array.from({ length: 12 }, (_, i) => makeBall({ seq: 54 + i }));
    state = liveMatchReducer(state, {
      type: 'APPLY_SCORECARD',
      scorecard: {
        ...makeScorecard({ latestSeq: 65 }, true),
        recentDeliveries: recent54to65,
      },
    });
    expect(state.visibleSeq).toBe(65);
    expect(state.lastAppliedSeq).toBe(42); // Must NOT jump to 65!

    // WebSocket replay delivers 43..53 (and 54..65) with isReplay=true
    const replay43to65 = Array.from({ length: 23 }, (_, i) => makeBall({ seq: 43 + i }));
    state = liveMatchReducer(state, {
      type: 'APPLY_BALL_BATCH',
      balls: replay43to65,
      isReplay: true,
    });

    expect(state.lastAppliedSeq).toBe(65);
    expect(state.lastAnimatedSeq).toBeNull();
    expect(state.feedDeliveries.map((b) => b.seq)).toEqual(
      Array.from({ length: 24 }, (_, i) => 42 + i),
    );
  });

  it('keeps the second-innings scoreboard visible while replaying first-innings balls', () => {
    const initial = makeScorecard({ latestSeq: 42 });
    const snapshot = makeScorecard({ latestSeq: 65 });
    const currentInnings = { ...snapshot.currentInnings!, inningsNumber: 2 as const, runs: 20 };
    let state = liveMatchReducer(initialLiveMatchState, { type: 'APPLY_SCORECARD', scorecard: initial });
    state = liveMatchReducer(state, {
      type: 'APPLY_SCORECARD',
      scorecard: { ...snapshot, currentInnings },
    });

    for (let seq = 43; seq <= 65; seq++) {
      const innings = seq < 60 ? 1 : 2;
      state = liveMatchReducer(state, {
        type: 'APPLY_BALL',
        ball: makeBall({ seq, innings }),
        isReplay: true,
      });
      expect(state.lastAppliedSeq).toBe(seq);
      expect(state.visibleSeq).toBe(65);
      expect(state.liveOverlay).toBeNull();
      expect(state.scorecard?.currentInnings).toEqual(currentInnings);
    }
    expect(state.feedDeliveries.filter((ball) => ball.seq > 42).map((ball) => ball.seq)).toEqual(
      Array.from({ length: 23 }, (_, index) => index + 43),
    );
  });

  it('advances global cursor across cycle 4 replay without rolling back an already-loaded cycle 5 view', () => {
    let state = liveMatchReducer(initialLiveMatchState, {
      type: 'APPLY_SCORECARD',
      scorecard: {
        ...makeScorecard({ latestSeq: 894, cycleId: 'cycle-4', cycleNumber: 4 }, true),
        recentDeliveries: [makeBall({ seq: 894, cycleId: 'cycle-4', cycleNumber: 4 })],
      },
    });

    // Reconnect HTTP scorecard arrives on cycle 5 (seq 900)
    state = liveMatchReducer(state, {
      type: 'APPLY_SCORECARD',
      scorecard: {
        ...makeScorecard({ latestSeq: 900, cycleId: 'cycle-5', cycleNumber: 5 }, true),
        recentDeliveries: [makeBall({ seq: 900, cycleId: 'cycle-5', cycleNumber: 5 })],
      },
    });
    expect(state.activeCycleId).toBe('cycle-5');
    expect(state.lastAppliedSeq).toBe(894);

    // WebSocket replays cycle 4 deliveries 895..899, then cycle 5 delivery 900..901
    state = liveMatchReducer(state, {
      type: 'APPLY_BALL_BATCH',
      isReplay: true,
      balls: [
        makeBall({ seq: 895, cycleId: 'cycle-4', cycleNumber: 4 }),
        makeBall({ seq: 896, cycleId: 'cycle-4', cycleNumber: 4 }),
        makeBall({ seq: 897, cycleId: 'cycle-4', cycleNumber: 4 }),
        makeBall({ seq: 898, cycleId: 'cycle-4', cycleNumber: 4 }),
        makeBall({ seq: 899, cycleId: 'cycle-4', cycleNumber: 4 }),
        makeBall({ seq: 900, cycleId: 'cycle-5', cycleNumber: 5 }),
        makeBall({ seq: 901, cycleId: 'cycle-5', cycleNumber: 5 }),
      ],
    });

    expect(state.activeCycleId).toBe('cycle-5');
    expect(state.lastAppliedSeq).toBe(901);
    expect(state.feedDeliveries.every((b) => b.cycleId === 'cycle-5')).toBe(true);
    expect(state.feedDeliveries.map((b) => b.seq)).toEqual([900, 901]);
  });

  it('formats dismissal text accurately without inventing fielder names', () => {
    expect(formatDismissalText({ isOut: false, dismissalType: null, bowlerName: null })).toBe(
      'Not out',
    );
    expect(
      formatDismissalText({ isOut: true, dismissalType: 'bowled', bowlerName: 'Nikhil Verma' }),
    ).toBe('b Nikhil Verma');
    expect(
      formatDismissalText({ isOut: true, dismissalType: 'lbw', bowlerName: 'Vikramjit Bedi' }),
    ).toBe('lbw b Vikramjit Bedi');
    expect(
      formatDismissalText({ isOut: true, dismissalType: 'caught', bowlerName: 'Arjun Menon' }),
    ).toBe('Caught, b Arjun Menon');
  });

  it('preserves earlier deliveries of the current over after APPLY_SCORECARD clears liveOverlay', () => {
    const sc = makeScorecard({ latestSeq: 2 }, true);
    let state = liveMatchReducer(initialLiveMatchState, {
      type: 'APPLY_SCORECARD',
      scorecard: {
        ...sc,
        recentDeliveries: [
          makeBall({ seq: 1, over: 0, ball: 1, isLegal: false, extrasType: 'wide', extras: 4, runsOffBat: 0, totalRuns: 4 }),
          makeBall({ seq: 2, over: 0, ball: 1, isLegal: true, runsOffBat: 0, totalRuns: 0 }),
        ],
      },
    });
    expect(state.liveOverlay).toBeNull();

    // Next ball in the same over (seq 3, over 0, ball 2) arrives after scorecard cleared overlay
    state = liveMatchReducer(state, {
      type: 'APPLY_BALL',
      ball: makeBall({ seq: 3, over: 0, ball: 2, isLegal: true, runsOffBat: 6, boundary: 6, totalRuns: 6 }),
    });

    expect(state.liveOverlay?.currentOverDeliveries.map((d) => d.seq)).toEqual([1, 2, 3]);
  });

  it('detects sequence gap from zero, handles innings boundary, and tracks freeHitPending across wides', () => {
    // Scheduled match initialized at seq 0
    const scheduled = makeScorecard({ latestSeq: 0 }, false);
    const s0 = liveMatchReducer(initialLiveMatchState, {
      type: 'APPLY_SCORECARD',
      scorecard: scheduled,
    });
    expect(s0.initialized).toBe(true);
    expect(s0.lastAppliedSeq).toBe(0);

    // Receiving seq 2 before seq 1 must flag gapDetected
    const gappedFromZero = liveMatchReducer(s0, {
      type: 'APPLY_BALL',
      ball: makeBall({ seq: 2 }),
    });
    expect(gappedFromZero.gapDetected).toBe(true);
    expect(gappedFromZero.lastAppliedSeq).toBe(0);

    // No-ball sets freeHitPending, wide preserves it, legal ball clears it
    let s1 = liveMatchReducer(s0, {
      type: 'APPLY_BALL',
      ball: makeBall({ seq: 1, extrasType: 'no_ball', extras: 1, runsOffBat: 0, totalRuns: 1, isLegal: false }),
    });
    expect(s1.liveOverlay?.freeHitPending).toBe(true);

    s1 = liveMatchReducer(s1, {
      type: 'APPLY_BALL',
      ball: makeBall({ seq: 2, extrasType: 'wide', extras: 4, runsOffBat: 0, totalRuns: 4, isLegal: false }),
    });
    expect(s1.liveOverlay?.freeHitPending).toBe(true);

    s1 = liveMatchReducer(s1, {
      type: 'APPLY_BALL',
      ball: makeBall({ seq: 3, extrasType: null, extras: 0, runsOffBat: 1, totalRuns: 1, isLegal: true }),
    });
    expect(s1.liveOverlay?.freeHitPending).toBe(false);

    // Innings boundary: innings 2 ball resets currentOverDeliveries to innings 2 only
    const sInn2 = liveMatchReducer(s1, {
      type: 'APPLY_BALL',
      ball: makeBall({
        seq: 4,
        innings: 2,
        over: 0,
        ball: 1,
        label: '0.1',
        scoreAfter: { runs: 4, wickets: 0, legalBalls: 1, overs: '0.1' },
      }),
    });
    expect(sInn2.liveOverlay?.innings).toBe(2);
    expect(sInn2.liveOverlay?.currentOverDeliveries.map((d) => d.seq)).toEqual([4]);
  });

  it('builds WebSocket URLs and parses messages cleanly', () => {
    expect(buildMatchWebSocketUrl('demo', 42, 'https://krikbuzz.example.com/')).toBe(
      'wss://krikbuzz.example.com/ws?matchId=demo&since=42',
    );
    expect(buildMatchWebSocketUrl('demo', undefined, 'http://localhost:5173/')).toBe(
      'ws://localhost:5173/ws?matchId=demo',
    );
    expect(computeReconnectDelayMs(0, 0.5)).toBe(500);
    expect(computeReconnectDelayMs(10, 0.5)).toBe(10_000);
    expect(parseWsMessage('{"type":"error","code":"CURSOR_AHEAD_OF_MATCH","latestSeq":5}')).toMatchObject({
      type: 'error',
      code: 'CURSOR_AHEAD_OF_MATCH',
    });
  });
});

it('resets dependent sequence guards only on an authoritative cursor reset', () => {
  const previous = liveMatchReducer(initialLiveMatchState, {
    type: 'APPLY_SCORECARD', scorecard: makeScorecard({ latestSeq: 120 }),
  });
  const snapshot = { ...makeScorecard({ latestSeq: 0 }), recentDeliveries: [] };
  expect(liveMatchReducer(previous, { type: 'APPLY_SCORECARD', scorecard: snapshot })).toBe(previous);
  const reset = liveMatchReducer(previous, { type: 'RESET_FOR_CURSOR_AHEAD', scorecard: snapshot });
  expect(reset.cursorEpoch).toBe(previous.cursorEpoch + 1);
  expect(reset.lastAppliedSeq).toBe(0);
  expect(reset.feedDeliveries).toEqual([]);
  expect(reset.lastAnimatedSeq).toBeNull();
});
