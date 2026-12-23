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
      readonly over: number;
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
  readonly myPrediction: PublicPrediction | null;
  readonly activePrediction: PublicPrediction | null;
  readonly recentResults: readonly PublicPrediction[];
}

export interface SubmitPredictionPayload {
  readonly innings: 1 | 2;
  readonly over: number;
  readonly bucket: PredictionBucket;
  readonly expectedCycleNumber?: number;
}

export interface SubmitPredictionResponse {
  readonly prediction: PublicPrediction;
}

export type PredictionUpdateReason =
  | 'over_started'
  | 'over_completed'
  | 'innings_completed'
  | 'match_completed'
  | 'cycle_aborted';

export interface WsPredictionsUpdatedFrame {
  readonly type: 'predictions_updated';
  readonly matchId: string;
  readonly asOfSeq: number;
  readonly cycleNumber: number;
  readonly innings: 1 | 2;
  readonly over: number;
  readonly reason: PredictionUpdateReason;
  readonly leaderboardChanged: boolean;
}

export interface PersonalLeaderboardStats {
  readonly rank: number | null;
  readonly points: number;
  readonly settledPredictions: number;
  readonly exactPredictions: number;
  readonly adjacentPredictions: number;
  readonly incorrectPredictions: number;
  readonly accuracy: number | null;
}

export interface LeaderboardEntry {
  readonly rank: number;
  readonly userId: string;
  readonly name: string;
  readonly points: number;
  readonly settledPredictions: number;
  readonly exactPredictions: number;
  readonly adjacentPredictions: number;
  readonly incorrectPredictions: number;
  readonly accuracy: number;
  readonly isMe: boolean;
}

export interface LeaderboardPagination {
  readonly limit: number;
  readonly offset: number;
  readonly hasMore: boolean;
}

export interface LeaderboardResponse {
  readonly matchId: string;
  readonly asOfSeq: number;
  readonly scope: 'match';
  readonly totalParticipants: number;
  readonly leaderboard: readonly LeaderboardEntry[];
  readonly me: PersonalLeaderboardStats | null;
  readonly pagination: LeaderboardPagination;
}
