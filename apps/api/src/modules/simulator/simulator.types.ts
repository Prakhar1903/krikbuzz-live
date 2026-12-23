import type { CommentaryStatus, ExtrasType } from '@krikbuzz/shared';
import type { PredictionSettlementNotification } from '../predictions/predictions.settlement.js';
import type {
  DeliveryLength,
  DomainEvent,
  MatchState,
  ShotType,
  SimulatedTracking,
  WicketType,
} from '../cricket/types.js';

export const SNAPSHOT_SCHEMA_VERSION = 1;

export type SnapshotRecoveryPolicy = 'fail' | 'abort_and_restart';

export interface SnapshotEnvelope {
  readonly schema_version: number;
  readonly match_state: MatchState;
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
  readonly scoreAfter: {
    readonly runs: number;
    readonly wickets: number;
    readonly legalBalls: number;
    readonly overs: string;
  };
  readonly tracking: SimulatedTracking | null;
  readonly commentary: string | null;
  readonly commentaryStatus: CommentaryStatus;
  readonly createdAt: string;
}

export interface BallDbRow {
  readonly id: string;
  readonly match_id: string;
  readonly cycle_id: string;
  readonly cycle_number: number;
  readonly seq: string | number;
  readonly innings: number;
  readonly over_number: number;
  readonly ball_number: number;
  readonly batter: string;
  readonly non_striker: string;
  readonly bowler: string;
  readonly runs_off_bat: number;
  readonly penalty_runs: number;
  readonly runs_run: number;
  readonly boundary: number | null;
  readonly extras: number;
  readonly extras_type: ExtrasType | null;
  readonly total_runs: number;
  readonly is_legal: boolean;
  readonly is_wicket: boolean;
  readonly wicket_type: WicketType | null;
  readonly is_free_hit: boolean;
  readonly score_after_runs: number;
  readonly score_after_wickets: number;
  readonly score_after_legal_balls: number;
  readonly shot_angle: number | null;
  readonly distance: number | null;
  readonly pitch_x: number | null;
  readonly pitch_y: number | null;
  readonly speed_kmh: number | null;
  readonly length: DeliveryLength | null;
  readonly shot_type: ShotType | null;
  readonly commentary: string | null;
  readonly commentary_status: CommentaryStatus;
  readonly created_at: Date | string;
}

export interface CommittedDeliveryEvent {
  readonly matchId: string;
  readonly cycleId: string;
  readonly cycleNumber: number;
  readonly ball: PublicBall;
  readonly events: readonly DomainEvent[];
  readonly predictionUpdate?: PredictionSettlementNotification | null;
}

export type DeliveryListener = (event: CommittedDeliveryEvent) => void | Promise<void>;

export interface AdvanceMatchOptions {
  readonly mode: 'scheduled' | 'manual';
  readonly intervalMs?: number;
  /** Internal test hook to simulate a transaction failure before COMMIT. */
  readonly beforeCommitHook?: () => void | Promise<void>;
}

export type AdvanceMatchResult =
  | {
      readonly status: 'committed';
      readonly ball: PublicBall;
      readonly latestSeq: number;
      readonly cycleId: string;
      readonly cycleNumber: number;
      readonly events: readonly DomainEvent[];
    }
  | {
      readonly status: 'not_due';
      readonly nextDeliveryInMs: number;
    }
  | {
      readonly status: 'locked';
    };

export interface SimulatorStatus {
  readonly enabled: boolean;
  readonly running: boolean;
  readonly matchId: string;
  readonly intervalMs: number;
  readonly latestSeq: number | null;
  readonly lastSuccessfulDeliveryAt: string | null;
  readonly consecutiveFailures: number;
}

export class SnapshotValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SnapshotValidationError';
  }
}

export class NewerSnapshotVersionError extends Error {
  public readonly foundVersion: number;

  constructor(foundVersion: number) {
    super(
      `Snapshot schema_version ${foundVersion} is newer than supported version ${SNAPSHOT_SCHEMA_VERSION}.`,
    );
    this.name = 'NewerSnapshotVersionError';
    this.foundVersion = foundVersion;
  }
}
