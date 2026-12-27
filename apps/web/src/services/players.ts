import { apiRequest } from './api';
import type { FanAchievementSummary, PlayerProfileResponse } from '../types/players';

export async function fetchPlayerProfile(
  matchId: string,
  playerId: string,
  options?: {
    limit?: 5 | 10;
    signal?: AbortSignal;
  },
): Promise<PlayerProfileResponse> {
  const limit = options?.limit ?? 5;
  const encodedMatch = encodeURIComponent(matchId);
  const encodedPlayer = encodeURIComponent(playerId);
  return apiRequest<PlayerProfileResponse>(
    `/api/matches/${encodedMatch}/players/${encodedPlayer}?limit=${limit}`,
    {
      method: 'GET',
      signal: options?.signal,
    },
  );
}

export async function fetchFanAchievements(
  matchId: string,
  token: string,
  options?: {
    signal?: AbortSignal;
  },
): Promise<FanAchievementSummary> {
  const encodedMatch = encodeURIComponent(matchId);
  return apiRequest<FanAchievementSummary>(
    `/api/matches/${encodedMatch}/achievements`,
    {
      method: 'GET',
      token,
      signal: options?.signal,
    },
  );
}
