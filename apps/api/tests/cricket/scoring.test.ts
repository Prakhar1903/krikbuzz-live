import { describe, expect, it } from 'vitest';
import {
  applyDelivery,
  createInitialMatchState,
  DEMO_MATCH_CONFIG,
  formatOvers,
  getDeliveryLabel,
  TEAMS,
  validateTeamRoster,
  type DeliveryOutcome,
} from '../../src/modules/cricket/index.js';

const legalRun = (runs: 0 | 1 | 2 | 3 | 4 | 6): DeliveryOutcome => ({
  kind: 'legal_runs',
  runsOffBat: runs,
  penaltyRuns: 0,
  runsRun: runs === 4 || runs === 6 ? 0 : runs,
  boundary: runs === 4 || runs === 6 ? runs : null,
  wicket: null,
});

const wide = (runsRun: 0 | 1 | 2 | 3 = 0): DeliveryOutcome => ({
  kind: 'wide',
  runsOffBat: 0,
  penaltyRuns: 1,
  runsRun,
  boundary: null,
  wicket: null,
});

describe('Initial state and rosters', () => {
  it('validates both fictional playing XIs with unique IDs, 1 keeper, and >=5 bowlers', () => {
    validateTeamRoster(TEAMS.india);
    validateTeamRoster(TEAMS.australia);

    const allIds = [...TEAMS.india.players, ...TEAMS.australia.players].map((p) => p.id);
    expect(new Set(allIds).size).toBe(22);
  });

  it('creates a valid zero-score initial match state', () => {
    const state = createInitialMatchState(DEMO_MATCH_CONFIG, 1);
    const innings = state.currentInningsState;

    expect(state.matchId).toBe('demo');
    expect(state.cycleNumber).toBe(1);
    expect(state.status).toBe('in_progress');
    expect(state.currentInnings).toBe(1);
    expect(innings.runs).toBe(0);
    expect(innings.wickets).toBe(0);
    expect(innings.legalBalls).toBe(0);
    expect(innings.freeHitPending).toBe(false);
    expect(innings.strikerId).toBe('IND-01');
    expect(innings.nonStrikerId).toBe('IND-02');
    expect(innings.strikerId).not.toBe(innings.nonStrikerId);
    expect(innings.currentBowlerId).toBe(innings.bowlingSchedule[0]);
  });
});

describe('Overs formatting and delivery labels', () => {
  it.each([
    [0, '0.0'],
    [1, '0.1'],
    [5, '0.5'],
    [6, '1.0'],
    [7, '1.1'],
    [65, '10.5'],
    [99, '16.3'],
    [119, '19.5'],
    [120, '20.0'],
  ])('formats %i legal balls as %s', (balls, expected) => {
    expect(formatOvers(balls)).toBe(expected);
  });

  it('assigns shared attempted labels across wides and no-balls before a legal ball', () => {
    let state = createInitialMatchState();
    for (let i = 0; i < 100; i += 1) {
      state = applyDelivery(state, legalRun(0)).state;
    }
    expect(formatOvers(state.currentInningsState.legalBalls)).toBe('16.4');

    const b101 = applyDelivery(state, legalRun(1));
    expect(b101.delivery.label).toBe('16.5');
    expect(b101.delivery.scoreAfter.overs).toBe('16.5');

    const b102 = applyDelivery(b101.state, wide(0));
    expect(b102.delivery.label).toBe('16.6');
    expect(b102.delivery.scoreAfter.overs).toBe('16.5');

    const b103 = applyDelivery(b102.state, {
      kind: 'no_ball',
      runsOffBat: 0,
      penaltyRuns: 1,
      runsRun: 0,
      boundary: null,
      wicket: null,
    });
    expect(b103.delivery.label).toBe('16.6');
    expect(b103.delivery.scoreAfter.overs).toBe('16.5');

    const b104 = applyDelivery(b103.state, legalRun(0));
    expect(b104.delivery.label).toBe('16.6');
    expect(b104.delivery.scoreAfter.overs).toBe('17.0');
    expect(getDeliveryLabel(101)).toEqual({ over: 16, ball: 6, label: '16.6' });
  });
});

describe('Basic scoring, immutability, and determinism', () => {
  it.each([0, 1, 2, 3, 4, 6] as const)(
    'updates team, batter, bowler, partnership, and boundary stats for %i runs',
    (runs) => {
      const initial = createInitialMatchState();
      const snapshot = structuredClone(initial);
      const result = applyDelivery(initial, legalRun(runs));

      // Input state must never mutate
      expect(initial).toEqual(snapshot);

      const inn = result.state.currentInningsState;
      const batter = inn.battingStats['IND-01']!;
      const bowler = inn.bowlingStats[result.delivery.bowlerId]!;

      expect(inn.runs).toBe(runs);
      expect(inn.legalBalls).toBe(1);
      expect(batter.runs).toBe(runs);
      expect(batter.ballsFaced).toBe(1);
      expect(batter.fours).toBe(runs === 4 ? 1 : 0);
      expect(batter.sixes).toBe(runs === 6 ? 1 : 0);
      expect(bowler.runsConceded).toBe(runs);
      expect(bowler.legalBalls).toBe(1);
      expect(inn.currentPartnership.runs).toBe(runs);
      expect(result.delivery.totalRuns).toBe(runs);
      expect(result.delivery.isLegal).toBe(true);
    },
  );

  it('produces identical outputs for identical inputs and survives JSON round-trip', () => {
    const state = createInitialMatchState();
    const outcome = legalRun(4);
    const first = applyDelivery(state, outcome);
    const second = applyDelivery(JSON.parse(JSON.stringify(state)), outcome);
    expect(first).toEqual(second);
  });
});
