import { describe, expect, it } from 'vitest';
import { computeFieldParticipants } from '../src/components/matches/stadium/fieldPositions';
import type { StadiumLiveState } from '../src/components/matches/stadium/useStadiumLiveState';
import type { ScorecardResponse } from '../src/types/liveMatch';

function makeScorecard(legalBalls: number): ScorecardResponse {
  return {
    match: {
      id: 'demo',
      format: 'T20',
      teamA: 'India',
      teamB: 'Australia',
      status: 'live',
      latestSeq: 50,
      cycleId: 'c1',
      cycleNumber: 1,
    },
    currentInnings: {
      inningsNumber: 1,
      battingTeam: 'India',
      bowlingTeam: 'Australia',
      runs: 48,
      wickets: 1,
      legalBalls,
      overs: `${Math.floor(legalBalls / 6)}.${legalBalls % 6}`,
      totalDeliveries: legalBalls,
      currentRunRate: 8.0,
      target: null,
      runsRequired: null,
      ballsRemaining: 120 - legalBalls,
      requiredRunRate: null,
      freeHitPending: false,
      currentPartnership: { runs: 20, balls: 14, batterIds: ['IND-01', 'IND-03'] },
      currentOverDeliveries: [],
      striker: { id: 'IND-01', name: 'Aarav Kulkarni' },
      nonStriker: { id: 'IND-03', name: 'Siddharth Rao' },
      currentBowler: { id: 'AUS-06', name: 'Lachlan Reid' },
      extras: { total: 2, wides: 2, noBalls: 0, byes: 0, legByes: 0, penalties: 0 },
      battingScorecard: [
        {
          playerId: 'IND-01',
          name: 'Aarav Kulkarni',
          runs: 28,
          ballsFaced: 18,
          fours: 4,
          sixes: 1,
          strikeRate: 155.6,
          isOut: false,
          dismissalType: null,
          dismissedByBowlerId: null,
        },
      ],
      bowlingScorecard: Array.from({ length: 11 }, (_, i) => ({
        playerId: `AUS-0${i + 1}`,
        name: `Aus Player ${i + 1}`,
        overs: i === 5 ? '2.0' : '0.0',
        legalBalls: i === 5 ? 12 : 0,
        runsConceded: i === 5 ? 14 : 0,
        wickets: i === 5 ? 1 : 0,
        wides: 0,
        noBalls: 0,
        economy: i === 5 ? 7.0 : 0,
      })),
      fallOfWickets: [],
    },
    completedInnings: [],
    recentDeliveries: [],
    result: null,
    latestCommentarySeq: 10,
  } as unknown as ScorecardResponse;
}

const LIVE_BASE: StadiumLiveState = {
  battingTeam: 'India',
  bowlingTeam: 'Australia',
  runs: 48,
  wickets: 1,
  overs: '3.0',
  currentOverRuns: 6,
  lastBall: null,
  status: 'live',
  cycleNumber: 1,
};

describe('computeFieldParticipants', () => {
  it('places exactly 15 on-field participants with no overlaps and respects T20 powerplay restrictions', () => {
    const pp = computeFieldParticipants(LIVE_BASE, makeScorecard(18));
    expect(pp).toHaveLength(15);
    expect(pp.filter((p) => p.role === 'striker')).toHaveLength(1);
    expect(pp.filter((p) => p.role === 'non_striker')).toHaveLength(1);
    expect(pp.filter((p) => p.role === 'bowler')).toHaveLength(1);
    expect(pp.filter((p) => p.role === 'wicketkeeper')).toHaveLength(1);
    expect(pp.filter((p) => p.role === 'fielder')).toHaveLength(9);
    expect(pp.filter((p) => p.role === 'umpire')).toHaveLength(2);

    const outside30YdPp = pp
      .filter((p) => p.role === 'fielder')
      .filter((p) => Math.hypot(p.position[0], p.position[2]) > 27.43);
    expect(outside30YdPp.length).toBeLessThanOrEqual(2);

    // No two participants overlap
    for (let i = 0; i < pp.length; i += 1) {
      for (let j = i + 1; j < pp.length; j += 1) {
        const dx = pp[i]!.position[0] - pp[j]!.position[0];
        const dz = pp[i]!.position[2] - pp[j]!.position[2];
        expect(Math.hypot(dx, dz)).toBeGreaterThan(0.7);
      }
    }

    // Post-powerplay places 5 fielders outside the 30-yard circle
    const post = computeFieldParticipants(LIVE_BASE, makeScorecard(48));
    const outside30YdPost = post
      .filter((p) => p.role === 'fielder')
      .filter((p) => Math.hypot(p.position[0], p.position[2]) > 27.43);
    expect(outside30YdPost).toHaveLength(5);
  });

  it('assigns accurate team kits and factual scorecard stats', () => {
    const participants = computeFieldParticipants(LIVE_BASE, makeScorecard(18));
    const striker = participants.find((p) => p.role === 'striker')!;
    const bowler = participants.find((p) => p.role === 'bowler')!;
    expect(striker.kit).toBe('india');
    expect(striker.stats.lines[0]).toContain('28 (18)');
    expect(bowler.kit).toBe('australia');
    expect(bowler.stats.lines[0]).toContain('1/14 (2.0 ov)');
  });
});

it('uses the recorded participants for a previous innings replay', () => {
  const players = computeFieldParticipants({ ...LIVE_BASE, battingTeam: 'Australia' }, makeScorecard(48), {
    innings: 2, batterId: 'AUS-03', nonStrikerId: 'AUS-04', bowlerId: 'IND-07',
    isLegal: true, scoreAfter: { runs: 42, wickets: 1, overs: '6.0', legalBalls: 36 },
  }, new Map([['AUS-03', 'Replay batter']]));
  expect(players.find(p => p.role === 'striker')).toMatchObject({ id: 'AUS-03', name: 'Replay batter', kit: 'australia' });
  expect(players.find(p => p.role === 'non_striker')?.id).toBe('AUS-04');
  expect(players.find(p => p.role === 'bowler')?.id).toBe('IND-07');
});
