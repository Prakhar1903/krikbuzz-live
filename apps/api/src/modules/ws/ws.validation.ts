import type { IncomingMessage } from 'node:http';
import { AppError } from '../../utils/errors.js';
import { parseSinceQueryParam } from '../matches/matches.schemas.js';

export interface ParsedWsUpgradeQuery {
  readonly matchId: string;
  /** null means omitted -> start at current live edge (latestSeq). */
  readonly since: number | null;
  readonly subscribePredictions: boolean;
  readonly subscribeChat: boolean;
  readonly subscribeCommentary: boolean;
  readonly subscribeSummaries: boolean;
  /** null means omitted -> start at current chat live edge (latestChatSeq). */
  readonly chatSince: number | null;
  /** null means omitted -> start at current commentary live edge (latestCommentarySeq). */
  readonly commentarySince: number | null;
}

const VALID_MATCH_ID_REGEX = /^[a-zA-Z0-9_-]{1,64}$/;

export function parseWsUpgradeRequest(req: IncomingMessage): ParsedWsUpgradeQuery {
  const rawUrl = req.url ?? '/';
  const url = new URL(rawUrl, 'http://localhost');

  if (url.pathname !== '/ws') {
    throw new AppError(404, 'NOT_FOUND', 'WebSocket endpoint not found.');
  }

  const matchIdValues = url.searchParams.getAll('matchId');
  if (matchIdValues.length === 0) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Query parameter "matchId" is required.');
  }
  if (matchIdValues.length > 1) {
    throw new AppError(
      400,
      'VALIDATION_ERROR',
      'Duplicate query parameter "matchId" is not allowed.',
    );
  }

  const matchId = matchIdValues[0]!.trim();
  if (!VALID_MATCH_ID_REGEX.test(matchId)) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Query parameter "matchId" is invalid.');
  }

  const sinceValues = url.searchParams.getAll('since');
  if (sinceValues.length > 1) {
    throw new AppError(
      400,
      'VALIDATION_ERROR',
      'Duplicate query parameter "since" is not allowed.',
    );
  }

  const since =
    sinceValues.length === 0 ? null : parseSinceQueryParam(sinceValues[0]);

  const updatesValues = url.searchParams.getAll('updates');
  if (updatesValues.length > 1) {
    throw new AppError(
      400,
      'VALIDATION_ERROR',
      'Duplicate query parameter "updates" is not allowed.',
    );
  }
  let subscribePredictions = false;
  let subscribeChat = false;
  let subscribeCommentary = false;
  let subscribeSummaries = false;
  if (updatesValues.length === 1) {
    const rawUpdates = updatesValues[0]!;
    if (rawUpdates.length === 0) {
      throw new AppError(
        400,
        'VALIDATION_ERROR',
        'Query parameter "updates" cannot be empty.',
      );
    }
    const tokens = rawUpdates.split(',');
    const seen = new Set<string>();
    for (const token of tokens) {
      if (
        token !== 'predictions' &&
        token !== 'chat' &&
        token !== 'commentary' &&
        token !== 'summaries'
      ) {
        throw new AppError(
          400,
          'VALIDATION_ERROR',
          'Query parameter "updates" must contain only "predictions", "chat", "commentary", and/or "summaries".',
        );
      }
      if (seen.has(token)) {
        throw new AppError(
          400,
          'VALIDATION_ERROR',
          `Duplicate subscription "${token}" in "updates" is not allowed.`,
        );
      }
      seen.add(token);
      if (token === 'predictions') subscribePredictions = true;
      if (token === 'chat') subscribeChat = true;
      if (token === 'commentary') subscribeCommentary = true;
      if (token === 'summaries') subscribeSummaries = true;
    }
  }

  const chatSinceValues = url.searchParams.getAll('chatSince');
  if (chatSinceValues.length > 1) {
    throw new AppError(
      400,
      'VALIDATION_ERROR',
      'Duplicate query parameter "chatSince" is not allowed.',
    );
  }
  if (chatSinceValues.length === 1 && !subscribeChat) {
    throw new AppError(
      400,
      'VALIDATION_ERROR',
      'Query parameter "chatSince" requires "updates=chat".',
    );
  }
  const chatSince =
    chatSinceValues.length === 0 ? null : parseSinceQueryParam(chatSinceValues[0]);

  const commentarySinceValues = url.searchParams.getAll('commentarySince');
  if (commentarySinceValues.length > 1) {
    throw new AppError(
      400,
      'VALIDATION_ERROR',
      'Duplicate query parameter "commentarySince" is not allowed.',
    );
  }
  if (commentarySinceValues.length === 1 && !subscribeCommentary) {
    throw new AppError(
      400,
      'VALIDATION_ERROR',
      'Query parameter "commentarySince" requires "updates=commentary".',
    );
  }
  const commentarySince =
    commentarySinceValues.length === 0 ? null : parseSinceQueryParam(commentarySinceValues[0]);

  return {
    matchId,
    since,
    subscribePredictions,
    subscribeChat,
    subscribeCommentary,
    subscribeSummaries,
    chatSince,
    commentarySince,
  };
}
