export type PredictionBucket = '0-5' | '6-10' | '11+';
export type PredictionStatus = 'pending' | 'settled' | 'void';
export type PredictionPoints = 0 | 3 | 10;

export type PredictionWindowUnavailableReason =
  | 'FINAL_OVER_IN_PROGRESS'
  | 'RUNTIME_UNAVAILABLE'
  | 'INVALID_RUNTIME_STATE';

export type PredictionWindow =
  | {
      readonly status: 'open';
      readonly cycleNumber: number;
      readonly innings: 1 | 2;
      /** Zero-based over index (0 = displayed Over 1). */
      readonly over: number;
      /** One-based display over (1..20). */
      readonly displayOver: number;
      readonly battingTeam: string;
    }
  | {
      readonly status: 'unavailable';
      readonly cycleNumber: number | null;
      readonly reason: PredictionWindowUnavailableReason;
    };

export interface PublicPrediction {
  readonly id: string;
  readonly matchId: string;
  readonly cycleNumber: number;
  readonly innings: 1 | 2;
  /** Zero-based over index (0 = displayed Over 1). */
  readonly over: number;
  readonly displayOver: number;
  readonly bucket: PredictionBucket;
  readonly status: PredictionStatus;
  readonly pointsAwarded: PredictionPoints | null;
  readonly actualRuns: number | null;
  readonly actualBucket: PredictionBucket | null;
  readonly submittedAt: string;
  readonly settledAt: string | null;
}

export interface PredictionStateResponse {
  readonly matchId: string;
  readonly asOfSeq: number;
  readonly cycleNumber: number | null;
  readonly window: PredictionWindow;
  /** User's submitted prediction for the currently open target (if any). */
  readonly myPrediction: PublicPrediction | null;
  /** User's locked pending prediction for the over currently in progress (if any). */
  readonly activePrediction: PublicPrediction | null;
  /** Bounded recent settled or void predictions for this user on this match. */
  readonly recentResults: readonly PublicPrediction[];
}

export interface PredictionDbRow {
  readonly id: string;
  readonly match_id: string;
  readonly cycle_number: number;
  readonly user_id: string;
  readonly innings: 1 | 2;
  readonly over_number: number;
  readonly bucket: PredictionBucket;
  readonly status: PredictionStatus;
  readonly points_awarded: PredictionPoints | null;
  readonly actual_runs: number | null;
  readonly actual_bucket: PredictionBucket | null;
  readonly submitted_at: Date | string;
  readonly settled_at: Date | string | null;
  readonly settled_seq: string | number | null;
}
