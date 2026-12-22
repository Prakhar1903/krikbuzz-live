import { describe, expect, it } from 'vitest';
import {
  applyDelivery,
  createInitialMatchState,
  type DeliveryOutcome,
} from '../../src/modules/cricket/index.js';

const run = (r: 0 | 1 | 2 | 3 | 4 | 6): DeliveryOutcome => ({
  kind: 'legal_runs',
  runsOffBat: r,
  penaltyRuns: 0,
  runsRun: r === 4 || r === 6 ? 0 : r,
  boundary: r === 4 || r === 6 ? r : null,
  wicket: null,
});

describe('Strike rotation', () => {
  it('rotates on odd physical runs and preserves on even/boundary runs mid-over', () => {
    let state = createInitialMatchState();
    state = applyDelivery(state, run(1)).state;
    expect(state.currentInningsState.strikerId).toBe('IND-02');

    state = applyDelivery(state, run(2)).state;
    expect(state.currentInningsState.strikerId).toBe('IND-02');

    state = applyDelivery(state, run(3)).state;
    expect(state.currentInningsState.strikerId).toBe('IND-01');

    state = applyDelivery(state, run(4)).state;
    expect(state.currentInningsState.strikerId).toBe('IND-01');

    state = applyDelivery(state, run(6)).state;
    expect(state.currentInningsState.strikerId).toBe('IND-01');
  });

  it('swaps ends on dot at end of over, and keeps same striker on single at end of over', () => {
    // Dot on 6th legal ball -> IND-02 faces over 2
    let s1 = createInitialMatchState();
    for (let i = 0; i < 6; i += 1) {
      s1 = applyDelivery(s1, run(0)).state;
    }
    expect(s1.currentInningsState.strikerId).toBe('IND-02');
    expect(s1.currentInningsState.legalBalls).toBe(6);

    // Single on 6th legal ball -> rotates once for run, once for end-of-over -> IND-01 faces over 2
    let s2 = createInitialMatchState();
    for (let i = 0; i < 5; i += 1) {
      s2 = applyDelivery(s2, run(0)).state;
    }
    const last = applyDelivery(s2, run(1));
    expect(last.events.some((e) => e.type === 'over_completed')).toBe(true);
    expect(last.state.currentInningsState.strikerId).toBe('IND-01');
  });

  it('handles illegal deliveries before 6th ball without ending the over', () => {
    let state = createInitialMatchState();
    for (let i = 0; i < 5; i += 1) {
      state = applyDelivery(state, run(0)).state;
    }
    const wd = applyDelivery(state, {
      kind: 'wide',
      runsOffBat: 0,
      penaltyRuns: 1,
      runsRun: 0,
      boundary: null,
      wicket: null,
    });
    expect(wd.events.some((e) => e.type === 'over_completed')).toBe(false);
    expect(wd.state.currentInningsState.currentBowlerId).toBe(state.currentInningsState.currentBowlerId);
    expect(wd.state.currentInningsState.legalBalls).toBe(5);
  });

  it('handles wicket on the 6th legal ball by swapping incoming batter to non-striker', () => {
    let state = createInitialMatchState();
    for (let i = 0; i < 5; i += 1) {
      state = applyDelivery(state, run(0)).state;
    }
    const out = applyDelivery(state, {
      kind: 'wicket',
      runsOffBat: 0,
      penaltyRuns: 0,
      runsRun: 0,
      boundary: null,
      wicket: { type: 'caught' },
    });
    // Incoming batter IND-03 replaces IND-01, then end-of-over swap puts IND-02 on strike.
    expect(out.state.currentInningsState.strikerId).toBe('IND-02');
    expect(out.state.currentInningsState.nonStrikerId).toBe('IND-03');
  });
});
