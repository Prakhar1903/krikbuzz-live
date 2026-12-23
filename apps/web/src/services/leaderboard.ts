import { apiRequest } from './api';
import type { LeaderboardResponse, PersonalLeaderboardStats } from '../types/predictions';

export interface FetchLeaderboardOptions {
  readonly limit?: number;
  readonly offset?: number;
  readonly token?: string | null;
  readonly signal?: AbortSignal;
}

export async function fetchLeaderboard(
  matchId: string,
  options: FetchLeaderboardOptions = {},
): Promise<LeaderboardResponse> {
  const params = new URLSearchParams();
  if (options.limit !== undefined) {
    params.set('limit', String(options.limit));
  }
  if (options.offset !== undefined) {
    params.set('offset', String(options.offset));
  }
  const qs = params.toString();
  const path = `/api/matches/${encodeURIComponent(matchId)}/leaderboard${qs ? `?${qs}` : ''}`;

  return apiRequest<LeaderboardResponse>(path, {
    token: options.token,
    signal: options.signal,
    authContext: options.token ? 'session' : 'public',
  });
}

export async function fetchPersonalLeaderboardStats(
  matchId: string,
  options: { readonly token: string; readonly signal?: AbortSignal },
): Promise<{ readonly asOfSeq: number; readonly me: PersonalLeaderboardStats | null }> {
  const data = await fetchLeaderboard(matchId, {
    limit: 1,
    offset: 0,
    token: options.token,
    signal: options.signal,
  });
  return { asOfSeq: data.asOfSeq, me: data.me };
}
