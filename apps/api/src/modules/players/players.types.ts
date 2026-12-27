import type { MatchFormat, MatchStatus } from '@krikbuzz/shared';
import type { BowlingStyle, PlayerRole, TeamId, WicketType } from '../cricket/types.js';

export type PlayerMatchScope = 'this_match' | 'recent_form';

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
  /** Unrounded strike rate (runs * 100 / ballsFaced), null when ballsFaced === 0. */
  readonly strikeRate: number | null;
  /** Unrounded batting average (runs / dismissals), null when dismissals === 0. */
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
  /** Unrounded economy (runsConceded * 6 / legalBalls), null when legalBalls === 0. */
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
  readonly dismissalType: WicketType | null;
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
  readonly opponentTeamId: TeamId;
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
  readonly opponentTeamId: TeamId;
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
    readonly format: MatchFormat;
    readonly status: MatchStatus;
    readonly cycleId: string | null;
    readonly cycleNumber: number | null;
    readonly asOfSeq: number;
    readonly simulated: true;
  };
  readonly player: {
    readonly id: string;
    readonly name: string;
    readonly teamId: TeamId;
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
    /** Ordered chronologically (oldest completed cycle first) for charting. */
    readonly matches: readonly PlayerMatchHistoryRow[];
    readonly totals: {
      readonly batting: PlayerBattingSummary;
      readonly bowling: PlayerBowlingSummary;
    };
  };
}
