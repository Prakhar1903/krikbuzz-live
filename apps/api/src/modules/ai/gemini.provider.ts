import type {
  AiTextProvider,
  StructuredGenerationRequest,
  StructuredGenerationResult,
} from './ai.types.js';

const GEMINI_API_BASE = 'https://generativelanguage.googleapis.com/v1beta/models';
const SAFE_MODEL_REGEX = /^[a-z0-9][a-z0-9.-]{1,63}$/i;

export type FetchLike = typeof fetch;

export interface GeminiProviderOptions {
  readonly apiKey?: string;
  readonly fetchImpl?: FetchLike;
}

interface GeminiGenerateContentResponse {
  readonly candidates?: ReadonlyArray<{
    readonly finishReason?: string;
    readonly content?: {
      readonly parts?: ReadonlyArray<{
        readonly text?: string;
        readonly functionCall?: unknown;
      }>;
    };
  }>;
  readonly promptFeedback?: {
    readonly blockReason?: string;
  };
}

function parseRetryAfterMs(headerValue: string | null): number | undefined {
  if (!headerValue) return undefined;
  const trimmed = headerValue.trim();
  if (/^\d+$/.test(trimmed)) {
    const seconds = Number(trimmed);
    if (Number.isFinite(seconds) && seconds >= 0) {
      return Math.min(2_147_483_647, seconds * 1000);
    }
  }
  const retryDate = Date.parse(trimmed);
  if (Number.isFinite(retryDate)) return Math.min(2_147_483_647, Math.max(0, retryDate - Date.now()));
  return undefined;
}

// Google resets daily request quotas at midnight Pacific, including DST changes.
function untilPacificMidnight(now: number): number {
  const date = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Los_Angeles' });
  const today = date.format(now);
  let low = now;
  let high = now + 26 * 3_600_000;
  while (high - low > 1000) {
    const mid = Math.floor((low + high) / 2);
    if (date.format(mid) === today) low = mid;
    else high = mid;
  }
  return high - now;
}

async function quotaDelay(response: Response): Promise<number | undefined> {
  let delay = parseRetryAfterMs(response.headers.get('retry-after')) ?? 0;
  // A billing failure needs account intervention. Allow one probe after 15 minutes.
  if (response.status === 402) delay = Math.max(delay, 900_000);
  try {
    const body = await response.json() as {
      error?: { details?: Array<{ retryDelay?: string; violations?: Array<{ quotaId?: string }> }> };
    };
    for (const detail of body.error?.details ?? []) {
      if (detail.violations?.some(v => /perday/i.test(v.quotaId ?? ''))) {
        delay = Math.max(delay, untilPacificMidnight(Date.now()));
      }
      const seconds = /^(\d+(?:\.\d+)?)s$/.exec(detail.retryDelay ?? '');
      if (seconds) delay = Math.max(delay, Math.ceil(Number(seconds[1]) * 1000));
    }
  } catch {
    // Keep the status and header even when a proxy returns a non-JSON body.
  }
  return Math.min(delay, 2_147_483_647) || undefined;
}

export function createGeminiProvider(options: GeminiProviderOptions): AiTextProvider {
  const fetchFn = options.fetchImpl ?? fetch;

  return {
    name: 'gemini',

    async generateStructuredJson(
      request: StructuredGenerationRequest,
    ): Promise<StructuredGenerationResult> {
      const startedAt = performance.now();
      const elapsed = () => Math.max(0, Math.round(performance.now() - startedAt));

      const apiKey = options.apiKey?.trim();
      if (!apiKey) {
        return { ok: false, reason: 'missing_api_key', diagnosticCategory: 'missing_api_key', durationMs: elapsed() };
      }

      if (!SAFE_MODEL_REGEX.test(request.model)) {
        return { ok: false, reason: 'invalid_model', diagnosticCategory: 'invalid_model', durationMs: elapsed() };
      }

      const url = `${GEMINI_API_BASE}/${encodeURIComponent(request.model)}:generateContent`;
      const controller = new AbortController();
      const timeoutTimer = setTimeout(() => {
        controller.abort(new DOMException('Gemini request timed out', 'TimeoutError'));
      }, request.timeoutMs);

      try {
        const response = await fetchFn(url, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-goog-api-key': apiKey,
          },
          redirect: 'error',
          signal: controller.signal,
          body: JSON.stringify({
            systemInstruction: {
              parts: [{ text: request.systemInstruction }],
            },
            contents: [
              {
                role: 'user',
                parts: [{ text: request.userText }],
              },
            ],
            generationConfig: {
              temperature: request.temperature ?? 0,
              candidateCount: 1,
              maxOutputTokens: request.maxOutputTokens ?? 64,
              responseMimeType: 'application/json',
              responseJsonSchema: request.responseJsonSchema,
            },
          }),
        });

        if (!response.ok) {
          if (response.status === 402 || response.status === 429) {
            return {
              ok: false,
              reason: 'rate_limited',
              diagnosticCategory: 'rate_limited',
              statusCode: response.status,
              retryAfterMs: await quotaDelay(response),
              durationMs: elapsed(),
            };
          }
          // Consume/cancel body safely without logging raw error payloads.
          try {
            await response.body?.cancel();
          } catch {
            // Ignore body cancel failure
          }

          if (response.status === 401 || response.status === 403) {
            return {
              ok: false,
              reason: 'auth_error',
              diagnosticCategory: 'auth_error',
              statusCode: response.status,
              durationMs: elapsed(),
            };
          }
          if (response.status === 400 || response.status === 404) {
            return {
              ok: false,
              reason: 'bad_request',
              diagnosticCategory: 'bad_request',
              statusCode: response.status,
              durationMs: elapsed(),
            };
          }
          return {
            ok: false,
            reason: 'provider_error',
            diagnosticCategory: response.status === 503 ? 'http_503' : 'provider_error',
            statusCode: response.status,
            durationMs: elapsed(),
          };
        }

        let payload: GeminiGenerateContentResponse | null = null;
        try {
          payload = (await response.json()) as GeminiGenerateContentResponse | null;
        } catch (parseErr) {
          const aborted =
            controller.signal.aborted ||
            (parseErr instanceof DOMException && (parseErr.name === 'TimeoutError' || parseErr.name === 'AbortError'));
          if (aborted) throw parseErr;
          return {
            ok: false,
            reason: 'empty_response',
            diagnosticCategory: 'empty_response',
            statusCode: response.status,
            durationMs: elapsed(),
          };
        }
        if (!payload || typeof payload !== 'object') {
          return { ok: false, reason: 'empty_response', diagnosticCategory: 'empty_response', statusCode: response.status, durationMs: elapsed() };
        }

        if (payload.promptFeedback?.blockReason) {
          return {
            ok: false,
            reason: 'safety_blocked',
            diagnosticCategory: 'safety_blocked',
            statusCode: response.status,
            durationMs: elapsed(),
          };
        }

        const candidates = payload.candidates;
        if (!Array.isArray(candidates) || candidates.length !== 1) {
          return { ok: false, reason: 'empty_response', diagnosticCategory: 'empty_response', statusCode: response.status, durationMs: elapsed() };
        }

        const candidate = candidates[0];
        if (!candidate) return { ok: false, reason: 'empty_response', diagnosticCategory: 'empty_response', statusCode: response.status, durationMs: elapsed() };
        const finishReason = candidate.finishReason;
        if (finishReason !== 'STOP') {
          if (finishReason === 'SAFETY' || finishReason === 'PROHIBITED_CONTENT') {
            return {
              ok: false,
              reason: 'safety_blocked',
              diagnosticCategory: 'safety_blocked',
              statusCode: response.status,
              finishReason,
              durationMs: elapsed(),
            };
          }
          return {
            ok: false,
            reason: 'unsupported_finish_reason',
            diagnosticCategory: 'unsupported_finish_reason',
            statusCode: response.status,
            finishReason,
            durationMs: elapsed(),
          };
        }

        const parts = candidate.content?.parts;
        if (!Array.isArray(parts) || parts.length === 0) {
          return { ok: false, reason: 'empty_response', diagnosticCategory: 'empty_response', statusCode: response.status, durationMs: elapsed() };
        }

        // Only final text may classify a message. A thought, tool call or mixed
        // payload cannot grant approval, even alongside a valid-looking answer.
        if (parts.some((part) =>
          !part || typeof part.text !== 'string' ||
          Object.keys(part).some((key) => key !== 'text' && key !== 'thoughtSignature')
        )) {
          return { ok: false, reason: 'empty_response', diagnosticCategory: 'empty_response', statusCode: response.status, durationMs: elapsed() };
        }

        const text = parts.map((part) => part.text).join('').trim();

        if (!text) {
          return { ok: false, reason: 'empty_response', diagnosticCategory: 'empty_response', statusCode: response.status, durationMs: elapsed() };
        }

        return {
          ok: true,
          rawJsonText: text,
          finishReason,
          durationMs: elapsed(),
        };
      } catch (err) {
        const isTimeoutOrAbort =
          controller.signal.aborted ||
          (err instanceof DOMException && (err.name === 'TimeoutError' || err.name === 'AbortError'));
        return {
          ok: false,
          reason: isTimeoutOrAbort ? 'timeout' : 'network_error',
          diagnosticCategory: isTimeoutOrAbort ? 'timeout' : 'network_error',
          durationMs: elapsed(),
        };
      } finally {
        clearTimeout(timeoutTimer);
      }
    },
  };
}
