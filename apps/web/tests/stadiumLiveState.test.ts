import { describe, expect, it } from 'vitest';
import type { PublicBall, ScorecardResponse } from '../src/types/liveMatch';
import { getStadiumLiveState } from '../src/components/matches/stadium/useStadiumLiveState';

function makeBall(overrides: Partial<PublicBall> = {}): PublicBall {
  const base: PublicBall = {
    id: 'ball-1',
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
    runsRun: 0,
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
      shotAngle: null,
      distance: null,
      pitchX: 0,
      pitchY: 5.2,
      speedKmh: 138,
      length: 'good',
      shotType: null,
    },
    commentary: null,
    commentaryStatus: 'ready',
    createdAt: '2026-01-01T00:00:00.000Z',
  };
  return { ...base, ...overrides };
}

const scorecard: ScorecardResponse = {
  match: {
    id: 'demo',
    teamA: 'India',
    teamB: 'Australia',
    format: 'T20',
    venue: 'Wankhede Stadium, Mumbai',
    status: 'live',
    cycleId: 'cycle-1',
    cycleNumber: 1,
    latestSeq: 1,
    lastUpdatedAt: '2026-01-01T00:00:01.000Z',
  },
  currentInnings: {
    inningsNumber: 1,
    battingTeam: 'India',
    bowlingTeam: 'Australia',
    runs: 1,
    wickets: 0,
    legalBalls: 1,
    overs: '0.1',
    totalDeliveries: 1,
    currentRunRate: 6,
    target: null,
    runsRequired: null,
    ballsRemaining: 119,
    requiredRunRate: null,
    freeHitPending: false,
    currentPartnership: { batter1Id: 'bat-1', batter2Id: 'bat-2', runs: 1, balls: 1 },
    currentOverDeliveries: [makeBall()],
    striker: { id: 'bat-1', name: 'Batter' },
    nonStriker: { id: 'bat-2', name: 'Non-striker' },
    currentBowler: { id: 'bowl-1', name: 'Bowler' },
    extras: { wides: 0, noBalls: 0, byes: 0, legByes: 0, penalty: 0, total: 0 },
    battingScorecard: [],
    bowlingScorecard: [],
    fallOfWickets: [],
  },
  completedInnings: [],
  recentDeliveries: [makeBall()],
  result: null,
};

describe('stadium live state', () => {
  it('uses the same delivery overlay as the sticky scoreboard while the snapshot catches up', () => {
    const ball = makeBall({ seq: 3, innings: 2 });
    const live = getStadiumLiveState({
      matchId: 'demo',
      cycleId: 'cycle-1',
      scorecard,
      liveDeliveries: [ball],
      liveOverlay: {
        seq: 3, cycleId: 'cycle-1', cycleNumber: 1, innings: 2,
        runs: 7, wickets: 1, overs: '0.3', legalBalls: 3,
        freeHitPending: false, currentOverNumber: 0,
        currentOverDeliveries: [ball], lastBall: ball,
      },
    });
    expect(live).toMatchObject({ battingTeam: 'Australia', runs: 7, wickets: 1, overs: '0.3', lastBall: ball });
  });

  it('derives current innings totals and over run count', () => {
    const live = getStadiumLiveState({
      matchId: 'demo',
      cycleId: 'cycle-1',
      liveDeliveries: [makeBall()],
      scorecard,
    });
    expect(live.battingTeam).toBe('India');
    expect(live.runs).toBe(1);
    expect(live.wickets).toBe(scorecard.currentInnings!.wickets);
    expect(live.overs).toBe('0.1');
    expect(live.currentOverRuns).toBe(1);
    expect(live.lastBall?.seq).toBe(1);
  });

  it('falls back to match teams when no innings is active', () => {
    const live = getStadiumLiveState({
      matchId: 'demo',
      cycleId: 'cycle-1',
      liveDeliveries: [],
      scorecard: { ...scorecard, currentInnings: null },
    });
    expect(live.battingTeam).toBe('India');
    expect(live.bowlingTeam).toBe('Australia');
    expect(live.runs).toBeNull();
    expect(live.overs).toBeNull();
  });

  it('ignores deliveries from other cycles', () => {
    const live = getStadiumLiveState({
      matchId: 'demo',
      cycleId: 'cycle-1',
      liveDeliveries: [makeBall({ cycleId: 'cycle-2', seq: 5 })],
      scorecard,
    });
    expect(live.lastBall).toBeNull();
    expect(live.currentOverRuns).toBe(1);
  });
});
