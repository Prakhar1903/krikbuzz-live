import { z } from 'zod';
import { AppError } from '../../utils/errors.js';

const STRICT_NON_NEGATIVE_INT_REGEX = /^(0|[1-9]\d*)$/;

export function parseSinceQueryParam(raw: unknown): number {
  if (raw === undefined) {
    return 0;
  }

  if (typeof raw !== 'string') {
    throw new AppError(
      400,
      'VALIDATION_ERROR',
      'Query parameter "since" must be a single non-negative integer.',
    );
  }

  if (!STRICT_NON_NEGATIVE_INT_REGEX.test(raw)) {
    throw new AppError(
      400,
      'VALIDATION_ERROR',
      'Query parameter "since" must be a non-negative integer without signs, decimals, or whitespace.',
    );
  }

  const parsed = Number(raw);
  if (!Number.isSafeInteger(parsed)) {
    throw new AppError(
      400,
      'VALIDATION_ERROR',
      'Query parameter "since" exceeds the maximum safe integer.',
    );
  }

  return parsed;
}

export function parseOptionalNonNegativeIntQueryParam(
  raw: unknown,
  name: string,
): number | undefined {
  if (raw === undefined) return undefined;
  if (typeof raw !== 'string' || !STRICT_NON_NEGATIVE_INT_REGEX.test(raw)) {
    throw new AppError(
      400,
      'VALIDATION_ERROR',
      `Query parameter "${name}" must be a non-negative integer.`,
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
  return parsed;
}

export function parseBoundedLimitQueryParam(
  raw: unknown,
  defaultValue: number,
  maximum: number,
): number {
  if (raw === undefined) return defaultValue;
  const parsed = parseOptionalNonNegativeIntQueryParam(raw, 'limit');
  if (parsed === undefined || parsed < 1 || parsed > maximum) {
    throw new AppError(
      400,
      'VALIDATION_ERROR',
      `Query parameter "limit" must be an integer between 1 and ${maximum}.`,
    );
  }
  return parsed;
}

export const emptySimulateBodySchema = z.preprocess(
  (val) => (val === undefined || val === null ? {} : val),
  z.strictObject({}),
);
