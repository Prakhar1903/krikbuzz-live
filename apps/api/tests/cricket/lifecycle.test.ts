import { describe, expect, it } from 'vitest';
import {
  applyDelivery,
  createInitialMatchState,
  createNextCycleState,
  type DeliveryOutcome,
  type MatchState,
} from '../../src/modules/cricket/index.js';

const legal = (runs: 0 | 1 | 2 | 3 | 4 | 6): DeliveryOutcome => ({
  kind: 'legal_runs',
  runsOffBat: runs,
  penaltyRuns: 0,
  runsRun: runs === 4 || runs === 6 ? 0 : runs,
  boundary: runs === 4 || runs === 6 ? runs : null,
  wicket: null,
});

function playFirstInnings(runsPerBall: 0 | 1 | 2 | 3 | 4 | 6): MatchState {
  let state = createInitialMatchState();
  for (let i = 0; i < 120; i += 1) {
    state = applyDelivery(state, legal(runsPerBall)).state;
  }
  return state;
}

describe('Match lifecycle and results', () => {
  it('transitions after 120 legal balls, calculates target, preserves first-innings scorecard', () => {
    let state = createInitialMatchState();
    for (let i = 0; i < 119; i += 1) {
      state = applyDelivery(state, legal(1)).state;
    }
    const last = applyDelivery(state, legal(4));

    expect(last.delivery.scoreAfter).toEqual({
      runs: 123,
      wickets: 0,
      legalBalls: 120,
      overs: '20.0',
    });
    expect(last.events.map((e) => e.type)).toEqual([
      'over_completed',
      'innings_completed',
      'innings_started',
    ]);
    expect(last.state.currentInnings).toBe(2);
    expect(last.state.battingTeamId).toBe('australia');
    expect(last.state.currentInningsState.runs).toBe(0);
    expect(last.state.currentInningsState.target).toBe(124);
    expect(last.state.completedInnings[0]?.runs).toBe(123);
  });

  it('supports chasing win through single, boundary, wide, no-ball, bye, and leg-bye', () => {
    const scenarios: Array<{ label: string; finalBall: DeliveryOutcome }> = [
      { label: 'single', finalBall: legal(1) },
      { label: 'boundary', finalBall: legal(4) },
      {
        label: 'wide',
        finalBall: { kind: 'wide', runsOffBat: 0, penaltyRuns: 1, runsRun: 0, boundary: null, wicket: null },
      },
      {
        label: 'no-ball',
        finalBall: {
          kind: 'no_ball',
          runsOffBat: 0,
          penaltyRuns: 1,
          runsRun: 0,
          boundary: null,
          wicket: null,
        },
      },
      {
        label: 'bye',
        finalBall: { kind: 'bye', runsOffBat: 0, penaltyRuns: 0, runsRun: 1, boundary: null, wicket: null },
      },
      {
        label: 'leg-bye',
        finalBall: {
          kind: 'leg_bye',
          runsOffBat: 0,
          penaltyRuns: 0,
          runsRun: 1,
          boundary: null,
          wicket: null,
        },
      },
    ];

    for (const { finalBall } of scenarios) {
      let state = createInitialMatchState();
      // 10 wickets in innings 1 with 0 runs -> target = 1
      for (let i = 0; i < 10; i += 1) {
        state = applyDelivery(state, {
          kind: 'wicket',
          runsOffBat: 0,
          penaltyRuns: 0,
          runsRun: 0,
          boundary: null,
          wicket: { type: 'bowled' },
        }).state;
      }
      const win = applyDelivery(state, finalBall);
      expect(win.state.status).toBe('completed');
      expect(win.matchCompleted).toMatchObject({
        outcome: 'win',
        winnerTeamId: 'australia',
        marginType: 'wickets',
        margin: 10,
      });
      expect(() => applyDelivery(win.state, legal(0))).toThrow(/completed match/i);
    }
  });

  it('computes defending team win by runs and tie accurately', () => {
    // Defending win: India 120, Australia 0 after 120 balls
    let defendState = playFirstInnings(1);
    for (let i = 0; i < 120; i += 1) {
      defendState = applyDelivery(defendState, legal(0)).state;
    }
    expect(defendState.status).toBe('completed');
    expect(defendState.result).toEqual({
      outcome: 'win',
      winnerTeamId: 'india',
      loserTeamId: 'australia',
      marginType: 'runs',
      margin: 120,
      description: 'India won by 120 runs',
    });

    // Tie: India 120, Australia 120
    let tieState = playFirstInnings(1);
    for (let i = 0; i < 120; i += 1) {
      tieState = applyDelivery(tieState, legal(1)).state;
    }
    expect(tieState.status).toBe('completed');
    expect(tieState.result).toEqual({
      outcome: 'tie',
      winnerTeamId: null,
      loserTeamId: null,
      marginType: null,
      margin: null,
      description: 'Match tied',
    });

    // Next cycle initialization preserves matchId and increments cycleNumber
    const nextCycle = createNextCycleState(tieState);
    expect(nextCycle.matchId).toBe('demo');
    expect(nextCycle.cycleNumber).toBe(2);
    expect(nextCycle.status).toBe('in_progress');
    expect(nextCycle.currentInningsState.runs).toBe(0);
  });
});

describe('Winning runs', () => {
  const tied = playFirstInnings(0);

  it('stops running at the target but credits a full winning six', () => {
    const win = applyDelivery(tied, legal(3));
    const innings = win.state.currentInningsState;
    expect(win.delivery).toMatchObject({ runsRun: 1, runsOffBat: 1, totalRuns: 1 });
    expect(innings.runs).toBe(1);
    expect(innings.battingStats[win.delivery.batterId]?.runs).toBe(1);
    expect(innings.bowlingStats[win.delivery.bowlerId]?.runsConceded).toBe(1);
    expect(applyDelivery(tied, legal(6)).delivery.totalRuns).toBe(6);
  });

  it.each([
    { kind: 'wide', runsRun: 2, runsOffBat: 0, boundary: null },
    { kind: 'no_ball', runsRun: 0, runsOffBat: 6, boundary: 6 },
  ] as const)('ends the chase on the $kind penalty alone', (extra) => {
    const win = applyDelivery(tied, { ...extra, penaltyRuns: 1, wicket: null });
    expect(win.delivery).toMatchObject({
      totalRuns: 1, extras: 1, runsRun: 0, runsOffBat: 0, boundary: null, isLegal: false,
    });
    expect(win.state.currentInningsState.battingStats[win.delivery.batterId]?.sixes).toBe(0);
  });

  it('credits a no-ball six when the penalty alone is insufficient', () => {
    let state = applyDelivery(createInitialMatchState(), legal(1)).state;
    for (let i = 1; i < 120; i++) state = applyDelivery(state, legal(0)).state;
    const win = applyDelivery(state, {
      kind: 'no_ball', runsOffBat: 6, penaltyRuns: 1, runsRun: 0, boundary: 6, wicket: null,
    });
    expect(win.delivery.totalRuns).toBe(7);
  });
});
