export type AchievementId = 'first_call' | 'on_target' | 'hat_trick' | 'perfect_ten';

export interface FanAchievement {
  readonly id: AchievementId;
  readonly title: string;
  readonly criteria: string;
  readonly target: number;
  readonly progress: number;
  readonly earned: boolean;
  readonly earnedAt: string | null;
}

export interface FanAchievementSummary {
  readonly matchId: string;
  readonly totalAttempts: number;
  readonly settledCount: number;
  readonly exactCount: number;
  readonly adjacentCount: number;
  readonly missedCount: number;
  readonly voidCount: number;
  readonly pendingCount: number;
  readonly currentStreak: number;
  readonly bestStreak: number;
  readonly streakExplanation: string;
  readonly achievements: readonly FanAchievement[];
}

export interface PredictionProgressRow {
  readonly id: string;
  readonly cycle_number: number;
  readonly innings: number;
  readonly over_number: number;
  readonly status: 'pending' | 'settled' | 'void';
  readonly points_awarded: number | null;
  readonly settled_at: Date | string | null;
}

function toIsoOrNull(value: Date | string | null): string | null {
  if (!value) return null;
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

/**
 * Pure derivation of prediction streaks and earned milestones from ordered rows.
 * Ordering: cycle_number ASC, innings ASC, over_number ASC, id ASC.
 * Semantics:
 * - settled with points_awarded === 10 (exact): extends current streak
 * - settled with points_awarded === 3 (adjacent) or 0 (missed): resets current streak to 0
 * - pending / void: neutral (does not increment or reset streak)
 */
export function deriveFanAchievements(
  matchId: string,
  rows: readonly PredictionProgressRow[],
): FanAchievementSummary {
  const ordered = [...rows].sort((a, b) => {
    if (a.cycle_number !== b.cycle_number) return a.cycle_number - b.cycle_number;
    if (a.innings !== b.innings) return a.innings - b.innings;
    if (a.over_number !== b.over_number) return a.over_number - b.over_number;
    return a.id.localeCompare(b.id);
  });

  let settledCount = 0;
  let exactCount = 0;
  let adjacentCount = 0;
  let missedCount = 0;
  let voidCount = 0;
  let pendingCount = 0;

  let currentStreak = 0;
  let bestStreak = 0;

  let firstCallAt: string | null = null;
  let onTargetAt: string | null = null;
  let hatTrickAt: string | null = null;
  let perfectTenAt: string | null = null;

  for (const row of ordered) {
    if (row.status === 'pending') {
      pendingCount += 1;
      continue;
    }
    if (row.status === 'void') {
      voidCount += 1;
      continue;
    }

    settledCount += 1;
    const settledAt = toIsoOrNull(row.settled_at);
    if (firstCallAt === null && settledAt !== null) {
      firstCallAt = settledAt;
    }

    if (row.points_awarded === 10) {
      exactCount += 1;
      currentStreak += 1;
      if (currentStreak > bestStreak) {
        bestStreak = currentStreak;
      }
      if (onTargetAt === null && settledAt !== null) {
        onTargetAt = settledAt;
      }
      if (currentStreak >= 3 && hatTrickAt === null && settledAt !== null) {
        hatTrickAt = settledAt;
      }
      if (exactCount >= 10 && perfectTenAt === null && settledAt !== null) {
        perfectTenAt = settledAt;
      }
    } else if (row.points_awarded === 3) {
      adjacentCount += 1;
      currentStreak = 0;
    } else {
      missedCount += 1;
      currentStreak = 0;
    }
  }

  const achievements: FanAchievement[] = [
    {
      id: 'first_call',
      title: 'First call',
      criteria: 'Complete 1 settled prediction.',
      target: 1,
      progress: Math.min(1, settledCount),
      earned: settledCount >= 1,
      earnedAt: settledCount >= 1 ? firstCallAt : null,
    },
    {
      id: 'on_target',
      title: 'On target',
      criteria: 'Land 1 exact run-bucket prediction.',
      target: 1,
      progress: Math.min(1, exactCount),
      earned: exactCount >= 1,
      earnedAt: exactCount >= 1 ? onTargetAt : null,
    },
    {
      id: 'hat_trick',
      title: 'Hat-trick',
      criteria: 'Hit 3 consecutive exact settled picks.',
      target: 3,
      progress: Math.min(3, bestStreak),
      earned: bestStreak >= 3,
      earnedAt: bestStreak >= 3 ? hatTrickAt : null,
    },
    {
      id: 'perfect_ten',
      title: 'Perfect ten',
      criteria: 'Reach 10 lifetime exact predictions.',
      target: 10,
      progress: Math.min(10, exactCount),
      earned: exactCount >= 10,
      earnedAt: exactCount >= 10 ? perfectTenAt : null,
    },
  ];

  return {
    matchId,
    totalAttempts: ordered.length,
    settledCount,
    exactCount,
    adjacentCount,
    missedCount,
    voidCount,
    pendingCount,
    currentStreak,
    bestStreak,
    streakExplanation:
      'Consecutive exact submitted picks. Adjacent and missed picks reset the streak; pending, void, and skipped overs are neutral.',
    achievements,
  };
}
