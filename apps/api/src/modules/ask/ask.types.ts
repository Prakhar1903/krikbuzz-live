import type { TeamId } from '../cricket/types.js';

export const ASK_INTENTS = [
  // A. Current Match Status
  'CURRENT_SCORE',
  'MATCH_SITUATION',
  'WHO_IS_BATTING',
  'WHO_IS_ON_STRIKE',
  'WHO_IS_NON_STRIKER',
  'WHO_IS_BOWLING',
  'WICKETS_FALLEN',
  'OVERS_COMPLETED',
  'BALLS_REMAINING',
  'CURRENT_RUN_RATE',
  'TARGET_RUNS',
  'RUNS_REQUIRED',
  'REQUIRED_RUN_RATE',
  'MATCH_WINNER',
  'CURRENT_INNINGS',
  // B. Batting Statistics
  'TOP_SCORER',
  'BATTER_RUNS',
  'BATTER_BALLS',
  'BATTER_STRIKE_RATE',
  'BATTER_DISMISSAL',
  'BATTER_STATS',
  'MOST_FOURS',
  'MOST_SIXES',
  'HIGHEST_STRIKE_RATE',
  'RECENT_DISMISSAL',
  'FIFTY_SCORERS',
  'HUNDRED_SCORERS',
  // C. Bowling Statistics
  'MOST_WICKETS',
  'BOWLER_WICKETS',
  'BOWLER_RUNS',
  'BOWLER_OVERS',
  'BOWLER_ECONOMY',
  'BOWLER_STATS',
  'BEST_ECONOMY',
  'MOST_DOT_BALLS_BOWLED',
  'MOST_RUNS_CONCEDED',
  'MOST_WIDES_BOWLED',
  'MOST_NO_BALLS_BOWLED',
  'LAST_WICKET_BOWLER',
  // D. Team & Innings Statistics
  'TEAM_FOURS',
  'TEAM_SIXES',
  'TEAM_BOUNDARIES',
  'BOUNDARY_RUNS',
  'EXTRAS_COUNT',
  'WIDES_COUNT',
  'NO_BALLS_COUNT',
  'FIRST_INNINGS_SCORE',
  'POWERPLAY_RUNS',
  'POWERPLAY_WICKETS',
  'DOT_BALLS_COUNT',
  'MOST_EXPENSIVE_OVER',
  'MOST_WICKETS_OVER',
  // E. Recent Match Activity
  'LAST_BALL',
  'LAST_OVER',
  'THIS_OVER',
  'LAST_N_BALLS',
  'WICKETS_IN_LAST_OVERS',
  'LAST_BOUNDARY',
  'LAST_SIX',
  'LAST_WICKET',
  'OVER_SUMMARY',
  // F. Partnerships
  'CURRENT_PARTNERSHIP',
  'PARTNERSHIP_BALLS',
  'CURRENT_PARTNERS',
  'HIGHEST_PARTNERSHIP',
  'PREVIOUS_PARTNERSHIP',
  // G. Comparisons
  'COMPARE_BATTERS',
  'COMPARE_BOWLERS',
  'COMPARE_TEAMS_SIXES',
  'COMPARE_TEAMS_POWERPLAY',
  'COMPARE_TEAMS_AFTER_OVERS',
  // H. Delivery Tracking Data
  'LAST_BALL_SPEED',
  'FASTEST_DELIVERY',
  'FASTEST_BOWLER',
  'YORKERS_COUNT',
  'SHORT_BALLS_COUNT',
  // Special
  'UNSUPPORTED',
  'AMBIGUOUS',
] as const;

export type AskIntent = (typeof ASK_INTENTS)[number];

export const ASK_SCOPES = ['MATCH', 'INNINGS', 'TEAM', 'OVER', 'WINDOW'] as const;
export type AskScope = (typeof ASK_SCOPES)[number];

export type AskResponseStatus =
  | 'answered'
  | 'unsupported'
  | 'unavailable'
  | 'clarification_required';

export type AskInterpretationSource = 'deterministic' | 'gemini' | 'fallback';

export interface AskPlan {
  readonly intent: AskIntent;
  readonly scope: AskScope;
  readonly team: TeamId | null;
  readonly playerQuery: string | null;
  readonly secondPlayerQuery: string | null;
  readonly innings: 1 | 2 | null;
  /** 1-based over number as spoken by fans (1..20). */
  readonly over: number | null;
  /** Bounded window size (e.g. 6, 12 balls or 5 overs). */
  readonly window: number | null;
  readonly unsupportedReason?: string | null;
}

export interface AskEvidenceStat {
  readonly label: string;
  readonly value: string;
}

export interface AskEvidenceCard {
  readonly type:
    | 'player'
    | 'team'
    | 'comparison'
    | 'delivery'
    | 'over'
    | 'partnership'
    | 'stat';
  readonly label: string;
  readonly sublabel?: string;
  readonly stats: readonly AskEvidenceStat[];
}

export interface AskContextHint {
  readonly cycleNumber?: number;
  readonly playerId?: string;
  readonly teamId?: TeamId;
  readonly innings?: 1 | 2;
}

export interface AskMatchResponse {
  readonly answer: string;
  readonly status: AskResponseStatus;
  readonly intent: AskIntent;
  readonly matchId: string;
  readonly cycleNumber: number | null;
  readonly innings: 1 | 2 | null;
  readonly asOfSeq: number;
  readonly source: 'match_data' | 'unavailable';
  readonly interpretation: AskInterpretationSource;
  readonly evidence: readonly AskEvidenceCard[];
  readonly suggestions: readonly string[];
  readonly context?: AskContextHint;
}
