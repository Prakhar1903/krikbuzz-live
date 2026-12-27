import { describe, expect, it } from 'vitest';
import type { PublicBall } from '../src/types/liveMatch';
import {
  buildManhattanSeries,
  buildPartnershipsFromBalls,
  buildWormSeries,
  estimateWinProbability,
  normalizeThreePercentages,
} from '../src/utils/winProbability';

describe('Phase 11 win estimates and trends helpers', () => {
  it('normalizes percentages cleanly to sum to 100', () => {
    const p = normalizeThreePercentages(0.62, 0.36, 0.02);
    expect(p.teamAPct + p.teamBPct + p.tiePct).toBe(100);
    expect(p.tiePct).toBe(2);
  });

  it('handles target reached, all out, tie at scores level, and confirmed results', () => {
    const won = estimateWinProbability({
      teamA: 'India',
      teamB: 'Australia',
      battingTeam: 'Australia',
      innings: 2,
      runs: 170,
      wickets: 4,
      legalBalls: 112,
      target: 170,
      seq: 200,
    });
    expect(won.teamBPct).toBe(100);
    expect(won.teamAPct).toBe(0);

    const tied = estimateWinProbability({
      teamA: 'India',
      teamB: 'Australia',
      battingTeam: 'Australia',
      innings: 2,
      runs: 169,
      wickets: 10,
      legalBalls: 118,
      target: 170,
      seq: 205,
    });
    expect(tied.tiePct).toBe(100);

    const allOutShort = estimateWinProbability({
      teamA: 'India',
      teamB: 'Australia',
      battingTeam: 'Australia',
      innings: 2,
      runs: 150,
      wickets: 10,
      legalBalls: 110,
      target: 170,
      seq: 201,
    });
    expect(allOutShort.teamAPct).toBe(100);
    expect(allOutShort.teamBPct).toBe(0);
  });

  it('computes Manhattan, Worm, and Partnerships reconciling innings totals', () => {
    const balls = [
      {
        seq: 1,
        innings: 1,
        over: 0,
        ball: 1,
        batterId: 'IND-01',
        nonStrikerId: 'IND-02',
        totalRuns: 4,
        extras: 0,
        isLegal: true,
        isWicket: false,
        boundary: 4,
        scoreAfter: { runs: 4, wickets: 0, legalBalls: 1 },
      },
      {
        seq: 2,
        innings: 1,
        over: 0,
        ball: 2,
        batterId: 'IND-01',
        nonStrikerId: 'IND-02',
        totalRuns: 2,
        extras: 1,
        isLegal: false,
        isWicket: false,
        boundary: null,
        scoreAfter: { runs: 6, wickets: 0, legalBalls: 1 },
      },
      {
        seq: 3,
        innings: 1,
        over: 0,
        ball: 2,
        batterId: 'IND-01',
        nonStrikerId: 'IND-02',
        totalRuns: 0,
        extras: 0,
        isLegal: true,
        isWicket: true,
        boundary: null,
        scoreAfter: { runs: 6, wickets: 1, legalBalls: 2 },
      },
    ] as unknown as PublicBall[];

    const manhattan = buildManhattanSeries(balls, 1);
    expect(manhattan).toEqual([
      { overNumber: 0, displayOver: 1, runs: 6, wickets: 1, legalBalls: 2, isPartial: true },
    ]);

    const worm = buildWormSeries(balls, 1);
    expect(worm[worm.length - 1]).toEqual({ legalBalls: 2, runs: 6, wickets: 1 });

    const partnerships = buildPartnershipsFromBalls(balls, 1, true);
    expect(partnerships).toHaveLength(1);
    expect(buildPartnershipsFromBalls(balls.slice(0,-1), 1, true)[0]?.isActive).toBe(true);
    expect(partnerships[0]).toMatchObject({ runs: 6, legalBalls: 2, extras: 1, isActive: false });
  });
});
