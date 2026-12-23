import { apiRequest } from './api';
import type {
  PredictionStateResponse,
  SubmitPredictionPayload,
  SubmitPredictionResponse,
} from '../types/predictions';

export async function fetchPredictionState(
  matchId: string,
  options?: { readonly token?: string | null; readonly signal?: AbortSignal },
): Promise<PredictionStateResponse> {
  return apiRequest<PredictionStateResponse>(
    `/api/matches/${encodeURIComponent(matchId)}/predictions`,
    {
      token: options?.token,
      signal: options?.signal,
      authContext: options?.token ? 'session' : 'public',
    },
  );
}

export async function submitPrediction(
  matchId: string,
  payload: SubmitPredictionPayload,
  options: { readonly token: string; readonly signal?: AbortSignal },
): Promise<SubmitPredictionResponse> {
  return apiRequest<SubmitPredictionResponse>(
    `/api/matches/${encodeURIComponent(matchId)}/predictions`,
    {
      method: 'POST',
      body: payload,
      token: options.token,
      signal: options.signal,
      authContext: 'session',
    },
  );
}
