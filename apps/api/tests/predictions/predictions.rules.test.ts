import { describe, expect, it } from 'vitest';
import {
  applyDelivery,
  createInitialMatchState,
  createNextCycleState,
  DEMO_MATCH_CONFIG,
  type DeliveryOutcome,
} from '../../src/modules/cricket/index.js';
import {
  assertPredictionTargetEligible,
  calculatePredictionPoints,
  classifyRunsBucket,
  evaluatePredictionContext,
  type PredictionBucket,
} from '../../src/modules/predictions/index.js';
import { wrapSnapshot } from '../../src/modules/simulator/simulator.mapper.js';

const DOT: DeliveryOutcome = {
  kind: 'legal_runs',
  runsOffBat: 0,
  penaltyRuns: 0,
  runsRun: 0,
  boundary: null,
  wicket: null,
};

const WIDE: DeliveryOutcome = {
  kind: 'wide',
  runsOffBat: 0,
  penaltyRuns: 1,
  runsRun: 0,
  boundary: null,
  wicket: null,
};

const NO_BALL: DeliveryOutcome = {
  kind: 'no_ball',
  runsOffBat: 0,
  penaltyRuns: 1,
  runsRun: 0,
  boundary: null,
  wicket: null,
};

const WICKET: DeliveryOutcome = {
  kind: 'wicket',
  runsOffBat: 0,
  penaltyRuns: 0,
  runsRun: 0,
  boundary: null,
  wicket: { type: 'bowled' },
};

describe('predictions.rules', () => {
  it.each([
    [0, '0-5'],
    [5, '0-5'],
    [6, '6-10'],
    [10, '6-10'],
    [11, '11+'],
    [36, '11+'],
  ] as const)('classifies %i runs into bucket %s', (runs, expected) => {
    expect(classifyRunsBucket(runs)).toBe(expected);
  });

  it.each([-1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY])(
    'rejects invalid run total %s',
    (invalid) => {
      expect(() => classifyRunsBucket(invalid)).toThrow();
    },
  );

  it.each([
    ['0-5', '0-5', 10],
    ['0-5', '6-10', 3],
    ['0-5', '11+', 0],
    ['6-10', '0-5', 3],
    ['6-10', '6-10', 10],
    ['6-10', '11+', 3],
    ['11+', '0-5', 0],
    ['11+', '6-10', 3],
    ['11+', '11+', 10],
  ] as ReadonlyArray<[PredictionBucket, PredictionBucket, number]>)(
    'predicted=%s vs actual=%s awards %i points',
    (predicted, actual, expectedPoints) => {
      expect(calculatePredictionPoints(predicted, actual)).toBe(expectedPoints);
    },
  );

  it('opens Over 1 (over=0) when scheduled with no deliveries', () => {
    const ctx = evaluatePredictionContext({
      matchId: 'demo',
      teamA: 'India',
      matchStatus: 'scheduled',
      lastSeq: 0,
      maxCycleNumber: 0,
      runtimeStateJson: null,
    });
    expect(ctx.window).toEqual({
      status: 'open',
      cycleNumber: 1,
      innings: 1,
      over: 0,
      displayOver: 1,
      battingTeam: 'India',
    });
  });

  it('locks Over 1 immediately on a first-ball wide, no-ball, or multiple consecutive illegal deliveries', () => {
    let state = createInitialMatchState(DEMO_MATCH_CONFIG, 1);

    // First ball is a wide -> legalBalls is still 0, but Over 0 has started!
    state = applyDelivery(state, WIDE, null, DEMO_MATCH_CONFIG).state;
    const afterWide = evaluatePredictionContext({
      matchId: 'demo',
      teamA: 'India',
      matchStatus: 'live',
      lastSeq: 1,
      maxCycleNumber: 1,
      runtimeStateJson: wrapSnapshot(state),
    });
    expect(afterWide.hasCurrentOverStarted).toBe(true);
    expect(afterWide.window).toMatchObject({ status: 'open', innings: 1, over: 1, displayOver: 2 });

    // Consecutive no-ball keeps Over 0 in progress and Over 1 open
    state = applyDelivery(state, NO_BALL, null, DEMO_MATCH_CONFIG).state;
    const afterNoBall = evaluatePredictionContext({
      matchId: 'demo',
      teamA: 'India',
      matchStatus: 'live',
      lastSeq: 2,
      maxCycleNumber: 1,
      runtimeStateJson: wrapSnapshot(state),
    });
    expect(afterNoBall.window).toMatchObject({ status: 'open', innings: 1, over: 1, displayOver: 2 });

    // Over 0 is rejected as locked
    expect(() =>
      assertPredictionTargetEligible({
        context: afterNoBall,
        requestedInnings: 1,
        requestedOver: 0,
      }),
    ).toThrow(/already started/);
  });

  it('keeps Over 2 open right after 6 legal balls of Over 1, then locks on first ball of Over 2', () => {
    let state = createInitialMatchState(DEMO_MATCH_CONFIG, 1);
    for (let i = 0; i < 6; i += 1) {
      state = applyDelivery(state, DOT, null, DEMO_MATCH_CONFIG).state;
    }

    const atOverBoundary = evaluatePredictionContext({
      matchId: 'demo',
      teamA: 'India',
      matchStatus: 'live',
      lastSeq: 6,
      maxCycleNumber: 1,
      runtimeStateJson: wrapSnapshot(state),
    });
    expect(atOverBoundary.hasCurrentOverStarted).toBe(false);
    expect(atOverBoundary.window).toMatchObject({ status: 'open', over: 1, displayOver: 2 });

    // First ball of Over 2 is a no-ball -> Over 2 locks, Over 3 opens
    state = applyDelivery(state, NO_BALL, null, DEMO_MATCH_CONFIG).state;
    const afterOver2NoBall = evaluatePredictionContext({
      matchId: 'demo',
      teamA: 'India',
      matchStatus: 'live',
      lastSeq: 7,
      maxCycleNumber: 1,
      runtimeStateJson: wrapSnapshot(state),
    });
    expect(afterOver2NoBall.hasCurrentOverStarted).toBe(true);
    expect(afterOver2NoBall.window).toMatchObject({ status: 'open', over: 2, displayOver: 3 });
  });

  it('handles final over (Over 20), innings 1->2 transition, match completion, next cycle, and invalid runtime state', () => {
    let state = createInitialMatchState(DEMO_MATCH_CONFIG, 1);
    // Advance 19 overs (114 legal balls) -> Over 20 (index 19) is open before its 1st ball
    for (let i = 0; i < 114; i += 1) {
      state = applyDelivery(state, DOT, null, DEMO_MATCH_CONFIG).state;
    }
    const beforeFinalOver = evaluatePredictionContext({
      matchId: 'demo',
      teamA: 'India',
      matchStatus: 'live',
      lastSeq: 114,
      maxCycleNumber: 1,
      runtimeStateJson: wrapSnapshot(state),
    });
    expect(beforeFinalOver.window).toMatchObject({ status: 'open', innings: 1, over: 19, displayOver: 20 });

    // 1st ball of Over 20 -> FINAL_OVER_IN_PROGRESS (never offers Over 21)
    state = applyDelivery(state, DOT, null, DEMO_MATCH_CONFIG).state;
    const duringFinalOver = evaluatePredictionContext({
      matchId: 'demo',
      teamA: 'India',
      matchStatus: 'live',
      lastSeq: 115,
      maxCycleNumber: 1,
      runtimeStateJson: wrapSnapshot(state),
    });
    expect(duringFinalOver.window).toEqual({
      status: 'unavailable',
      cycleNumber: 1,
      reason: 'FINAL_OVER_IN_PROGRESS',
    });

    expect(() =>
      assertPredictionTargetEligible({
        context: duringFinalOver,
        requestedInnings: 1,
        requestedOver: 19,
      }),
    ).toThrow(expect.objectContaining({ code: 'PREDICTION_LOCKED' }));

    // Finish remaining 5 balls of innings 1 -> innings 2 Over 1 (over=0) opens for Australia!
    for (let i = 0; i < 5; i += 1) {
      state = applyDelivery(state, DOT, null, DEMO_MATCH_CONFIG).state;
    }
    const innings2Start = evaluatePredictionContext({
      matchId: 'demo',
      teamA: 'India',
      matchStatus: 'live',
      lastSeq: 120,
      maxCycleNumber: 1,
      runtimeStateJson: wrapSnapshot(state),
    });
    expect(innings2Start.window).toEqual({
      status: 'open',
      cycleNumber: 1,
      innings: 2,
      over: 0,
      displayOver: 1,
      battingTeam: 'Australia',
    });

    // All out in innings 2 (10 wickets) -> match completed -> opens Cycle 2 Innings 1 Over 1
    for (let i = 0; i < 10; i += 1) {
      state = applyDelivery(state, WICKET, null, DEMO_MATCH_CONFIG).state;
    }
    expect(state.status).toBe('completed');
    const afterMatchComplete = evaluatePredictionContext({
      matchId: 'demo',
      teamA: 'India',
      matchStatus: 'live',
      lastSeq: 130,
      maxCycleNumber: 1,
      runtimeStateJson: wrapSnapshot(state),
    });
    expect(afterMatchComplete.window).toEqual({
      status: 'open',
      cycleNumber: 2,
      innings: 1,
      over: 0,
      displayOver: 1,
      battingTeam: 'India',
    });

    // Next cycle state initializes at cycle 2, innings 1, over 0
    const cycle2State = createNextCycleState(state, DEMO_MATCH_CONFIG);
    const cycle2Ctx = evaluatePredictionContext({
      matchId: 'demo',
      teamA: 'India',
      matchStatus: 'live',
      lastSeq: 130,
      maxCycleNumber: 2,
      runtimeStateJson: wrapSnapshot(cycle2State),
    });
    expect(cycle2Ctx.window.cycleNumber).toBe(2);

    // Invalid runtime state returns unavailable safely
    const invalidCtx = evaluatePredictionContext({
      matchId: 'demo',
      teamA: 'India',
      matchStatus: 'live',
      lastSeq: 5,
      maxCycleNumber: 1,
      runtimeStateJson: { schema_version: 99, match_state: {} },
    });
    expect(invalidCtx.window).toEqual({
      status: 'unavailable',
      cycleNumber: 1,
      reason: 'INVALID_RUNTIME_STATE',
    });
  });
});
