import { describe, expect, it } from 'vitest';
import { applyDelivery, createInitialMatchState } from '../../src/modules/cricket/index.js';

describe('Extras and free-hit rules', () => {
  it.each([
    [0, 1, 'IND-01'],
    [1, 2, 'IND-02'],
    [2, 3, 'IND-01'],
    [3, 4, 'IND-02'],
  ] as const)('wide + %i completed runs adds %i total and rotates strike correctly', (runsRun, total, expectedStriker) => {
    const res = applyDelivery(createInitialMatchState(), {
      kind: 'wide',
      runsOffBat: 0,
      penaltyRuns: 1,
      runsRun,
      boundary: null,
      wicket: null,
    });
    const inn = res.state.currentInningsState;
    expect(inn.runs).toBe(total);
    expect(inn.extras.wides).toBe(total);
    expect(inn.legalBalls).toBe(0);
    expect(inn.battingStats['IND-01']!.runs).toBe(0);
    expect(inn.battingStats['IND-01']!.ballsFaced).toBe(0);
    expect(inn.bowlingStats[res.delivery.bowlerId]!.runsConceded).toBe(total);
    expect(inn.bowlingStats[res.delivery.bowlerId]!.wides).toBe(1);
    expect(inn.strikerId).toBe(expectedStriker);
  });

  it.each([
    [0, 0, null, 1, 'IND-01'],
    [1, 1, null, 2, 'IND-02'],
    [4, 0, 4, 5, 'IND-01'],
    [6, 0, 6, 7, 'IND-01'],
  ] as const)('no-ball with %i bat runs grants free hit and updates stats', (runsOffBat, runsRun, boundary, total, expectedStriker) => {
    const res = applyDelivery(createInitialMatchState(), {
      kind: 'no_ball',
      runsOffBat,
      penaltyRuns: 1,
      runsRun,
      boundary,
      wicket: null,
    });
    const inn = res.state.currentInningsState;
    expect(inn.runs).toBe(total);
    expect(inn.extras.noBalls).toBe(1);
    expect(inn.legalBalls).toBe(0);
    expect(inn.freeHitPending).toBe(true);
    expect(inn.battingStats['IND-01']!.runs).toBe(runsOffBat);
    expect(inn.battingStats['IND-01']!.ballsFaced).toBe(1);
    expect(inn.bowlingStats[res.delivery.bowlerId]!.runsConceded).toBe(total);
    expect(inn.strikerId).toBe(expectedStriker);
  });

  it('scores byes and leg-byes without charging the bowler runs conceded', () => {
    const afterBye = applyDelivery(createInitialMatchState(), {
      kind: 'bye',
      runsOffBat: 0,
      penaltyRuns: 0,
      runsRun: 1,
      boundary: null,
      wicket: null,
    });
    expect(afterBye.state.currentInningsState.runs).toBe(1);
    expect(afterBye.state.currentInningsState.extras.byes).toBe(1);
    expect(afterBye.state.currentInningsState.legalBalls).toBe(1);
    expect(afterBye.state.currentInningsState.bowlingStats[afterBye.delivery.bowlerId]!.runsConceded).toBe(0);
    expect(afterBye.state.currentInningsState.strikerId).toBe('IND-02');

    const afterLegBye = applyDelivery(afterBye.state, {
      kind: 'leg_bye',
      runsOffBat: 0,
      penaltyRuns: 0,
      runsRun: 0,
      boundary: 4,
      wicket: null,
    });
    expect(afterLegBye.state.currentInningsState.runs).toBe(5);
    expect(afterLegBye.state.currentInningsState.extras.legByes).toBe(4);
    expect(afterLegBye.state.currentInningsState.legalBalls).toBe(2);
    expect(
      afterLegBye.state.currentInningsState.bowlingStats[afterLegBye.delivery.bowlerId]!.runsConceded,
    ).toBe(0);
    expect(afterLegBye.state.currentInningsState.strikerId).toBe('IND-02');
  });

  it('preserves free hit across wides and consecutive no-balls, consumes on legal ball, and rejects ordinary wicket', () => {
    const nb1 = applyDelivery(createInitialMatchState(), {
      kind: 'no_ball',
      runsOffBat: 0,
      penaltyRuns: 1,
      runsRun: 0,
      boundary: null,
      wicket: null,
    });
    expect(nb1.state.currentInningsState.freeHitPending).toBe(true);

    const wd = applyDelivery(nb1.state, {
      kind: 'wide',
      runsOffBat: 0,
      penaltyRuns: 1,
      runsRun: 0,
      boundary: null,
      wicket: null,
    });
    expect(wd.state.currentInningsState.freeHitPending).toBe(true);

    const nb2 = applyDelivery(wd.state, {
      kind: 'no_ball',
      runsOffBat: 4,
      penaltyRuns: 1,
      runsRun: 0,
      boundary: 4,
      wicket: null,
    });
    expect(nb2.state.currentInningsState.freeHitPending).toBe(true);

    expect(() =>
      applyDelivery(nb2.state, {
        kind: 'wicket',
        runsOffBat: 0,
        penaltyRuns: 0,
        runsRun: 0,
        boundary: null,
        wicket: { type: 'bowled' },
      }),
    ).toThrow(/free hit/i);

    const legal = applyDelivery(nb2.state, {
      kind: 'legal_runs',
      runsOffBat: 6,
      penaltyRuns: 0,
      runsRun: 0,
      boundary: 6,
      wicket: null,
    });
    expect(legal.delivery.isFreeHit).toBe(true);
    expect(legal.state.currentInningsState.freeHitPending).toBe(false);
  });

  it('rejects unsupported combined no-ball extras', () => {
    expect(() =>
      applyDelivery(createInitialMatchState(), {
        kind: 'no_ball',
        runsOffBat: 0,
        penaltyRuns: 1,
        runsRun: 2,
        boundary: null,
        wicket: null,
      }),
    ).toThrow(/Unsupported combined no-ball/i);
  });
});

it.each(['bye', 'leg_bye'] as const)('credits a %s boundary only to extras', (kind) => {
  const state = createInitialMatchState();
  const outcome = { kind, runsOffBat: 0, penaltyRuns: 0, runsRun: 0, boundary: 4, wicket: null } as const;
  const win = applyDelivery(state, outcome);
  const innings = win.state.currentInningsState;
  expect(win.delivery).toMatchObject({ boundary: 4, runsRun: 0, extras: 4, totalRuns: 4 });
  expect(innings.battingStats[win.delivery.batterId]).toMatchObject({ fours: 0, runs: 0 });
  expect(innings.bowlingStats[win.delivery.bowlerId]?.runsConceded).toBe(0);
  expect(innings.strikerId).toBe(win.delivery.batterId);
  expect(() => applyDelivery(state, { ...outcome, runsRun: 4 })).toThrow(/runsRun=0/);
});
