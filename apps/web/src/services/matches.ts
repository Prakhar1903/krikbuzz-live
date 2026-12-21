import { DEMO_MATCH_ID, type PublicMatch } from '@krikbuzz/shared';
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
