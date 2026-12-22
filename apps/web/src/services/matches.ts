import { DEMO_MATCH_ID, type PublicMatch } from '@krikbuzz/shared';
import type { BallsReplayResponse, ScorecardResponse } from '../types/liveMatch';
import { apiRequest } from './api';

export interface MatchesResponse {
  matches: PublicMatch[];
}

export function fetchMatches(signal?: AbortSignal): Promise<MatchesResponse> {
  return apiRequest<MatchesResponse>('/api/matches', {
    method: 'GET',
    signal,
    authContext: 'public',
  });
}

export function selectDemoMatch(matches: readonly PublicMatch[]): PublicMatch | null {
  return matches.find((match) => match.id === DEMO_MATCH_ID) ?? null;
}

export function fetchScorecard(
  matchId: string,
  signal?: AbortSignal,
): Promise<ScorecardResponse> {
  return apiRequest<ScorecardResponse>(`/api/matches/${encodeURIComponent(matchId)}/scorecard`, {
    method: 'GET',
    signal,
    authContext: 'public',
  });
}

export function fetchBallsSince(
  matchId: string,
  sinceSeq: number,
  signal?: AbortSignal,
): Promise<BallsReplayResponse> {
  const params = new URLSearchParams({ since: String(Math.max(0, Math.floor(sinceSeq))) });
  return apiRequest<BallsReplayResponse>(
    `/api/matches/${encodeURIComponent(matchId)}/balls?${params.toString()}`,
    {
      method: 'GET',
      signal,
      authContext: 'public',
    },
  );
}
