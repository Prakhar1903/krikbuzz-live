import { AppError } from '../../utils/errors.js';

export const DEFAULT_LEADERBOARD_LIMIT = 50;
export const MAX_LEADERBOARD_LIMIT = 100;

const STRICT_NON_NEGATIVE_INT_REGEX = /^(0|[1-9]\d*)$/;

function parseStrictIntParam(
  raw: unknown,
  name: string,
  options: { readonly defaultValue: number; readonly min: number; readonly max?: number },
): number {
  if (raw === undefined) {
    return options.defaultValue;
  }

  if (typeof raw !== 'string') {
    throw new AppError(
      400,
      'VALIDATION_ERROR',
      `Query parameter "${name}" must be a single integer.`,
    );
  }

  if (!STRICT_NON_NEGATIVE_INT_REGEX.test(raw)) {
    throw new AppError(
      400,
      'VALIDATION_ERROR',
      `Query parameter "${name}" must be a non-negative integer without signs, decimals, or whitespace.`,
    );
  }

  const parsed = Number(raw);
  if (!Number.isSafeInteger(parsed)) {
    throw new AppError(
      400,
      'VALIDATION_ERROR',
      `Query parameter "${name}" exceeds the maximum safe integer.`,
    );
  }

  if (parsed < options.min) {
    throw new AppError(
      400,
      'VALIDATION_ERROR',
      `Query parameter "${name}" must be at least ${options.min}.`,
    );
  }

  if (options.max !== undefined && parsed > options.max) {
    throw new AppError(
      400,
      'VALIDATION_ERROR',
      `Query parameter "${name}" must not exceed ${options.max}.`,
    );
  }

  return parsed;
}

export function parseLeaderboardQuery(query: {
  readonly limit?: unknown;
  readonly offset?: unknown;
}): { readonly limit: number; readonly offset: number } {
  const limit = parseStrictIntParam(query.limit, 'limit', {
    defaultValue: DEFAULT_LEADERBOARD_LIMIT,
    min: 1,
    max: MAX_LEADERBOARD_LIMIT,
  });
  const offset = parseStrictIntParam(query.offset, 'offset', {
    defaultValue: 0,
    min: 0,
  });
  return { limit, offset };
}
