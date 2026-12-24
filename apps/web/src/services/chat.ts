import { apiRequest } from './api';
import type { ChatHistoryResponse, SendChatMessageResponse } from '../types/chat';

export const DEFAULT_CHAT_PAGE_LIMIT = 30;
export const CHAT_SEND_TIMEOUT_MS = 16_000;

export async function fetchLatestChatHistory(
  matchId: string,
  options: { readonly limit?: number; readonly signal?: AbortSignal } = {},
): Promise<ChatHistoryResponse> {
  const limit = options.limit ?? DEFAULT_CHAT_PAGE_LIMIT;
  return apiRequest<ChatHistoryResponse>(
    `/matches/${encodeURIComponent(matchId)}/chat?limit=${limit}`,
    {
      signal: options.signal,
    },
  );
}

export async function fetchOlderChatHistory(
  matchId: string,
  beforeSeq: number,
  options: { readonly limit?: number; readonly signal?: AbortSignal } = {},
): Promise<ChatHistoryResponse> {
  const limit = options.limit ?? DEFAULT_CHAT_PAGE_LIMIT;
  return apiRequest<ChatHistoryResponse>(
    `/matches/${encodeURIComponent(matchId)}/chat?before=${Math.max(0, Math.floor(beforeSeq))}&limit=${limit}`,
    {
      signal: options.signal,
    },
  );
}

export async function fetchChatHistorySince(
  matchId: string,
  sinceSeq: number,
  options: { readonly limit?: number; readonly signal?: AbortSignal } = {},
): Promise<ChatHistoryResponse> {
  const limit = options.limit ?? 100;
  return apiRequest<ChatHistoryResponse>(
    `/matches/${encodeURIComponent(matchId)}/chat?since=${Math.max(0, Math.floor(sinceSeq))}&limit=${limit}`,
    {
      signal: options.signal,
    },
  );
}

export async function sendChatMessage(
  matchId: string,
  params: { readonly text: string; readonly clientMessageId: string },
  token: string,
  signal?: AbortSignal,
): Promise<SendChatMessageResponse> {
  return apiRequest<SendChatMessageResponse>(
    `/matches/${encodeURIComponent(matchId)}/chat`,
    {
      method: 'POST',
      body: {
        text: params.text,
        clientMessageId: params.clientMessageId,
      },
      token,
      signal,
      timeoutMs: CHAT_SEND_TIMEOUT_MS,
      authContext: 'session',
    },
  );
}
