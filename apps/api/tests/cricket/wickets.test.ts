import { describe, expect, it } from 'vitest';
import { applyDelivery, createInitialMatchState, type DeliveryOutcome } from '../../src/modules/cricket/index.js';

const wicket = (type: 'bowled' | 'caught' | 'lbw' = 'bowled'): DeliveryOutcome => ({
  kind: 'wicket',
  runsOffBat: 0,
  penaltyRuns: 0,
  runsRun: 0,
  boundary: null,
  wicket: { type },
});

describe('Wickets and innings termination', () => {
  it('replaces dismissed striker, credits bowler, records FOW, and resets partnership', () => {
    let state = createInitialMatchState();
    state = applyDelivery(state, {
      kind: 'legal_runs',
      runsOffBat: 4,
      penaltyRuns: 0,
      runsRun: 0,
      boundary: 4,
      wicket: null,
    }).state;

    const bowlerId = state.currentInningsState.currentBowlerId;
    const res = applyDelivery(state, wicket('caught'));
    const inn = res.state.currentInningsState;

    expect(inn.wickets).toBe(1);
    expect(inn.battingStats['IND-01']!.isOut).toBe(true);
    expect(inn.battingStats['IND-01']!.dismissalType).toBe('caught');
    expect(inn.battingStats['IND-01']!.dismissedByBowlerId).toBe(bowlerId);
    expect(inn.bowlingStats[bowlerId]!.wickets).toBe(1);
    expect(inn.strikerId).toBe('IND-03');
    expect(inn.nonStrikerId).toBe('IND-02');
    expect(inn.currentPartnership).toEqual({
      batterIds: ['IND-03', 'IND-02'],
      runs: 0,
      balls: 0,
    });
    expect(inn.fallOfWickets).toHaveLength(1);
    expect(inn.fallOfWickets[0]).toMatchObject({
      wicketNumber: 1,
      runs: 4,
      overs: '0.2',
      dismissedBatterId: 'IND-01',
      wicketType: 'caught',
    });
  });

  it('ends innings on 10th wicket without introducing a 12th batter or duplicating players', () => {
    let state = createInitialMatchState();
    let lastResult = applyDelivery(state, wicket('bowled'));
    state = lastResult.state;

    for (let i = 1; i < 10; i += 1) {
      expect(state.currentInningsState.strikerId).not.toBe(state.currentInningsState.nonStrikerId);
      lastResult = applyDelivery(state, wicket('lbw'));
      state = lastResult.state;
    }

    expect(lastResult.inningsCompleted?.endReason).toBe('all_out');
    expect(lastResult.inningsCompleted?.wickets).toBe(10);
    expect(state.currentInnings).toBe(2);
    expect(state.currentInningsState.target).toBe(1);
  });
});
