import type { WsBallFrame, WsErrorFrame } from '../types/liveMatch';

export function buildMatchWebSocketUrl(
  matchId: string,
  since?: number,
  baseHref = window.location.href,
): string {
  const baseUrl = new URL(baseHref);
  const protocol = baseUrl.protocol === 'https:' ? 'wss:' : 'ws:';
  const url = new URL('/ws', baseUrl);
  url.protocol = protocol;

  const params = new URLSearchParams({ matchId });
  if (since !== undefined) {
    params.set('since', String(Math.max(0, Math.floor(since))));
  }
  url.search = params.toString();
  return url.toString();
}

export function computeReconnectDelayMs(attempt: number, jitterRatio = Math.random()): number {
  const baseMs = 500;
  const maxMs = 10_000;
  const expMs = Math.min(maxMs, baseMs * 2 ** Math.max(0, attempt));
  // Add +/-20% jitter so reconnecting clients do not synchronize retries.
  const jitter = expMs * 0.2 * (jitterRatio * 2 - 1);
  return Math.max(250, Math.round(expMs + jitter));
}

export type ParsedWsMessage = WsBallFrame | WsErrorFrame;

export function parseWsMessage(raw: unknown): ParsedWsMessage | null {
  if (typeof raw !== 'string') return null;
  try {
    const parsed = JSON.parse(raw) as { type?: unknown };
    if (parsed && typeof parsed === 'object') {
      if (parsed.type === 'ball') {
        return parsed as WsBallFrame;
      }
      if (parsed.type === 'error') {
        return parsed as WsErrorFrame;
      }
    }
    return null;
  } catch {
    return null;
  }
}
