import { describe, expect, it } from 'vitest';
import {
  buildCurrentMatchRecord,
  buildRecentForm,
  computeAverage,
  computeEconomy,
  computeStrikeRate,
  parsePlayerFormLimit,
  rankBestBowling,
  type CompletedCycleRecord,
} from '../../src/modules/players/index.js';
import { getPlayer } from '../../src/modules/cricket/index.js';
import type { CompletedInningsSummary, MatchState } from '../../src/modules/cricket/types.js';

describe('Player statistics and match history (10.1)', () => {
  it('computes exact strike rate, average, economy, and null zero-denominators', () => {
    expect(computeStrikeRate(0, 0)).toBeNull();
    expect(computeStrikeRate(45, 30)).toBe(150);
    expect(computeStrikeRate(1, 3)).toBeCloseTo(33.3333, 3);

    expect(computeAverage(50, 0)).toBeNull();
    expect(computeAverage(120, 4)).toBe(30);

    expect(computeEconomy(0, 0)).toBeNull();
    expect(computeEconomy(24, 18)).toBe(8);
    expect(computeEconomy(10, 7)).toBeCloseTo(8.5714, 3);
  });

  it('ranks best bowling figures by wickets then fewer runs conceded', () => {
    let best = rankBestBowling(null, 2, 24);
    expect(best.label).toBe('2/24');
    best = rankBestBowling(best, 2, 18);
    expect(best.label).toBe('2/18');
    best = rankBestBowling(best, 2, 30);
    expect(best.label).toBe('2/18');
    best = rankBestBowling(best, 3, 40);
    expect(best.label).toBe('3/40');
  });

  it('validates recent-form limit parameter strictly', () => {
    expect(parsePlayerFormLimit(undefined)).toBe(5);
    expect(parsePlayerFormLimit('5')).toBe(5);
    expect(parsePlayerFormLimit('10')).toBe(10);
    expect(() => parsePlayerFormLimit('3')).toThrow();
    expect(() => parsePlayerFormLimit('20')).toThrow();
    expect(() => parsePlayerFormLimit('abc')).toThrow();
  });

  it('distinguishes unused players from zero scores and orders history chronologically', () => {
    const batter = getPlayer('IND-01');
    const unused = getPlayer('IND-11');

    const cyclesNewestFirst: CompletedCycleRecord[] = [
      {
        id: 'cycle-2',
        cycleNumber: 2,
        endedAt: '2026-12-26T10:00:00.000Z',
        result: {
          outcome: 'win',
          winnerTeamId: 'india',
          loserTeamId: 'australia',
          marginType: 'runs',
          margin: 12,
          description: 'India won by 12 runs',
        },
        innings: [
          {
            inningsNumber: 1,
            battingTeamId: 'india',
            bowlingTeamId: 'australia',
            runs: 160,
            wickets: 5,
            legalBalls: 120,
            overs: '20.0',
            totalDeliveries: 122,
            extras: { wides: 1, noBalls: 1, byes: 0, legByes: 0, penalties: 0, total: 2 },
            target: null,
            endReason: 'overs_completed',
            battingStats: {
              'IND-01': {
                playerId: 'IND-01',
                runs: 40,
                ballsFaced: 25,
                fours: 4,
                sixes: 2,
                isOut: false,
                dismissalType: null,
                dismissedByBowlerId: null,
              },
            },
            bowlingStats: {},
            fallOfWickets: [],
          } satisfies CompletedInningsSummary,
        ],
      },
      {
        id: 'cycle-1',
        cycleNumber: 1,
        endedAt: '2026-12-26T09:00:00.000Z',
        result: null,
        innings: [
          {
            inningsNumber: 1,
            battingTeamId: 'india',
            bowlingTeamId: 'australia',
            runs: 140,
            wickets: 6,
            legalBalls: 120,
            overs: '20.0',
            totalDeliveries: 120,
            extras: { wides: 0, noBalls: 0, byes: 0, legByes: 0, penalties: 0, total: 0 },
            target: null,
            endReason: 'overs_completed',
            battingStats: {
              'IND-01': {
                playerId: 'IND-01',
                runs: 0,
                ballsFaced: 4,
                fours: 0,
                sixes: 0,
                isOut: true,
                dismissalType: 'bowled',
                dismissedByBowlerId: 'AUS-08',
              },
            },
            bowlingStats: {},
            fallOfWickets: [],
          } satisfies CompletedInningsSummary,
        ],
      },
    ];

    const form = buildRecentForm(batter, cyclesNewestFirst);
    expect(form.matches.map((m) => m.cycleNumber)).toEqual([1, 2]);
    expect(form.totals.batting.innings).toBe(2);
    expect(form.totals.batting.runs).toBe(40);
    expect(form.totals.batting.ballsFaced).toBe(29);
    expect(form.totals.batting.dismissals).toBe(1);
    expect(form.totals.batting.notOuts).toBe(1);
    expect(form.totals.batting.average).toBe(40);
    expect(form.totals.batting.highestScore).toBe(40);
    expect(form.totals.batting.highestScoreNotOut).toBe(true);
    expect(form.matches[0]?.batting.didBat).toBe(true);
    expect(form.matches[0]?.batting.runs).toBe(0);

    const unusedForm = buildRecentForm(unused, cyclesNewestFirst);
    expect(unusedForm.totals.batting.innings).toBe(0);
    expect(unusedForm.totals.batting.highestScore).toBeNull();
    expect(unusedForm.totals.batting.strikeRate).toBeNull();
    expect(unusedForm.matches[0]?.batting.didBat).toBe(false);
    expect(unusedForm.matches[0]?.bowling.didBowl).toBe(false);
  });

  it('tracks live striker/non-striker/bowler state in thisMatch', () => {
    const striker = getPlayer('IND-01');
    const bowler = getPlayer('AUS-08');
    const state = {
      matchId: 'demo',
      cycleNumber: 3,
      status: 'in_progress',
      currentInnings: 1,
      battingTeamId: 'india',
      bowlingTeamId: 'australia',
      currentInningsState: {
        inningsNumber: 1,
        battingTeamId: 'india',
        bowlingTeamId: 'australia',
        runs: 12,
        wickets: 0,
        legalBalls: 6,
        totalDeliveries: 7,
        extras: { wides: 1, noBalls: 0, byes: 0, legByes: 0, penalties: 0, total: 1 },
        strikerId: 'IND-01',
        nonStrikerId: 'IND-02',
        nextBatterIndex: 2,
        currentBowlerId: 'AUS-08',
        lastBowlerId: null,
        freeHitPending: false,
        currentOverRuns: 0,
        currentOverDeliveries: [],
        battingStats: {
          'IND-01': {
            playerId: 'IND-01',
            runs: 11,
            ballsFaced: 6,
            fours: 2,
            sixes: 0,
            isOut: false,
            dismissalType: null,
            dismissedByBowlerId: null,
          },
        },
        bowlingStats: {
          'AUS-08': {
            playerId: 'AUS-08',
            legalBalls: 6,
            runsConceded: 12,
            wickets: 0,
            wides: 1,
            noBalls: 0,
          },
        },
        currentPartnership: { runs: 12, balls: 6, batterIds: ['IND-01', 'IND-02'] },
        fallOfWickets: [],
        target: null,
      },
      completedInnings: [],
      result: null,
    } as unknown as MatchState;

    const strikerCurrent = buildCurrentMatchRecord(striker, state, 'cycle-3');
    expect(strikerCurrent.isOnStrike).toBe(true);
    expect(strikerCurrent.isAtCrease).toBe(true);
    expect(strikerCurrent.batting.didBat).toBe(true);
    expect(strikerCurrent.batting.runs).toBe(11);

    const bowlerCurrent = buildCurrentMatchRecord(bowler, state, 'cycle-3');
    expect(bowlerCurrent.isCurrentBowler).toBe(true);
    expect(bowlerCurrent.bowling.didBowl).toBe(true);
    expect(bowlerCurrent.bowling.overs).toBe('1.0');
    expect(bowlerCurrent.bowling.economy).toBe(12);
  });
});
