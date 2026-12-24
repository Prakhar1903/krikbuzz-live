import { describe, expect, it } from 'vitest';
import type { CycleBallsPageResponse, PublicBall } from '../src/types/liveMatch';
import {
  filterWagonDeliveries,
  getAdjacentWagonShot,
  getMostProductiveDirections,
  getShotCategory,
  getWagonDirection,
  getWagonEmptyState,
  getWagonPoint,
  isCycleHistoryContiguous,
  isEligibleWagonShot,
  loadCycleBallPages,
  mapWagonShots,
  mergeCycleBalls,
  summarizeWagonDeliveries,
  summarizeWagonShots,
} from '../src/utils/wagonWheel';

function makeBall(overrides: Partial<PublicBall> = {}): PublicBall {
  const seq = overrides.seq ?? 1;
  return {
    id: `ball-${seq}`,
    matchId: 'demo',
    cycleId: 'cycle-1',
    cycleNumber: 1,
    seq,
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
    scoreAfter: { runs: 1, wickets: 0, legalBalls: 1, overs: '0.1' },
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

function cyclePage(
  balls: readonly PublicBall[],
  since: number,
  highWaterSeq: number,
): CycleBallsPageResponse {
  const limit = 50;
  const pageBalls = balls.filter((ball) => ball.seq > since).slice(0, limit);
  const hasMore = balls.some((ball) => ball.seq > (pageBalls.at(-1)?.seq ?? since));
  return {
    matchId: 'demo',
    cycleId: 'cycle-1',
    cycleNumber: 1,
    firstSeq: balls.length > 0 ? balls[0]!.seq : null,
    highWaterSeq,
    balls: pageBalls,
    pagination: {
      hasMore,
      nextSince: pageBalls.at(-1)?.seq ?? since,
    },
  };
}

describe('wagon wheel geometry and directions', () => {
  it('uses the simulator angle convention at all four cardinal directions', () => {
    expect(getWagonPoint(0, 68)).toEqual({ x: 320, y: 76 });
    expect(getWagonPoint(90, 68)?.x).toBeCloseTo(544);
    expect(getWagonPoint(90, 68)?.y).toBeCloseTo(300);
    expect(getWagonPoint(180, 68)?.x).toBeCloseTo(320);
    expect(getWagonPoint(180, 68)?.y).toBeCloseTo(524);
    expect(getWagonPoint(270, 68)?.x).toBeCloseTo(96);
    expect(getWagonPoint(270, 68)?.y).toBeCloseTo(300);
  });

  it('handles the 359-degree wraparound and named half-open sector edges', () => {
    expect(getWagonDirection(359)).toBe('Straight');
    expect(getWagonDirection(0)).toBe('Straight');
    expect(getWagonDirection(45)).toBe('Off side');
    expect(getWagonDirection(134.99)).toBe('Off side');
    expect(getWagonDirection(135)).toBe('Behind');
    expect(getWagonDirection(224.99)).toBe('Behind');
    expect(getWagonDirection(225)).toBe('Leg side');
    expect(getWagonDirection(314.99)).toBe('Leg side');
    expect(getWagonDirection(315)).toBe('Straight');
    expect(getWagonDirection(360)).toBeNull();
  });

  it('keeps the 68 m rope exact and compresses the 96 m outer band', () => {
    expect(getWagonPoint(0, 68)?.y).toBe(76);
    expect(getWagonPoint(0, 96)?.y).toBe(48);
    expect(getWagonPoint(0, 96)?.y).toBeGreaterThan(0);
    expect(getWagonPoint(0, 96.01)).toBeNull();
  });
});

describe('wagon wheel scoring and filters', () => {
  it('maps only bat-scoring deliveries with valid finite tracking', () => {
    const validNoBall = makeBall({
      seq: 2,
      runsOffBat: 2,
      extras: 1,
      penaltyRuns: 1,
      totalRuns: 3,
      isLegal: false,
      extrasType: 'no_ball',
    });
    const malformed = makeBall({
      seq: 3,
      tracking: { ...makeBall().tracking!, shotAngle: Number.NaN },
    });
    const invalidAngle = makeBall({
      seq: 4,
      tracking: { ...makeBall().tracking!, shotAngle: 360 },
    });
    const longInvalidDistance = makeBall({
      seq: 5,
      tracking: { ...makeBall().tracking!, distance: 97 },
    });
    const untracked = makeBall({ seq: 6, tracking: null });
    const notBatRuns = [
      makeBall({ seq: 7, runsOffBat: 0, totalRuns: 1, extras: 1, extrasType: 'wide' }),
      makeBall({ seq: 8, runsOffBat: 0, totalRuns: 2, extras: 2, extrasType: 'bye' }),
      makeBall({ seq: 9, runsOffBat: 0, totalRuns: 1, extras: 1, extrasType: 'leg_bye' }),
      makeBall({ seq: 10, runsOffBat: 0, totalRuns: 0, isWicket: true }),
    ];

    expect(isEligibleWagonShot(validNoBall)).toBe(true);
    expect(isEligibleWagonShot(makeBall({
      tracking: { ...makeBall().tracking!, shotAngle: null },
    }))).toBe(false);
    expect(
      mapWagonShots([
        validNoBall,
        malformed,
        invalidAngle,
        longInvalidDistance,
        untracked,
        ...notBatRuns,
      ]),
    ).toHaveLength(1);
    const mappedNoBall = mapWagonShots([validNoBall]);
    expect(mappedNoBall[0]?.ball.runsOffBat).toBe(2);
    expect(summarizeWagonShots(mappedNoBall).find((item) => item.direction === 'Off side')?.runs).toBe(2);
  });

  it('uses explicit boundary data rather than a four-run total to classify boundaries', () => {
    const nonBoundaryFour = makeBall({ runsOffBat: 4, totalRuns: 4, boundary: null });
    expect(getShotCategory(nonBoundaryFour)).toBe('other');
    expect(filterWagonDeliveries([nonBoundaryFour], 1, null, 'fours')).toEqual([]);
    expect(filterWagonDeliveries([nonBoundaryFour], 1, null, 'boundaries')).toEqual([]);
  });

  it('filters by batter, innings, bat runs, and explicit boundary result', () => {
    const balls = [
      makeBall({ seq: 1, runsOffBat: 1 }),
      makeBall({ seq: 2, runsOffBat: 2 }),
      makeBall({ seq: 3, runsOffBat: 3 }),
      makeBall({ seq: 4, runsOffBat: 4, boundary: 4 }),
      makeBall({ seq: 5, runsOffBat: 6, boundary: 6 }),
      makeBall({ seq: 6, runsOffBat: 1, innings: 2 }),
      makeBall({ seq: 7, runsOffBat: 1, batterId: 'IND-02' }),
    ];
    expect(filterWagonDeliveries(balls, 1, null, 'singles').map((ball) => ball.seq)).toEqual([1, 7]);
    expect(filterWagonDeliveries(balls, 1, null, 'twos_threes').map((ball) => ball.seq)).toEqual([2, 3]);
    expect(filterWagonDeliveries(balls, 1, null, 'fours').map((ball) => ball.seq)).toEqual([4]);
    expect(filterWagonDeliveries(balls, 1, null, 'sixes').map((ball) => ball.seq)).toEqual([5]);
    expect(filterWagonDeliveries(balls, 1, 'IND-01', 'all').map((ball) => ball.seq)).toEqual([1, 2, 3, 4, 5]);
  });

  it('summarizes bat runs and explicit boundaries without adding extras', () => {
    const deliveries = [
      makeBall({
        seq: 1,
        runsOffBat: 1,
        totalRuns: 2,
        penaltyRuns: 1,
        extras: 1,
        extrasType: 'no_ball',
        isLegal: false,
      }),
      makeBall({ seq: 2, runsOffBat: 4, boundary: 4 }),
      makeBall({ seq: 3, runsOffBat: 6, boundary: 6 }),
      makeBall({ seq: 4, runsOffBat: 4, boundary: null }),
    ];
    expect(summarizeWagonDeliveries(deliveries)).toEqual({
      runsOffBat: 15,
      scoringShots: 4,
      fours: 1,
      sixes: 1,
    });
  });

  it('distinguishes empty innings, unmatched filters, and unavailable tracking', () => {
    expect(getWagonEmptyState(0, 0, 0)).toBe('no-scoring-deliveries');
    expect(getWagonEmptyState(4, 0, 0)).toBe('no-filter-matches');
    expect(getWagonEmptyState(4, 2, 0)).toBe('tracking-unavailable');
    expect(getWagonEmptyState(4, 2, 1)).toBe('has-mapped-shots');
  });

  it('navigates only between visible shots and handles an absent selection', () => {
    const shots = mapWagonShots([
      makeBall({ seq: 1 }),
      makeBall({ seq: 2, tracking: { ...makeBall().tracking!, shotAngle: 90 } }),
    ]);
    expect(getAdjacentWagonShot(shots, 1, 1)?.ball.seq).toBe(2);
    expect(getAdjacentWagonShot(shots, 2, -1)?.ball.seq).toBe(1);
    expect(getAdjacentWagonShot(shots, 1, -1)).toBeNull();
    expect(getAdjacentWagonShot(shots, null, 1)).toBeNull();
  });

  it('leaves overlapping rays at their exact shared coordinates', () => {
    const shots = mapWagonShots([makeBall({ seq: 1 }), makeBall({ seq: 2 })]);
    expect(shots[0]).toMatchObject({ x: shots[1]!.x, y: shots[1]!.y });
  });

  it('reports tied productive directions without inventing a single winner', () => {
    const shots = mapWagonShots([
      makeBall({ seq: 1, runsOffBat: 2, tracking: { ...makeBall().tracking!, shotAngle: 0 } }),
      makeBall({ seq: 2, runsOffBat: 2, tracking: { ...makeBall().tracking!, shotAngle: 90 } }),
      makeBall({ seq: 3, runsOffBat: 0 }),
    ]);
    const summaries = summarizeWagonShots(shots);
    expect(getMostProductiveDirections(summaries)).toEqual(['Straight', 'Off side']);
    expect(getMostProductiveDirections(summarizeWagonShots([]))).toEqual([]);
  });
});

describe('cycle history safety', () => {
  it('loads more than 150 deliveries across both innings using bounded stable pages', async () => {
    const balls = Array.from({ length: 161 }, (_, index) =>
      makeBall({
        seq: index + 1,
        innings: index < 105 ? 1 : 2,
      }),
    );
    const signal = new AbortController().signal;
    const result = await loadCycleBallPages(
      async (_matchId, _cycleId, options) => cyclePage(balls, options.since, 161),
      { matchId: 'demo', cycleId: 'cycle-1', pageSize: 50, signal },
    );
    expect(result.complete).toBe(true);
    expect(result.balls).toHaveLength(161);
    expect(new Set(result.balls.map((ball) => ball.innings))).toEqual(new Set([1, 2]));
  });

  it('does not certify a live feed suffix after a failed history request', async () => {
    const failed = await loadCycleBallPages(
      async () => { throw new Error('Offline'); },
      { matchId: 'demo', cycleId: 'cycle-1', signal: new AbortController().signal },
    );
    const live = [makeBall({ seq: 201 }), makeBall({ seq: 202 })];
    expect(failed.complete).toBe(false);
    expect(isCycleHistoryContiguous(live, failed.firstSeq, 202)).toBe(false);
  });

  it('rejects a regressed snapshot or a missing cycle start during catch-up', async () => {
    for (const bounds of [{ firstSeq: 1, highWaterSeq: 8 }, { firstSeq: null, highWaterSeq: 12 }]) {
      const result = await loadCycleBallPages(
        async () => ({ ...cyclePage([], 10, 12), ...bounds }),
        { matchId: 'demo', cycleId: 'cycle-1', since: 10, signal: new AbortController().signal },
      );
      expect(result.complete).toBe(false);
      expect(result.error).toContain('invalid match, cycle');
    }
  });

  it('detects missing sequences and refuses a stale cycle page', async () => {
    expect(isCycleHistoryContiguous([makeBall({ seq: 1 }), makeBall({ seq: 3 })], 1, 3)).toBe(false);
    const result = await loadCycleBallPages(
      async () => ({
        ...cyclePage([makeBall()], 0, 1),
        cycleId: 'cycle-old',
      }),
      { matchId: 'demo', cycleId: 'cycle-new', signal: new AbortController().signal },
    );
    expect(result.complete).toBe(false);
    expect(result.error).toContain('invalid match, cycle');
  });

  it('merges duplicate replay/live balls once while preserving a pinned earlier delivery', () => {
    const pinnedFirstInningsBall = makeBall({ seq: 8, innings: 1 });
    const liveBall = makeBall({ seq: 9, innings: 2 });
    const merged = mergeCycleBalls(
      [pinnedFirstInningsBall, liveBall],
      [makeBall({ seq: 8, innings: 1 }), makeBall({ seq: 10, innings: 2 })],
      'demo',
      'cycle-1',
    );
    expect(merged.map((ball) => ball.seq)).toEqual([8, 9, 10]);
    expect(merged[0]).toBe(pinnedFirstInningsBall);
  });

  it('keeps a live arrival committed during the bounded history fetch', async () => {
    let resolvePage: ((page: CycleBallsPageResponse) => void) | null = null;
    const first = makeBall({ seq: 1 });
    const second = makeBall({ seq: 2 });
    const liveDuringFetch = makeBall({ seq: 3, innings: 2 });
    const loading = loadCycleBallPages(
      async () =>
        new Promise<CycleBallsPageResponse>((resolve) => {
          resolvePage = resolve;
        }),
      { matchId: 'demo', cycleId: 'cycle-1', signal: new AbortController().signal },
    );
    const liveBalls = [liveDuringFetch];
    resolvePage!({
      matchId: 'demo',
      cycleId: 'cycle-1',
      cycleNumber: 1,
      firstSeq: 1,
      highWaterSeq: 2,
      balls: [first, second],
      pagination: { hasMore: false, nextSince: 2 },
    });
    const history = await loading;
    const merged = mergeCycleBalls(liveBalls, history.balls, 'demo', 'cycle-1');
    expect(merged.map((ball) => ball.seq)).toEqual([1, 2, 3]);
    expect(isCycleHistoryContiguous(merged, 1, 3)).toBe(true);
  });
});
