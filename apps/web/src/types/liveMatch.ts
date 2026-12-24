import type {
  CommentaryStatus,
  ExtrasType,
  MatchFormat,
  MatchStatus,
} from '@krikbuzz/shared';

export type WicketType = 'bowled' | 'caught' | 'lbw';
export type DeliveryLength = 'yorker' | 'full' | 'good' | 'short';
export type ShotType =
  | 'defensive'
  | 'straight_drive'
  | 'cover_drive'
  | 'cut'
  | 'pull'
  | 'flick'
  | 'sweep'
  | 'lofted';

export interface BallTrackingData {
  readonly shotAngle: number | null;
  readonly distance: number | null;
  readonly pitchX: number;
  readonly pitchY: number;
  readonly speedKmh: number;
  readonly length: DeliveryLength;
  readonly shotType: ShotType | null;
}

export interface BallScoreSnapshot {
  readonly runs: number;
  readonly wickets: number;
  readonly legalBalls: number;
  readonly overs: string;
}

export interface PublicBall {
  readonly id: string;
  readonly matchId: string;
  readonly cycleId: string;
  readonly cycleNumber: number;
  readonly seq: number;
  readonly innings: 1 | 2;
  readonly over: number;
  readonly ball: number;
  readonly label: string;
  readonly batterId: string;
  readonly nonStrikerId: string;
  readonly bowlerId: string;
  readonly runsOffBat: number;
  readonly penaltyRuns: number;
  readonly runsRun: number;
  readonly boundary: 4 | 6 | null;
  readonly extras: number;
  readonly extrasType: ExtrasType | null;
  readonly totalRuns: number;
  readonly isLegal: boolean;
  readonly isWicket: boolean;
  readonly wicketType: WicketType | null;
  readonly isFreeHit: boolean;
  readonly scoreAfter: BallScoreSnapshot;
  readonly tracking: BallTrackingData | null;
  readonly commentary: string | null;
  readonly commentaryStatus: CommentaryStatus;
  readonly commentarySource?: 'ai' | 'fallback' | null;
  readonly createdAt: string;
}

export type CommentarySource = 'ai' | 'fallback';

export interface WsCommentaryUpdatedFrame {
  readonly type: 'commentary_updated';
  readonly matchId: string;
  readonly cycleNumber: number;
  readonly commentarySeq: number;
  readonly ballSeq: number;
  readonly commentary: string;
  readonly commentaryStatus: 'ready' | 'failed';
  readonly source: CommentarySource;
}

export interface WsCommentaryResetFrame {
  readonly type: 'commentary_reset';
  readonly matchId: string;
  readonly reason: 'CURSOR_AHEAD';
  readonly latestCommentarySeq: number;
}

export interface CommentaryRecoveryUpdate {
  readonly matchId: string;
  readonly cycleNumber: number;
  readonly commentarySeq: number;
  readonly ballSeq: number;
  readonly commentary: string;
  readonly commentaryStatus: 'ready' | 'failed';
  readonly source: CommentarySource;
}

export interface CommentaryRecoveryResponse {
  readonly matchId: string;
  readonly latestCommentarySeq: number;
  readonly updates: readonly CommentaryRecoveryUpdate[];
  readonly pagination: {
    readonly hasMore: boolean;
    readonly nextSince: number;
  };
}

export interface WsBallFrame extends PublicBall {
  readonly type: 'ball';
}

export interface WsErrorFrame {
  readonly type: 'error';
  readonly code: string;
  readonly message: string;
  readonly latestSeq?: number;
}

export interface ScorecardPlayerRef {
  readonly id: string;
  readonly name: string;
}

export interface ExtrasBreakdown {
  readonly wides: number;
  readonly noBalls: number;
  readonly byes: number;
  readonly legByes: number;
  readonly penalty: number;
  readonly total: number;
}

export interface Partnership {
  readonly batter1Id: string;
  readonly batter2Id: string;
  readonly runs: number;
  readonly balls: number;
}

export interface CurrentOverDelivery {
  readonly over: number;
  readonly ball: number;
  readonly label: string;
  readonly totalRuns: number;
  readonly runsOffBat: number;
  readonly extras: number;
  readonly extrasType: ExtrasType | null;
  readonly isLegal: boolean;
  readonly isWicket: boolean;
  readonly boundary: 4 | 6 | null;
  readonly isFreeHit: boolean;
}

export interface BatterScorecardEntry {
  readonly playerId: string;
  readonly name: string;
  readonly runs: number;
  readonly ballsFaced: number;
  readonly fours: number;
  readonly sixes: number;
  readonly strikeRate: number;
  readonly isOut: boolean;
  readonly dismissalType: WicketType | null;
  readonly dismissedByBowlerId: string | null;
}

export interface BowlerScorecardEntry {
  readonly playerId: string;
  readonly name: string;
  readonly legalBalls: number;
  readonly overs: string;
  readonly runsConceded: number;
  readonly wickets: number;
  readonly wides: number;
  readonly noBalls: number;
  readonly economy: number;
}

export interface FallOfWicketEntry {
  readonly wicketNumber: number;
  readonly runs: number;
  readonly overs: string;
  readonly legalBalls: number;
  readonly dismissedBatterId: string;
  readonly dismissedBatterName: string;
  readonly wicketType: WicketType;
}

export interface ScorecardInningsView {
  readonly inningsNumber: 1 | 2;
  readonly battingTeam: string;
  readonly bowlingTeam: string;
  readonly runs: number;
  readonly wickets: number;
  readonly legalBalls: number;
  readonly overs: string;
  readonly totalDeliveries: number;
  readonly currentRunRate: number;
  readonly target: number | null;
  readonly runsRequired: number | null;
  readonly ballsRemaining: number;
  readonly requiredRunRate: number | null;
  readonly freeHitPending: boolean;
  readonly currentPartnership: Partnership;
  readonly currentOverDeliveries: readonly CurrentOverDelivery[];
  readonly striker: ScorecardPlayerRef;
  readonly nonStriker: ScorecardPlayerRef;
  readonly currentBowler: ScorecardPlayerRef;
  readonly extras: ExtrasBreakdown;
  readonly battingScorecard: readonly BatterScorecardEntry[];
  readonly bowlingScorecard: readonly BowlerScorecardEntry[];
  readonly fallOfWickets: readonly FallOfWicketEntry[];
}

export interface CompletedInningsView {
  readonly inningsNumber: 1 | 2;
  readonly battingTeam: string;
  readonly bowlingTeam: string;
  readonly runs: number;
  readonly wickets: number;
  readonly legalBalls: number;
  readonly overs: string;
  readonly totalDeliveries: number;
  readonly extras: ExtrasBreakdown;
  readonly target: number | null;
  readonly endReason: 'overs_completed' | 'all_out' | 'target_chased';
  readonly battingScorecard: readonly BatterScorecardEntry[];
  readonly bowlingScorecard: readonly BowlerScorecardEntry[];
  readonly fallOfWickets: readonly FallOfWicketEntry[];
}

export interface MatchResult {
  readonly winnerTeamId: string | null;
  readonly outcomeType: 'win_by_runs' | 'win_by_wickets' | 'tie';
  readonly margin: number | null;
  readonly description: string;
}

export interface ScorecardMatchMeta {
  readonly id: string;
  readonly teamA: string;
  readonly teamB: string;
  readonly format: MatchFormat;
  readonly venue: string;
  readonly status: MatchStatus;
  readonly cycleId: string | null;
  readonly cycleNumber: number | null;
  readonly latestSeq: number;
  readonly lastUpdatedAt: string;
}

export interface ScorecardResponse {
  readonly latestCommentarySeq?: number;
  readonly match: ScorecardMatchMeta;
  readonly currentInnings: ScorecardInningsView | null;
  readonly completedInnings: readonly CompletedInningsView[];
  /** Oldest-first ordering of up to the latest 12 deliveries in the current cycle. */
  readonly recentDeliveries: readonly PublicBall[];
  readonly result: MatchResult | null;
}

export interface BallsReplayResponse {
  readonly balls: readonly PublicBall[];
}

export interface CycleBallsPageResponse {
  readonly matchId: string;
  readonly cycleId: string;
  readonly cycleNumber: number;
  readonly firstSeq: number | null;
  readonly highWaterSeq: number;
  readonly balls: readonly PublicBall[];
  readonly pagination: {
    readonly hasMore: boolean;
    readonly nextSince: number;
  };
}

export type ConnectionStatus =
  | 'loading'
  | 'connecting'
  | 'live'
  | 'synchronizing'
  | 'reconnecting'
  | 'offline'
  | 'unavailable';
