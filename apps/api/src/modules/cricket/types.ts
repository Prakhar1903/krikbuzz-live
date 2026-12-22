import type { ExtrasType } from '@krikbuzz/shared';

export type TeamId = 'india' | 'australia';

export type PlayerRole = 'batter' | 'wicketkeeper' | 'all_rounder' | 'bowler';

export type BowlingStyle =
  | 'right_arm_fast'
  | 'left_arm_fast'
  | 'right_arm_medium'
  | 'off_spin'
  | 'leg_spin';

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

export type InningsPhase = 'powerplay' | 'middle' | 'death';

export interface Player {
  readonly id: string;
  readonly name: string;
  readonly teamId: TeamId;
  readonly battingOrder: number;
  readonly role: PlayerRole;
  readonly canBowl: boolean;
  readonly bowlingStyle: BowlingStyle | null;
}

export interface TeamConfig {
  readonly id: TeamId;
  readonly name: string;
  readonly shortName: string;
  readonly players: readonly Player[];
}

export interface MatchConfig {
  readonly matchId: string;
  readonly format: 'T20';
  readonly venue: string;
  readonly oversPerInnings: number;
  readonly legalBallsPerOver: number;
  readonly maxWickets: number;
  readonly maxOversPerBowler: number;
  readonly battingFirstTeamId: TeamId;
  readonly chasingTeamId: TeamId;
}

/**
 * Discriminated union describing a single delivery before scoring is applied.
 * Physically completed runs (`runsRun`), mandatory penalty extras (`penaltyRuns`),
 * bat runs (`runsOffBat`), and boundaries are kept explicit to avoid double counting
 * and to prevent strike-rotation bugs on extras.
 */
export type DeliveryOutcome =
  | {
      readonly kind: 'legal_runs';
      readonly runsOffBat: 0 | 1 | 2 | 3 | 4 | 6;
      readonly penaltyRuns: 0;
      readonly runsRun: 0 | 1 | 2 | 3;
      readonly boundary: 4 | 6 | null;
      readonly wicket: null;
    }
  | {
      readonly kind: 'wicket';
      readonly runsOffBat: 0;
      readonly penaltyRuns: 0;
      readonly runsRun: 0;
      readonly boundary: null;
      readonly wicket: {
        readonly type: WicketType;
      };
    }
  | {
      readonly kind: 'wide';
      readonly runsOffBat: 0;
      readonly penaltyRuns: 1;
      readonly runsRun: 0 | 1 | 2 | 3;
      readonly boundary: null;
      readonly wicket: null;
    }
  | {
      readonly kind: 'no_ball';
      readonly runsOffBat: 0 | 1 | 2 | 3 | 4 | 6;
      readonly penaltyRuns: 1;
      readonly runsRun: 0 | 1 | 2 | 3;
      readonly boundary: 4 | 6 | null;
      readonly wicket: null;
    }
  | {
      readonly kind: 'bye';
      readonly runsOffBat: 0;
      readonly penaltyRuns: 0;
      readonly runsRun: 0 | 1 | 2 | 3 | 4;
      readonly boundary: 4 | null;
      readonly wicket: null;
    }
  | {
      readonly kind: 'leg_bye';
      readonly runsOffBat: 0;
      readonly penaltyRuns: 0;
      readonly runsRun: 0 | 1 | 2 | 3 | 4;
      readonly boundary: 4 | null;
      readonly wicket: null;
    };

export interface SimulatedTracking {
  /** Degrees in [0, 360), 0 pointing straight down the ground, increasing clockwise. */
  readonly shotAngle: number | null;
  /** Estimated shot distance in metres. */
  readonly distance: number | null;
  /** Lateral displacement from pitch centre in metres (negative leg/left, positive off/right). */
  readonly pitchX: number;
  /** Distance from the batter's stumps in metres. */
  readonly pitchY: number;
  /** Simulated release speed in km/h. */
  readonly speedKmh: number;
  readonly length: DeliveryLength;
  readonly shotType: ShotType | null;
}

export interface ExtrasBreakdown {
  readonly wides: number;
  readonly noBalls: number;
  readonly byes: number;
  readonly legByes: number;
  readonly penalties: number;
  readonly total: number;
}

export interface BatterStats {
  readonly playerId: string;
  readonly runs: number;
  readonly ballsFaced: number;
  readonly fours: number;
  readonly sixes: number;
  readonly isOut: boolean;
  readonly dismissalType: WicketType | null;
  readonly dismissedByBowlerId: string | null;
}

export interface BowlerStats {
  readonly playerId: string;
  readonly legalBalls: number;
  readonly runsConceded: number;
  readonly wickets: number;
  readonly wides: number;
  readonly noBalls: number;
}

export interface Partnership {
  readonly batterIds: readonly [string, string];
  readonly runs: number;
  readonly balls: number;
}

export interface FallOfWicket {
  readonly wicketNumber: number;
  readonly runs: number;
  readonly overs: string;
  readonly legalBalls: number;
  readonly dismissedBatterId: string;
  readonly wicketType: WicketType;
}

export interface CurrentOverDelivery {
  readonly label: string;
  readonly isLegal: boolean;
  readonly totalRuns: number;
  readonly extrasType: ExtrasType | null;
  readonly isWicket: boolean;
}

export type InningsEndReason = 'overs_completed' | 'all_out' | 'target_reached';

export interface InningsState {
  readonly inningsNumber: 1 | 2;
  readonly battingTeamId: TeamId;
  readonly bowlingTeamId: TeamId;
  readonly runs: number;
  readonly wickets: number;
  readonly legalBalls: number;
  readonly totalDeliveries: number;
  readonly extras: ExtrasBreakdown;
  readonly strikerId: string;
  readonly nonStrikerId: string;
  readonly nextBatterIndex: number;
  readonly currentBowlerId: string;
  readonly bowlingSchedule: readonly string[];
  readonly freeHitPending: boolean;
  readonly currentOverRuns: number;
  readonly currentOverDeliveries: readonly CurrentOverDelivery[];
  readonly battingStats: Readonly<Record<string, BatterStats>>;
  readonly bowlingStats: Readonly<Record<string, BowlerStats>>;
  readonly currentPartnership: Partnership;
  readonly fallOfWickets: readonly FallOfWicket[];
  readonly target: number | null;
}

export interface CompletedInningsSummary {
  readonly inningsNumber: 1 | 2;
  readonly battingTeamId: TeamId;
  readonly bowlingTeamId: TeamId;
  readonly runs: number;
  readonly wickets: number;
  readonly legalBalls: number;
  readonly overs: string;
  readonly totalDeliveries: number;
  readonly extras: ExtrasBreakdown;
  readonly target: number | null;
  readonly endReason: InningsEndReason;
  readonly battingStats: Readonly<Record<string, BatterStats>>;
  readonly bowlingStats: Readonly<Record<string, BowlerStats>>;
  readonly fallOfWickets: readonly FallOfWicket[];
}

export type MatchResult =
  | {
      readonly outcome: 'win';
      readonly winnerTeamId: TeamId;
      readonly loserTeamId: TeamId;
      readonly marginType: 'runs' | 'wickets';
      readonly margin: number;
      readonly description: string;
    }
  | {
      readonly outcome: 'tie';
      readonly winnerTeamId: null;
      readonly loserTeamId: null;
      readonly marginType: null;
      readonly margin: null;
      readonly description: string;
    };

export type MatchLifecycleStatus = 'in_progress' | 'completed';

export interface MatchState {
  readonly matchId: string;
  readonly cycleNumber: number;
  readonly status: MatchLifecycleStatus;
  readonly currentInnings: 1 | 2;
  readonly battingTeamId: TeamId;
  readonly bowlingTeamId: TeamId;
  readonly currentInningsState: InningsState;
  readonly completedInnings: readonly CompletedInningsSummary[];
  readonly result: MatchResult | null;
}

export interface ScoreSnapshot {
  readonly runs: number;
  readonly wickets: number;
  readonly legalBalls: number;
  readonly overs: string;
}

/**
 * Finalized delivery record ready for Session 2.1B persistence into `balls`.
 * Persistent fields (`seq`, `cycleId`, `id`, `createdAt`, `commentaryStatus`)
 * are assigned externally during the DB transaction.
 */
export interface FinalizedDelivery {
  readonly innings: 1 | 2;
  readonly over: number;
  readonly ball: number;
  readonly label: string;
  readonly batterId: string;
  readonly nonStrikerId: string;
  readonly bowlerId: string;
  readonly runsOffBat: number;
  readonly extras: number;
  readonly extrasType: ExtrasType | null;
  readonly penaltyRuns: number;
  readonly boundary: 4 | 6 | null;
  readonly runsRun: number;
  readonly totalRuns: number;
  readonly isLegal: boolean;
  readonly isWicket: boolean;
  readonly wicketType: WicketType | null;
  readonly isFreeHit: boolean;
  readonly scoreAfter: ScoreSnapshot;
  readonly tracking: SimulatedTracking | null;
}

export type DomainEvent =
  | {
      readonly type: 'over_completed';
      readonly innings: 1 | 2;
      readonly overNumber: number;
      readonly runsInOver: number;
      readonly nextBowlerId: string | null;
    }
  | {
      readonly type: 'innings_completed';
      readonly innings: 1 | 2;
      readonly battingTeamId: TeamId;
      readonly runs: number;
      readonly wickets: number;
      readonly legalBalls: number;
      readonly endReason: InningsEndReason;
    }
  | {
      readonly type: 'innings_started';
      readonly innings: 2;
      readonly battingTeamId: TeamId;
      readonly bowlingTeamId: TeamId;
      readonly target: number;
    }
  | {
      readonly type: 'match_completed';
      readonly result: MatchResult;
    };

export interface DeliveryResult {
  readonly state: MatchState;
  readonly delivery: FinalizedDelivery;
  readonly events: readonly DomainEvent[];
  readonly inningsCompleted: CompletedInningsSummary | null;
  readonly matchCompleted: MatchResult | null;
}

export interface RandomSource {
  /** Returns a pseudo-random floating point number in [0, 1). */
  next: () => number;
}

export interface SeededRng extends RandomSource {
  /** Current 32-bit internal PRNG state (serializable for restart determinism). */
  getState: () => number;
}

export interface OutcomeWeights {
  readonly dot: number;
  readonly single: number;
  readonly double: number;
  readonly triple: number;
  readonly four: number;
  readonly six: number;
  readonly wicket: number;
  readonly wide: number;
  readonly noBall: number;
  readonly bye: number;
  readonly legBye: number;
}

export interface GeneratorConfig {
  readonly baseWeights: OutcomeWeights;
  readonly maxConsecutiveIllegalDeliveries: number;
}
