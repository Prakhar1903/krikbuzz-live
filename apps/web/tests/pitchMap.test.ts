import { describe, expect, it } from 'vitest';
import type { PublicBall } from '../src/types/liveMatch';
import {
  PITCH_CENTER_X,
  PITCH_PLOT_BOTTOM,
  PITCH_PLOT_LEFT,
  PITCH_PLOT_RIGHT,
  PITCH_PLOT_TOP,
  filterPitchDeliveries,
  formatPitchLateralOffset,
  getAdjacentPitchDelivery,
  getBowlerRunsConceded,
  getDominantPitchLengths,
  getInningsBowlerIds,
  getPitchEmptyState,
  getPitchPoint,
  getValidSpeedKmh,
  isEligiblePitchDelivery,
  isPitchDotDelivery,
  isPitchScorecardCurrentForHistory,
  matchesPitchOutcome,
  mapPitchDeliveries,
  summarizePitchDeliveries,
  summarizePitchLengths,
} from '../src/utils/pitchMap';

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
    runsOffBat: 0,
    penaltyRuns: 0,
    runsRun: 0,
    boundary: null,
    extras: 0,
    extrasType: null,
    totalRuns: 0,
    isLegal: true,
    isWicket: false,
    wicketType: null,
    isFreeHit: false,
    scoreAfter: { runs: 0, wickets: 0, legalBalls: 1, overs: '0.1' },
    tracking: {
      shotAngle: null,
      distance: null,
      pitchX: 0,
      pitchY: 5.0,
      speedKmh: 138.4,
      length: 'good',
      shotType: null,
    },
    commentary: null,
    commentaryStatus: 'ready',
    createdAt: '2026-12-24T00:00:00.000Z',
    ...overrides,
  };
}

describe('pitchMap coordinate mapping and validation', () => {
  it('maps leg side negative, middle zero, off side positive, and pitchY bottom-to-top', () => {
    const middleBottom = getPitchPoint(0, 0);
    const leg = getPitchPoint(-0.6, 4.2);
    const off = getPitchPoint(0.6, 8.4);

    expect(middleBottom).toEqual({ x: PITCH_CENTER_X, y: PITCH_PLOT_BOTTOM });
    expect(leg).not.toBeNull();
    expect(off).not.toBeNull();
    expect(leg!.x).toBeLessThan(PITCH_CENTER_X);
    expect(off!.x).toBeGreaterThan(PITCH_CENTER_X);
    // Larger pitchY is higher on screen (smaller SVG y)
    expect(off!.y).toBeLessThan(leg!.y);
    expect(leg!.y).toBeLessThan(middleBottom!.y);
  });

  it('accepts exact domain endpoints and rejects non-finite or out-of-domain values without clamping', () => {
    expect(getPitchPoint(-1.2, 0)).toEqual({ x: PITCH_PLOT_LEFT, y: PITCH_PLOT_BOTTOM });
    expect(getPitchPoint(1.2, 11.4)).toEqual({ x: PITCH_PLOT_RIGHT, y: PITCH_PLOT_TOP });

    expect(getPitchPoint(Number.NaN, 5)).toBeNull();
    expect(getPitchPoint(0, Number.POSITIVE_INFINITY)).toBeNull();
    expect(getPitchPoint(-1.21, 5)).toBeNull();
    expect(getPitchPoint(1.21, 5)).toBeNull();
    expect(getPitchPoint(0, -0.01)).toBeNull();
    expect(getPitchPoint(0, 11.41)).toBeNull();
  });

  it('keeps length, position, and speed availability independent', () => {
    const positionWithoutSpeed = makeBall({
      tracking: {
        shotAngle: null,
        distance: null,
        pitchX: 0,
        pitchY: 4.2,
        speedKmh: Number.NaN,
        length: 'good',
        shotType: null,
      },
    });
    const lengthWithoutPosition = makeBall({
      seq: 2,
      tracking: {
        shotAngle: null,
        distance: null,
        pitchX: 1.21,
        pitchY: 4.2,
        speedKmh: 140,
        length: 'good',
        shotType: null,
      },
    });

    expect(mapPitchDeliveries([positionWithoutSpeed])).toHaveLength(1);
    expect(mapPitchDeliveries([positionWithoutSpeed])[0]?.speedKmh).toBeNull();
    expect(isEligiblePitchDelivery(lengthWithoutPosition)).toBe(false);
    expect(mapPitchDeliveries([lengthWithoutPosition])).toHaveLength(0);
    expect(summarizePitchLengths([lengthWithoutPosition])[1]?.count).toBe(1);
    expect(getValidSpeedKmh({ ...positionWithoutSpeed.tracking!, speedKmh: Infinity })).toBeNull();
  });

  it('respects stored tracking.length even at shared rounded boundaries', () => {
    const fullAtEdge = makeBall({
      seq: 1,
      tracking: {
        shotAngle: null,
        distance: null,
        pitchX: 0.1,
        pitchY: 4.2,
        speedKmh: 132,
        length: 'full',
        shotType: null,
      },
    });
    const goodAtEdge = makeBall({
      seq: 2,
      tracking: {
        shotAngle: null,
        distance: null,
        pitchX: 0.1,
        pitchY: 4.2,
        speedKmh: 133,
        length: 'good',
        shotType: null,
      },
    });

    const mapped = mapPitchDeliveries([fullAtEdge, goodAtEdge]);
    expect(mapped.map((m) => m.length)).toEqual(['full', 'good']);
    const fullOnly = filterPitchDeliveries([fullAtEdge, goodAtEdge], 1, null, 'full', 'all');
    expect(fullOnly.map((b) => b.seq)).toEqual([1]);
  });

  it('preserves repeated positions and repeated ball labels individually by seq', () => {
    const nb = makeBall({
      seq: 10,
      label: '1.3',
      isLegal: false,
      extras: 1,
      penaltyRuns: 1,
      extrasType: 'no_ball',
      totalRuns: 1,
    });
    const freeHit = makeBall({
      seq: 11,
      label: '1.3',
      isFreeHit: true,
      runsOffBat: 4,
      boundary: 4,
      totalRuns: 4,
    });

    const mapped = mapPitchDeliveries([nb, freeHit]);
    expect(mapped).toHaveLength(2);
    expect(mapped[0]!.x).toBe(mapped[1]!.x);
    expect(mapped[0]!.y).toBe(mapped[1]!.y);
    expect(getAdjacentPitchDelivery(mapped, 10, 1)?.ball.seq).toBe(11);
    expect(getAdjacentPitchDelivery(mapped, 11, -1)?.ball.seq).toBe(10);
  });
});

describe('pitchMap outcomes, bowler accounting, and filters', () => {
  it('handles dots, wickets, every extra type, no-ball sixes, and bowler runs conceded', () => {
    const dot = makeBall({ seq: 1, totalRuns: 0, isLegal: true });
    const zeroWicket = makeBall({
      seq: 2,
      totalRuns: 0,
      isLegal: true,
      isWicket: true,
      wicketType: 'bowled',
    });
    const wide = makeBall({
      seq: 3,
      isLegal: false,
      extras: 2,
      penaltyRuns: 1,
      runsRun: 1,
      extrasType: 'wide',
      totalRuns: 2,
    });
    const noBallSix = makeBall({
      seq: 4,
      isLegal: false,
      extras: 1,
      penaltyRuns: 1,
      runsOffBat: 6,
      boundary: 6,
      extrasType: 'no_ball',
      totalRuns: 7,
    });
    const byeFour = makeBall({
      seq: 5,
      isLegal: true,
      extras: 4,
      runsRun: 4,
      extrasType: 'bye',
      totalRuns: 4,
    });
    const legByeOne = makeBall({
      seq: 6,
      isLegal: true,
      extras: 1,
      runsRun: 1,
      extrasType: 'leg_bye',
      totalRuns: 1,
    });
    const penalty = makeBall({
      seq: 7,
      extrasType: 'penalty',
      extras: 5,
      totalRuns: 5,
    });

    const balls = [dot, zeroWicket, wide, noBallSix, byeFour, legByeOne, penalty];
    expect(getBowlerRunsConceded(dot)).toBe(0);
    expect(getBowlerRunsConceded(wide)).toBe(2);
    expect(getBowlerRunsConceded(noBallSix)).toBe(7);
    expect(getBowlerRunsConceded(byeFour)).toBe(0);
    expect(getBowlerRunsConceded(legByeOne)).toBe(0);
    expect(getBowlerRunsConceded(penalty)).toBe(0);

    const summary = summarizePitchDeliveries(balls);
    expect(summary.deliveries).toBe(7);
    expect(summary.legalBalls).toBe(5);
    expect(summary.dots).toBe(2); // dot + zero-run bowled wicket
    expect(summary.wickets).toBe(1);
    expect(summary.sixes).toBe(1);
    expect(summary.extras).toBe(5);
    expect(summary.runsConceded).toBe(9); // 2 (wide) + 7 (nb+6); byes/leg-byes excluded
    expect(summary.economy).toBeCloseTo((6 * 9) / 5, 6);

    // Overlapping categories: noBallSix matches both 'six' and 'extra'
    expect(filterPitchDeliveries(balls, 1, null, 'all', 'six').map((b) => b.seq)).toEqual([4]);
    expect(filterPitchDeliveries(balls, 1, null, 'all', 'extra').map((b) => b.seq)).toEqual([
      3, 4, 5, 6, 7,
    ]);
    expect(matchesPitchOutcome(penalty, 'extra')).toBe(true);
    expect(isPitchDotDelivery(zeroWicket)).toBe(true);
  });

  it('returns exact sequence sets for combined innings, bowler, length, and outcome filters', () => {
    const deliveries = [
      makeBall({ seq: 1, bowlerId: 'bowl-a', runsOffBat: 0, totalRuns: 0 }),
      makeBall({
        seq: 2,
        bowlerId: 'bowl-a',
        runsOffBat: 4,
        boundary: 4,
        totalRuns: 4,
        tracking: { ...makeBall().tracking!, length: 'full' },
      }),
      makeBall({
        seq: 3,
        bowlerId: 'bowl-a',
        isLegal: false,
        extrasType: 'wide',
        extras: 1,
        penaltyRuns: 1,
        totalRuns: 1,
        tracking: { ...makeBall().tracking!, length: 'short' },
      }),
      makeBall({
        seq: 4,
        bowlerId: 'bowl-b',
        isLegal: false,
        extrasType: 'no_ball',
        extras: 1,
        penaltyRuns: 1,
        runsOffBat: 6,
        boundary: 6,
        totalRuns: 7,
      }),
      makeBall({
        seq: 5,
        bowlerId: 'bowl-b',
        innings: 2,
        extrasType: 'bye',
        extras: 1,
        runsRun: 1,
        totalRuns: 1,
        tracking: { ...makeBall().tracking!, length: 'full' },
      }),
      makeBall({
        seq: 6,
        bowlerId: 'bowl-a',
        isWicket: true,
        wicketType: 'bowled',
        tracking: { ...makeBall().tracking!, length: 'yorker' },
      }),
      makeBall({
        seq: 7,
        bowlerId: 'bowl-b',
        runsOffBat: 1,
        totalRuns: 1,
        tracking: { ...makeBall().tracking!, length: 'good' },
      }),
    ];

    expect(
      filterPitchDeliveries(deliveries, 1, 'bowl-a', 'all', 'all').map((ball) => ball.seq),
    ).toEqual([1, 2, 3, 6]);
    expect(
      filterPitchDeliveries(deliveries, 1, 'bowl-a', 'good', 'all').map((ball) => ball.seq),
    ).toEqual([1]);
    expect(
      filterPitchDeliveries(deliveries, 1, 'bowl-a', 'all', 'wicket').map((ball) => ball.seq),
    ).toEqual([6]);
    expect(
      filterPitchDeliveries(deliveries, 1, 'bowl-b', 'all', 'six').map((ball) => ball.seq),
    ).toEqual([4]);
    expect(
      filterPitchDeliveries(deliveries, 1, 'bowl-b', 'all', 'extra').map((ball) => ball.seq),
    ).toEqual([4]);
    expect(filterPitchDeliveries(deliveries, 2, null, 'full', 'all').map((ball) => ball.seq)).toEqual([
      5,
    ]);
  });

  it('returns null economy and null speeds when denominators are zero or tracking is absent', () => {
    const illegalOnly = makeBall({
      seq: 1,
      isLegal: false,
      extras: 1,
      penaltyRuns: 1,
      extrasType: 'wide',
      totalRuns: 1,
      tracking: null,
    });
    const summary = summarizePitchDeliveries([illegalOnly]);
    expect(summary.legalBalls).toBe(0);
    expect(summary.economy).toBeNull();
    expect(summary.avgSpeedKmh).toBeNull();
    expect(summary.fastestSpeedKmh).toBeNull();
    expect(mapPitchDeliveries([illegalOnly])).toHaveLength(0);
    expect(getPitchEmptyState(1, 1, 0)).toBe('tracking-unavailable');
    expect(getPitchEmptyState(0, 0, 0)).toBe('no-deliveries');
    expect(getPitchEmptyState(1, 0, 0)).toBe('no-filter-matches');
  });

  it('reports tied dominant lengths honestly and includes illegal-only bowlers', () => {
    const b1 = makeBall({
      seq: 1,
      bowlerId: 'bowl-illegal',
      isLegal: false,
      extrasType: 'wide',
      extras: 1,
      totalRuns: 1,
      tracking: {
        shotAngle: null,
        distance: null,
        pitchX: -0.6,
        pitchY: 3.0,
        speedKmh: 135,
        length: 'full',
        shotType: null,
      },
    });
    const b2 = makeBall({
      seq: 2,
      bowlerId: 'bowl-2',
      tracking: {
        shotAngle: null,
        distance: null,
        pitchX: 0.1,
        pitchY: 5.5,
        speedKmh: 140,
        length: 'good',
        shotType: null,
      },
    });

    const summaries = summarizePitchLengths([b1, b2]);
    expect(getDominantPitchLengths(summaries)).toEqual(['good', 'full']);
    const emptyScorecard = { bowlingScorecard: [] };
    expect(getInningsBowlerIds([b1, b2], 1, emptyScorecard)).toEqual(['bowl-illegal', 'bowl-2']);
    expect(formatPitchLateralOffset(0)).toBe('0.00 m · Middle');
    expect(formatPitchLateralOffset(-0.45)).toBe('0.45 m · Leg');
    expect(formatPitchLateralOffset(0.32)).toBe('0.32 m · Off');
  });

  it('only compares an in-progress scorecard against history at the same sequence', () => {
    const currentInnings = {
      inningsCompleted: false,
      historyComplete: true,
      historyHighWaterSeq: 120,
      visibleSeq: 121,
      scorecardLatestSeq: 120,
    };
    expect(isPitchScorecardCurrentForHistory(currentInnings)).toBe(false);
    expect(
      isPitchScorecardCurrentForHistory({
        ...currentInnings,
        visibleSeq: 120,
      }),
    ).toBe(true);
    expect(
      isPitchScorecardCurrentForHistory({
        ...currentInnings,
        inningsCompleted: true,
        historyComplete: false,
      }),
    ).toBe(true);
  });
});
