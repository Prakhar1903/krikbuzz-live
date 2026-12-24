import { offlineSnapshot } from '../utils/offlineSnapshot';
import { DEMO_MATCH_ID, type PublicMatch } from '@krikbuzz/shared';
import type {
  BallsReplayResponse,
  CommentaryRecoveryResponse,
  CycleBallsPageResponse,
  ScorecardResponse,
} from '../types/liveMatch';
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

export async function fetchScorecard(
  matchId: string,
  signal?: AbortSignal,
): Promise<ScorecardResponse> {
  let cacheable = false;
  const data = await apiRequest<ScorecardResponse>(`/api/matches/${encodeURIComponent(matchId)}/scorecard`, {
    method: 'GET',
    signal,
    authContext: 'public',
    anonymousRead(headers) {
      cacheable = !/no-store|private/i.test(headers.get('cache-control') ?? '') &&
        !/authorization|cookie|\*/i.test(headers.get('vary') ?? '');
    },
  });
  if (import.meta.env.PROD && cacheable && matchId === DEMO_MATCH_ID) {
    void offlineSnapshot.save(matchId, data);
  }
  return data;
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

export function fetchCycleBallsPage(
  matchId: string,
  cycleId: string,
  options: {
    readonly since: number;
    readonly limit?: number;
    readonly through?: number;
    readonly signal?: AbortSignal;
  },
): Promise<CycleBallsPageResponse> {
  const params = new URLSearchParams({
    since: String(Math.max(0, Math.floor(options.since))),
    limit: String(Math.max(1, Math.min(500, Math.floor(options.limit ?? 200)))),
  });
  if (options.through !== undefined) {
    params.set('through', String(Math.max(0, Math.floor(options.through))));
  }
  return apiRequest<CycleBallsPageResponse>(
    `/api/matches/${encodeURIComponent(matchId)}/cycles/${encodeURIComponent(cycleId)}/balls?${params.toString()}`,
    {
      method: 'GET',
      signal: options.signal,
      authContext: 'public',
    },
  );
}

export function fetchCommentaryUpdates(
  matchId: string,
  sinceSeq: number,
  limit = 100,
  signal?: AbortSignal,
): Promise<CommentaryRecoveryResponse> {
  const params = new URLSearchParams({
    since: String(Math.max(0, Math.floor(sinceSeq))),
    limit: String(Math.max(1, Math.min(500, Math.floor(limit)))),
  });
  return apiRequest<CommentaryRecoveryResponse>(
    `/api/matches/${encodeURIComponent(matchId)}/commentary?${params.toString()}`,
    {
      method: 'GET',
      signal,
      authContext: 'public',
    },
  );
}
