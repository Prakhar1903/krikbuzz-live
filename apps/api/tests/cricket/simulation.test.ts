import { describe, expect, it } from 'vitest';
import { runBatchSimulation } from './simulation-runner.js';

describe('100-match deterministic invariant simulation', () => {
  it('completes 100 seeded matches with zero failed invariants and realistic T20 distribution', () => {
    const run1 = runBatchSimulation(100, 20261221);
    const run2 = runBatchSimulation(100, 20261221);

    expect(run1.failedInvariants).toEqual([]);
    expect(run1.invalidStates).toBe(0);
    expect(run1.totalInnings).toBe(200);
    expect(run1.winsBattingFirst + run1.winsChasing + run1.ties).toBe(100);
    // Reproducibility across runs with identical seed
    expect(run1.firstInningsAvg).toBe(run2.firstInningsAvg);
    expect(run1.totalDeliveries).toBe(run2.totalDeliveries);
    expect(run1.totalWickets).toBe(run2.totalWickets);
    // Plausible T20 first-innings average window
    expect(run1.firstInningsAvg).toBeGreaterThanOrEqual(130);
    expect(run1.firstInningsAvg).toBeLessThanOrEqual(180);
  });
});
