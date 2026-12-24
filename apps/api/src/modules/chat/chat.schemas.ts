import { z } from 'zod';
import { AppError } from '../../utils/errors.js';

export const CHAT_MAX_CODE_POINTS = 300;
export const DEFAULT_CHAT_LIMIT = 30;
export const MAX_CHAT_LIMIT = 100;

// Tabs and line endings are normalized below. Reject other controls and lone surrogates.
const DISALLOWED_CONTROL_CHARS_REGEX = /[\x00-\x08\x0B\x0C\x0E-\x1F\x7F-\x9F\p{Cs}]/u;
const INVISIBLE_ONLY_STRIP_REGEX = /[\p{White_Space}\p{Cf}\p{Default_Ignorable_Code_Point}]/gu;

export function normalizeChatText(raw: string): {
  readonly text: string;
  readonly codePointLength: number;
  readonly hasVisibleContent: boolean;
  readonly hasDisallowedControlChars: boolean;
} {
  const hasDisallowedControlChars = DISALLOWED_CONTROL_CHARS_REGEX.test(raw);
  const normalized = raw
    .replace(/\r\n?/g, '\n')
    .replace(/\t/g, ' ')
    .replace(/^ +$/gm, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  const codePointLength = Array.from(normalized).length;
  const visible = normalized.replace(INVISIBLE_ONLY_STRIP_REGEX, '');
  const hasVisibleContent = visible.length > 0;

  return {
    text: normalized,
    codePointLength,
    hasVisibleContent,
    hasDisallowedControlChars,
  };
}

export const postChatMessageSchema = z
  .strictObject({
    text: z.string({ error: 'Message text must be a string.' }).superRefine((raw, ctx) => {
      const normalized = normalizeChatText(raw);
      if (normalized.hasDisallowedControlChars) {
        ctx.addIssue({
          code: 'custom',
          message: 'Message contains unsupported control characters.',
        });
        return;
      }
      if (!normalized.hasVisibleContent) {
        ctx.addIssue({
          code: 'custom',
          message: 'Message cannot be empty.',
        });
        return;
      }
      if (normalized.codePointLength > CHAT_MAX_CODE_POINTS) {
        ctx.addIssue({
          code: 'custom',
          message: `Message cannot exceed ${CHAT_MAX_CODE_POINTS} characters.`,
        });
      }
    }),
    clientMessageId: z.string().uuid('clientMessageId must be a valid UUID.').optional(),
  })
  .transform((val) => ({
    text: normalizeChatText(val.text).text,
    clientMessageId: val.clientMessageId,
  }));

const STRICT_NON_NEGATIVE_INT_REGEX = /^(0|[1-9]\d*)$/;

function parseStrictNonNegativeInt(
  raw: unknown,
  name: string,
  options: { readonly min: number; readonly max?: number },
): number | undefined {
  if (raw === undefined) {
    return undefined;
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

export interface ParsedChatHistoryQuery {
  readonly limit: number;
  readonly before?: number;
  readonly since?: number;
}

export function parseChatHistoryQuery(query: Record<string, unknown>): ParsedChatHistoryQuery {
  const limit =
    parseStrictNonNegativeInt(query.limit, 'limit', { min: 1, max: MAX_CHAT_LIMIT }) ??
    DEFAULT_CHAT_LIMIT;
  const before = parseStrictNonNegativeInt(query.before, 'before', { min: 0 });
  const since = parseStrictNonNegativeInt(query.since, 'since', { min: 0 });

  if (before !== undefined && since !== undefined) {
    throw new AppError(
      400,
      'VALIDATION_ERROR',
      'Query parameters "before" and "since" cannot be used together.',
    );
  }

  return { limit, before, since };
}
