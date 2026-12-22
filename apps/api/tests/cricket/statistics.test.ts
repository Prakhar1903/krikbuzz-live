import { describe, expect, it } from 'vitest';
import {
  applyDelivery,
  calculateBallsRemaining,
  calculateRequiredRunRate,
  calculateRequiredRuns,
  calculateRunRate,
  calculateStrikeRate,
  createInitialMatchState,
  getInningsReconciliationErrors,
} from '../../src/modules/cricket/index.js';

describe('Statistics and reconciliation', () => {
  it('handles zero denominators safely without NaN or Infinity', () => {
    expect(calculateStrikeRate(0, 0)).toBe(0);
    expect(calculateRunRate(0, 0)).toBe(0);
    expect(calculateRequiredRuns(null, 50)).toBeNull();
    expect(calculateRequiredRuns(150, 160)).toBe(0);
    expect(calculateBallsRemaining(125)).toBe(0);
    expect(calculateRequiredRunRate(null, 0, 0)).toBeNull();
    expect(calculateRequiredRunRate(100, 100, 60)).toBe(0);
    expect(calculateRequiredRunRate(100, 90, 120)).toBeNull();
  });

  it('computes accurate strike rate, CRR, and RRR', () => {
    expect(calculateStrikeRate(45, 30)).toBe(150);
    expect(calculateRunRate(90, 60)).toBe(9);
    expect(calculateRequiredRunRate(181, 121, 60)).toBe(6);
  });

  it('reconciles batting runs, bowler runs, extras, wickets, and FOW cleanly', () => {
    let state = createInitialMatchState();
    state = applyDelivery(state, {
      kind: 'wide',
      runsOffBat: 0,
      penaltyRuns: 1,
      runsRun: 1,
      boundary: null,
      wicket: null,
    }).state;
    state = applyDelivery(state, {
      kind: 'no_ball',
      runsOffBat: 4,
      penaltyRuns: 1,
      runsRun: 0,
      boundary: 4,
      wicket: null,
    }).state;
    state = applyDelivery(state, {
      kind: 'bye',
      runsOffBat: 0,
      penaltyRuns: 0,
      runsRun: 2,
      boundary: null,
      wicket: null,
    }).state;
    state = applyDelivery(state, {
      kind: 'wicket',
      runsOffBat: 0,
      penaltyRuns: 0,
      runsRun: 0,
      boundary: null,
      wicket: { type: 'lbw' },
    }).state;

    expect(getInningsReconciliationErrors(state.currentInningsState)).toEqual([]);
  });
});
