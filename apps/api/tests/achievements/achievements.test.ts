import { describe, expect, it } from 'vitest';
import {
  deriveFanAchievements,
  type PredictionProgressRow,
} from '../../src/modules/achievements/achievements.js';

function row(
  overrides: Partial<PredictionProgressRow> & Pick<PredictionProgressRow, 'id' | 'over_number'>,
): PredictionProgressRow {
  return {
    cycle_number: 1,
    innings: 1,
    status: 'settled',
    points_awarded: 0,
    settled_at: '2026-12-26T10:00:00.000Z',
    ...overrides,
  };
}

describe('Fan achievements and prediction streaks (10.4)', () => {
  it('handles empty prediction history cleanly', () => {
    const summary = deriveFanAchievements('demo', []);
    expect(summary.totalAttempts).toBe(0);
    expect(summary.currentStreak).toBe(0);
    expect(summary.bestStreak).toBe(0);
    expect(summary.achievements.every((a) => !a.earned)).toBe(true);
  });

  it('keeps pending and void picks neutral while adjacent and missed picks reset streak', () => {
    const rows: PredictionProgressRow[] = [
      row({ id: 'a1', over_number: 1, points_awarded: 10, settled_at: '2026-12-26T10:01:00.000Z' }),
      row({ id: 'a2', over_number: 2, status: 'void', points_awarded: null, settled_at: '2026-12-26T10:02:00.000Z' }),
      row({ id: 'a3', over_number: 3, points_awarded: 10, settled_at: '2026-12-26T10:03:00.000Z' }),
      row({ id: 'a4', over_number: 4, status: 'pending', points_awarded: null, settled_at: null }),
      row({ id: 'a5', over_number: 5, points_awarded: 10, settled_at: '2026-12-26T10:05:00.000Z' }),
      row({ id: 'a6', over_number: 6, points_awarded: 3, settled_at: '2026-12-26T10:06:00.000Z' }),
      row({ id: 'a7', over_number: 7, points_awarded: 10, settled_at: '2026-12-26T10:07:00.000Z' }),
    ];

    const summary = deriveFanAchievements('demo', rows);
    expect(summary.settledCount).toBe(5);
    expect(summary.exactCount).toBe(4);
    expect(summary.adjacentCount).toBe(1);
    expect(summary.voidCount).toBe(1);
    expect(summary.pendingCount).toBe(1);
    expect(summary.bestStreak).toBe(3);
    expect(summary.currentStreak).toBe(1);

    const byId = Object.fromEntries(summary.achievements.map((a) => [a.id, a]));
    expect(byId.first_call?.earned).toBe(true);
    expect(byId.on_target?.earned).toBe(true);
    expect(byId.hat_trick?.earned).toBe(true);
    expect(byId.hat_trick?.earnedAt).toBe('2026-12-26T10:05:00.000Z');
    expect(byId.perfect_ten?.earned).toBe(false);
    expect(byId.perfect_ten?.progress).toBe(4);
  });

  it('orders predictions across innings and cycles and unlocks Perfect ten', () => {
    const rows: PredictionProgressRow[] = Array.from({ length: 10 }, (_, idx) =>
      row({
        id: `p-${String(idx).padStart(2, '0')}`,
        cycle_number: idx < 5 ? 1 : 2,
        innings: idx % 2 === 0 ? 1 : 2,
        over_number: idx,
        points_awarded: 10,
        settled_at: `2026-12-26T10:${String(idx).padStart(2, '0')}:00.000Z`,
      }),
    ).reverse();

    const summary = deriveFanAchievements('demo', rows);
    expect(summary.exactCount).toBe(10);
    expect(summary.bestStreak).toBe(10);
    expect(summary.currentStreak).toBe(10);
    expect(summary.achievements.every((a) => a.earned)).toBe(true);
  });
});
