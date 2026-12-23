import type { IncomingMessage } from 'node:http';
import { AppError } from '../../utils/errors.js';
import { parseSinceQueryParam } from '../matches/matches.schemas.js';

export interface ParsedWsUpgradeQuery {
  readonly matchId: string;
  /** null means omitted -> start at current live edge (latestSeq). */
  readonly since: number | null;
  readonly subscribePredictions: boolean;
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
  if (updatesValues.length === 1) {
    const rawUpdates = updatesValues[0]!;
    if (rawUpdates !== 'predictions') {
      throw new AppError(
        400,
        'VALIDATION_ERROR',
        'Query parameter "updates" must be "predictions".',
      );
    }
    subscribePredictions = true;
  }

  return {
    matchId,
    since,
    subscribePredictions,
  };
}
