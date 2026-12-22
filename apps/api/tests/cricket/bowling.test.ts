import { describe, expect, it } from 'vitest';
import {
  calculateEconomy,
  createBowlingSchedule,
  validateBowlingSchedule,
} from '../../src/modules/cricket/index.js';

describe('Bowling allocation and economy', () => {
  it.each([1, 2, 3, 4, 5])('builds valid 20-over schedule for cycle %i', (cycle) => {
    const ind = createBowlingSchedule('india', cycle);
    const aus = createBowlingSchedule('australia', cycle);

    expect(() => validateBowlingSchedule('india', ind)).not.toThrow();
    expect(() => validateBowlingSchedule('australia', aus)).not.toThrow();

    const indCounts = new Map<string, number>();
    for (const id of ind) indCounts.set(id, (indCounts.get(id) ?? 0) + 1);
    expect(indCounts.size).toBe(5);
    for (const count of indCounts.values()) expect(count).toBe(4);
  });

  it('rejects consecutive overs by the same bowler', () => {
    const bad = Array.from({ length: 20 }, (_, i) => (i < 2 ? 'IND-08' : i % 2 === 0 ? 'IND-09' : 'IND-10'));
    expect(() => validateBowlingSchedule('india', bad)).toThrow(/consecutive/i);
  });

  it('calculates economy accurately including zero-ball safety', () => {
    expect(calculateEconomy(10, 0)).toBe(0);
    expect(calculateEconomy(32, 24)).toBe(8);
    expect(calculateEconomy(9, 6)).toBe(9);
  });
});
