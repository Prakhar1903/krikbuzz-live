import type { WsChatMessageFrame, WsChatResetFrame } from '../types/chat';
import type { WsInningsSummaryUpdatedFrame } from '../types/inningsSummary';
import type {
  WsBallFrame,
  CommentaryRecoveryResponse,
  WsCommentaryResetFrame,
  WsCommentaryUpdatedFrame,
  WsErrorFrame,
} from '../types/liveMatch';
import type { PredictionUpdateReason, WsPredictionsUpdatedFrame } from '../types/predictions';

export interface MatchWebSocketUrlOptions {
  readonly subscribePredictions?: boolean;
  readonly subscribeChat?: boolean;
  readonly subscribeCommentary?: boolean;
  readonly subscribeSummaries?: boolean;
  readonly chatSince?: number;
  readonly commentarySince?: number;
}

export function buildMatchWebSocketUrl(
  matchId: string,
  since?: number,
  baseHref = window.location.href,
  options?: MatchWebSocketUrlOptions,
): string {
  const baseUrl = new URL(baseHref);
  const protocol = baseUrl.protocol === 'https:' ? 'wss:' : 'ws:';
  const url = new URL('/ws', baseUrl);
  url.protocol = protocol;

  const params = new URLSearchParams({ matchId });
  if (since !== undefined) {
    params.set('since', String(Math.max(0, Math.floor(since))));
  }
  const updates: string[] = [];
  if (options?.subscribePredictions) {
    updates.push('predictions');
  }
  if (options?.subscribeChat) {
    updates.push('chat');
  }
  if (options?.subscribeCommentary) {
    updates.push('commentary');
  }
  if (options?.subscribeSummaries) {
    updates.push('summaries');
  }
  if (updates.length > 0) {
    params.set('updates', updates.join(','));
  }
  if (options?.subscribeChat && options.chatSince !== undefined) {
    params.set('chatSince', String(Math.max(0, Math.floor(options.chatSince))));
  }
  if (options?.subscribeCommentary && options.commentarySince !== undefined) {
    params.set('commentarySince', String(Math.max(0, Math.floor(options.commentarySince))));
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

const VALID_PREDICTION_REASONS: ReadonlySet<PredictionUpdateReason> = new Set([
  'over_started',
  'over_completed',
  'innings_completed',
  'match_completed',
  'cycle_aborted',
]);

function isValidPredictionsUpdatedFrame(value: Record<string, unknown>): boolean {
  return (
    typeof value.matchId === 'string' &&
    value.matchId.length > 0 &&
    typeof value.asOfSeq === 'number' &&
    Number.isSafeInteger(value.asOfSeq) &&
    value.asOfSeq >= 0 &&
    typeof value.cycleNumber === 'number' &&
    Number.isSafeInteger(value.cycleNumber) &&
    value.cycleNumber >= 1 &&
    (value.innings === 1 || value.innings === 2) &&
    typeof value.over === 'number' &&
    Number.isSafeInteger(value.over) &&
    value.over >= 0 &&
    value.over <= 19 &&
    typeof value.reason === 'string' &&
    VALID_PREDICTION_REASONS.has(value.reason as PredictionUpdateReason) &&
    typeof value.leaderboardChanged === 'boolean'
  );
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0;
}

function isValidChatMessageFrame(value: Record<string, unknown>): boolean {
  if (
    !isNonEmptyString(value.matchId) ||
    typeof value.chatSeq !== 'number' ||
    !Number.isSafeInteger(value.chatSeq) ||
    value.chatSeq < 1
  ) {
    return false;
  }

  const msg = value.message as Record<string, unknown> | null | undefined;
  if (!msg || typeof msg !== 'object') return false;

  if (
    !isNonEmptyString(msg.id) ||
    msg.matchId !== value.matchId ||
    msg.chatSeq !== value.chatSeq ||
    typeof msg.text !== 'string' ||
    !isNonEmptyString(msg.createdAt) ||
    Number.isNaN(Date.parse(msg.createdAt))
  ) {
    return false;
  }

  const author = msg.author as Record<string, unknown> | null | undefined;
  if (!author || typeof author !== 'object') return false;
  return isNonEmptyString(author.id) && isNonEmptyString(author.name);
}

function isValidChatResetFrame(value: Record<string, unknown>): boolean {
  return (
    isNonEmptyString(value.matchId) &&
    value.reason === 'CURSOR_AHEAD' &&
    typeof value.latestChatSeq === 'number' &&
    Number.isSafeInteger(value.latestChatSeq) &&
    value.latestChatSeq >= 0
  );
}

function isValidCommentaryUpdatedFrame(value: Record<string, unknown>): boolean {
  if (
    !isNonEmptyString(value.matchId) ||
    typeof value.cycleNumber !== 'number' ||
    !Number.isSafeInteger(value.cycleNumber) ||
    value.cycleNumber < 1 ||
    typeof value.commentarySeq !== 'number' ||
    !Number.isSafeInteger(value.commentarySeq) ||
    value.commentarySeq < 1 ||
    typeof value.ballSeq !== 'number' ||
    !Number.isSafeInteger(value.ballSeq) ||
    value.ballSeq < 1 ||
    typeof value.commentary !== 'string' ||
    value.commentary.trim().length === 0
  ) {
    return false;
  }

  return (
    (value.commentaryStatus === 'ready' && value.source === 'ai') ||
    (value.commentaryStatus === 'failed' && value.source === 'fallback')
  );
}

export function validateCommentaryPage(
  page: CommentaryRecoveryResponse,
  matchId: string,
  cursor: number,
): WsCommentaryUpdatedFrame[] {
  const end = cursor + page.updates.length;
  if (
    page.matchId !== matchId || !Number.isSafeInteger(page.latestCommentarySeq) ||
    end > page.latestCommentarySeq || page.pagination.nextSince !== end ||
    page.pagination.hasMore !== (end < page.latestCommentarySeq) ||
    (page.pagination.hasMore && !page.updates.length)
  ) throw new Error('Invalid commentary page');
  return page.updates.map((update, index) => {
    if (update.matchId !== matchId || update.commentarySeq !== cursor + index + 1 ||
        !isValidCommentaryUpdatedFrame({ ...update })) {
      throw new Error('Invalid commentary update');
    }
    return { ...update, type: 'commentary_updated' };
  });
}

function isValidCommentaryResetFrame(value: Record<string, unknown>): boolean {
  return (
    isNonEmptyString(value.matchId) &&
    value.reason === 'CURSOR_AHEAD' &&
    typeof value.latestCommentarySeq === 'number' &&
    Number.isSafeInteger(value.latestCommentarySeq) &&
    value.latestCommentarySeq >= 0
  );
}

export type ParsedWsMessage =
  | WsBallFrame
  | WsErrorFrame
  | WsPredictionsUpdatedFrame
  | WsChatMessageFrame
  | WsChatResetFrame
  | WsCommentaryUpdatedFrame
  | WsCommentaryResetFrame
  | WsInningsSummaryUpdatedFrame;

function isValidInningsSummaryUpdatedFrame(value: Record<string, unknown>): boolean {
  return (
    typeof value.matchId === 'string' &&
    value.matchId.length > 0 &&
    typeof value.cycleNumber === 'number' &&
    Number.isInteger(value.cycleNumber) &&
    value.cycleNumber >= 1 &&
    (value.innings === 1 || value.innings === 2) &&
    typeof value.endSeq === 'number' &&
    Number.isSafeInteger(value.endSeq) &&
    value.endSeq > 0 &&
    (value.status === 'ready' || value.status === 'fallback') &&
    (value.source === 'gemini' || value.source === 'deterministic') &&
    typeof value.revision === 'number' &&
    Number.isInteger(value.revision) &&
    value.revision >= 0
  );
}

export function parseWsMessage(raw: unknown): ParsedWsMessage | null {
  if (typeof raw !== 'string') return null;
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown> | null;
    if (parsed && typeof parsed === 'object') {
      if (parsed.type === 'ball') {
        return parsed as unknown as WsBallFrame;
      }
      if (parsed.type === 'error') {
        return parsed as unknown as WsErrorFrame;
      }
      if (parsed.type === 'predictions_updated') {
        return isValidPredictionsUpdatedFrame(parsed)
          ? (parsed as unknown as WsPredictionsUpdatedFrame)
          : null;
      }
      if (parsed.type === 'chat_message') {
        return isValidChatMessageFrame(parsed)
          ? (parsed as unknown as WsChatMessageFrame)
          : null;
      }
      if (parsed.type === 'chat_reset') {
        return isValidChatResetFrame(parsed)
          ? (parsed as unknown as WsChatResetFrame)
          : null;
      }
      if (parsed.type === 'commentary_updated') {
        return isValidCommentaryUpdatedFrame(parsed)
          ? (parsed as unknown as WsCommentaryUpdatedFrame)
          : null;
      }
      if (parsed.type === 'commentary_reset') {
        return isValidCommentaryResetFrame(parsed)
          ? (parsed as unknown as WsCommentaryResetFrame)
          : null;
      }
      if (parsed.type === 'innings_summary_updated') {
        return isValidInningsSummaryUpdatedFrame(parsed)
          ? (parsed as unknown as WsInningsSummaryUpdatedFrame)
          : null;
      }
    }
    return null;
  } catch {
    return null;
  }
}
