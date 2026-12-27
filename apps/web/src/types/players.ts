export type PlayerRole = 'batter' | 'wicketkeeper' | 'all_rounder' | 'bowler';

export type BowlingStyle =
  | 'right_arm_fast'
  | 'left_arm_fast'
  | 'right_arm_medium'
  | 'off_spin'
  | 'leg_spin';

export interface PlayerBattingSummary {
  readonly appearances: number;
  readonly innings: number;
  readonly runs: number;
  readonly ballsFaced: number;
  readonly fours: number;
  readonly sixes: number;
  readonly dismissals: number;
  readonly notOuts: number;
  readonly highestScore: number | null;
  readonly highestScoreNotOut: boolean;
  readonly strikeRate: number | null;
  readonly average: number | null;
}

export interface PlayerBestBowlingFigures {
  readonly wickets: number;
  readonly runsConceded: number;
  readonly label: string;
}

export interface PlayerBowlingSummary {
  readonly appearances: number;
  readonly innings: number;
  readonly legalBalls: number;
  readonly overs: string;
  readonly runsConceded: number;
  readonly wickets: number;
  readonly wides: number;
  readonly noBalls: number;
  readonly economy: number | null;
  readonly bestFigures: PlayerBestBowlingFigures | null;
}

export interface PlayerInningsBattingRecord {
  readonly didBat: boolean;
  readonly runs: number;
  readonly ballsFaced: number;
  readonly fours: number;
  readonly sixes: number;
  readonly isOut: boolean;
  readonly dismissalType: string | null;
  readonly dismissedByBowlerId: string | null;
  readonly dismissedByBowlerName: string | null;
  readonly strikeRate: number | null;
}

export interface PlayerInningsBowlingRecord {
  readonly didBowl: boolean;
  readonly legalBalls: number;
  readonly overs: string;
  readonly runsConceded: number;
  readonly wickets: number;
  readonly wides: number;
  readonly noBalls: number;
  readonly economy: number | null;
}

export interface PlayerMatchHistoryRow {
  readonly cycleId: string;
  readonly cycleNumber: number;
  readonly endedAt: string | null;
  readonly opponentTeamId: 'india' | 'australia';
  readonly opponentTeamName: string;
  readonly resultDescription: string | null;
  readonly inningsNumber: 1 | 2 | null;
  readonly batting: PlayerInningsBattingRecord;
  readonly bowling: PlayerInningsBowlingRecord;
}

export interface PlayerCurrentMatchRecord {
  readonly cycleId: string | null;
  readonly cycleNumber: number | null;
  readonly inningsNumber: 1 | 2 | null;
  readonly opponentTeamId: 'india' | 'australia';
  readonly opponentTeamName: string;
  readonly isOnStrike: boolean;
  readonly isAtCrease: boolean;
  readonly isCurrentBowler: boolean;
  readonly batting: PlayerInningsBattingRecord;
  readonly bowling: PlayerInningsBowlingRecord;
}

export interface PlayerProfileResponse {
  readonly match: {
    readonly id: string;
    readonly format: string;
    readonly status: string;
    readonly cycleId: string | null;
    readonly cycleNumber: number | null;
    readonly asOfSeq: number;
    readonly simulated: true;
  };
  readonly player: {
    readonly id: string;
    readonly name: string;
    readonly teamId: 'india' | 'australia';
    readonly teamName: string;
    readonly battingOrder: number;
    readonly role: PlayerRole;
    readonly canBowl: boolean;
    readonly bowlingStyle: BowlingStyle | null;
  };
  readonly scope: {
    readonly requestedLimit: number;
    readonly completedCyclesSampled: number;
  };
  readonly thisMatch: PlayerCurrentMatchRecord | null;
  readonly recentForm: {
    readonly matches: readonly PlayerMatchHistoryRow[];
    readonly totals: {
      readonly batting: PlayerBattingSummary;
      readonly bowling: PlayerBowlingSummary;
    };
  };
}

export interface PlayerRosterOption {
  readonly id: string;
  readonly name: string;
  readonly teamName: string;
}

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
