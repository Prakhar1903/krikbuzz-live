import type { AskContextHint, AskMatchResponse } from '../types/ask';
import { apiRequest, ApiError } from './api';

export const ASK_MAX_QUESTION_LENGTH = 300;
export const ASK_REQUEST_TIMEOUT_MS = 15_000;

const VALID_STATUSES = new Set([
  'answered',
  'unsupported',
  'unavailable',
  'clarification_required',
]);

function sanitizeContext(ctx?: AskContextHint): AskContextHint | undefined {
  if (!ctx) return undefined;
  const out: {
    cycleNumber?: number;
    playerId?: string;
    teamId?: 'india' | 'australia';
    innings?: 1 | 2;
  } = {};
  if (typeof ctx.cycleNumber === 'number' && Number.isSafeInteger(ctx.cycleNumber) && ctx.cycleNumber > 0) {
    out.cycleNumber = ctx.cycleNumber;
  }
  if (typeof ctx.playerId === 'string' && ctx.playerId.trim().length > 0 && ctx.playerId.length <= 32) {
    out.playerId = ctx.playerId.trim();
  }
  if (ctx.teamId === 'india' || ctx.teamId === 'australia') {
    out.teamId = ctx.teamId;
  }
  if (ctx.innings === 1 || ctx.innings === 2) {
    out.innings = ctx.innings;
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

export function validateAskMatchResponse(raw: unknown, expectedMatchId: string): AskMatchResponse | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  if (typeof obj.answer !== 'string' || obj.answer.trim().length === 0) return null;
  if (typeof obj.status !== 'string' || !VALID_STATUSES.has(obj.status)) return null;
  if (typeof obj.matchId !== 'string' || obj.matchId !== expectedMatchId) return null;
  if (typeof obj.asOfSeq !== 'number' || !Number.isSafeInteger(obj.asOfSeq) || obj.asOfSeq < 0) return null;

  const evidence = Array.isArray(obj.evidence)
    ? obj.evidence.filter(
        (c): c is AskMatchResponse['evidence'][number] =>
          Boolean(c) &&
          typeof c === 'object' &&
          typeof (c as { type?: unknown }).type === 'string' &&
          typeof (c as { label?: unknown }).label === 'string' &&
          (c.sublabel === undefined || typeof c.sublabel === 'string') &&
          Array.isArray(c.stats) &&
          c.stats.every((stat: unknown) =>
            stat !== null && typeof stat === 'object' &&
            'label' in stat && typeof stat.label === 'string' &&
            'value' in stat && typeof stat.value === 'string' && stat.value.trim().length > 0
          ),
      )
    : [];

  const suggestions = Array.isArray(obj.suggestions)
    ? Array.from(
        new Set(
          obj.suggestions
            .filter((s): s is string => typeof s === 'string' && s.trim().length > 0)
            .map((s) => s.trim()),
        ),
      )
    : [];

  const ctx =
    obj.context && typeof obj.context === 'object'
      ? sanitizeContext(obj.context as AskContextHint)
      : undefined;

  return {
    answer: obj.answer,
    status: obj.status as AskMatchResponse['status'],
    intent: typeof obj.intent === 'string' ? obj.intent : 'UNKNOWN',
    matchId: obj.matchId,
    cycleNumber:
      typeof obj.cycleNumber === 'number' && Number.isSafeInteger(obj.cycleNumber) && obj.cycleNumber > 0
        ? obj.cycleNumber
        : null,
    innings: obj.innings === 1 || obj.innings === 2 ? obj.innings : null,
    asOfSeq: obj.asOfSeq,
    source: obj.source === 'match_data' ? 'match_data' : 'unavailable',
    interpretation:
      obj.interpretation === 'gemini' || obj.interpretation === 'deterministic'
        ? obj.interpretation
        : 'fallback',
    evidence,
    suggestions,
    ...(ctx?.cycleNumber && ctx.cycleNumber === obj.cycleNumber ? { context: ctx } : {}),
  };
}

export async function askMatchQuestion(params: {
  readonly matchId: string;
  readonly question: string;
  readonly context?: AskContextHint;
  readonly token?: string | null;
  readonly signal?: AbortSignal;
  readonly timeoutMs?: number;
}): Promise<AskMatchResponse> {
  const trimmed = params.question.trim();
  if (trimmed.length === 0) {
    throw new ApiError({
      kind: 'validation',
      status: 400,
      code: 'VALIDATION_ERROR',
      message: 'Please enter a question.',
    });
  }
  if (trimmed.length > ASK_MAX_QUESTION_LENGTH) {
    throw new ApiError({
      kind: 'validation',
      status: 400,
      code: 'VALIDATION_ERROR',
      message: `Question cannot exceed ${ASK_MAX_QUESTION_LENGTH} characters.`,
    });
  }

  const cleanContext = sanitizeContext(params.context);
  const raw = await apiRequest<unknown>(
    `/api/matches/${encodeURIComponent(params.matchId)}/ask`,
    {
      method: 'POST',
      body: {
        question: trimmed,
        ...(cleanContext ? { context: cleanContext } : {}),
      },
      token: params.token,
      signal: params.signal,
      timeoutMs: params.timeoutMs ?? ASK_REQUEST_TIMEOUT_MS,
      authContext: params.token ? 'session' : 'public',
    },
  );

  const validated = validateAskMatchResponse(raw, params.matchId);
  if (!validated) {
    throw new ApiError({
      kind: 'unknown',
      status: 500,
      code: 'MALFORMED_ASK_RESPONSE',
      message: 'Received an unexpected response format from Ask the Match.',
    });
  }

  return validated;
}
