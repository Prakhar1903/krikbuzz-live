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

export interface PersonalLeaderboardStats {
  readonly rank: number | null;
  readonly points: number;
  readonly settledPredictions: number;
  readonly exactPredictions: number;
  readonly adjacentPredictions: number;
  readonly incorrectPredictions: number;
  readonly accuracy: number | null;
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
