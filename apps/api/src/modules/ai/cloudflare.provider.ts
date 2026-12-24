export const CLOUDFLARE_GRANITE_MODEL = '@cf/ibm-granite/granite-4.0-h-micro';
const CLOUDFLARE_API_ORIGIN = 'https://api.cloudflare.com';
const MAX_RESPONSE_BYTES = 64 * 1024;
const MAX_GENERATION_TOKENS = 96;

export interface CloudflareProviderConfig {
  readonly accountId: string;
  readonly apiToken: string;
  readonly model: string;
  readonly timeoutMs?: number;
}

export interface CloudflareInferenceRequest {
  readonly prompt: string;
  readonly maxTokens: number;
  readonly temperature: number;
  readonly responseFormat?: Readonly<Record<string, unknown>>;
}

export interface CloudflareInferenceResult {
  readonly text: string;
  readonly promptTokens: number | null;
  readonly completionTokens: number | null;
  readonly finishReason: string | null;
  readonly truncated: boolean;
  readonly latencyMs: number;
}

export type CloudflareProviderErrorCode =
  | 'INVALID_CONFIGURATION'
  | 'AUTHENTICATION_FAILED'
  | 'BILLING_REQUIRED'
  | 'QUOTA_EXCEEDED'
  | 'MODEL_UNAVAILABLE'
  | 'REQUEST_REJECTED'
  | 'PROVIDER_UNAVAILABLE'
  | 'REQUEST_TIMEOUT'
  | 'NETWORK_ERROR'
  | 'INVALID_RESPONSE';

export class CloudflareProviderError extends Error {
  public readonly code: CloudflareProviderErrorCode;
  public readonly status: number | null;
  public readonly retryAfterMs: number | null;

  constructor(
    code: CloudflareProviderErrorCode,
    message: string,
    status: number | null = null,
    retryAfterMs: number | null = null,
  ) {
    super(message);
    this.name = 'CloudflareProviderError';
    this.code = code;
    this.status = status;
    this.retryAfterMs = retryAfterMs;
  }
}

type JsonRecord = Record<string, unknown>;
type FetchImplementation = typeof fetch;

function isRecord(value: unknown): value is JsonRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function requiredNonEmptyString(value: string, field: string): string {
  if (typeof value !== 'string' || value.trim().length === 0 || /[\r\n]/.test(value)) {
    throw new CloudflareProviderError(
      'INVALID_CONFIGURATION',
      `Cloudflare ${field} is missing or invalid.`,
    );
  }
  return value.trim();
}

function parseTokenCount(value: unknown): number | null {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : null;
}

function getUsageCount(
  usage: JsonRecord,
  preferredKey: string,
  alternateKey: string,
): number | null {
  return parseTokenCount(usage[preferredKey]) ?? parseTokenCount(usage[alternateKey]);
}

function retryAfterMilliseconds(header: string | null, nowMs: number): number | null {
  if (!header) return null;
  const seconds = Number(header);
  if (Number.isFinite(seconds) && seconds >= 0) return Math.ceil(seconds * 1000);
  const dateMs = Date.parse(header);
  return Number.isFinite(dateMs) ? Math.max(0, dateMs - nowMs) : null;
}

function providerErrorForStatus(
  status: number,
  retryAfterMs: number | null,
): CloudflareProviderError {
  if (status === 401 || status === 403) {
    return new CloudflareProviderError(
      'AUTHENTICATION_FAILED',
      'Cloudflare rejected the benchmark credentials or permissions.',
      status,
      retryAfterMs,
    );
  }
  if (status === 402) {
    return new CloudflareProviderError(
      'BILLING_REQUIRED',
      'Cloudflare requires billing for this request; the benchmark stopped without retrying.',
      status,
      retryAfterMs,
    );
  }
  if (status === 429) {
    return new CloudflareProviderError(
      'QUOTA_EXCEEDED',
      'Cloudflare rate or usage quota was reached; the benchmark stopped without retrying.',
      status,
      retryAfterMs,
    );
  }
  if (status === 404) {
    return new CloudflareProviderError(
      'MODEL_UNAVAILABLE',
      'Cloudflare could not find or access the configured model.',
      status,
      retryAfterMs,
    );
  }
  if (status === 408 || status === 504) {
    return new CloudflareProviderError(
      'REQUEST_TIMEOUT',
      'Cloudflare did not complete the inference request in time.',
      status,
      retryAfterMs,
    );
  }
  if (status >= 500) {
    return new CloudflareProviderError(
      'PROVIDER_UNAVAILABLE',
      'Cloudflare Workers AI is temporarily unavailable.',
      status,
      retryAfterMs,
    );
  }
  return new CloudflareProviderError(
    'REQUEST_REJECTED',
    'Cloudflare rejected the inference request.',
    status,
    retryAfterMs,
  );
}

async function readBoundedBody(response: Response): Promise<string> {
  const reader = response.body?.getReader();
  if (!reader) return '';

  const chunks: Uint8Array[] = [];
  let totalBytes = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) {
        totalBytes += value.byteLength;
        if (totalBytes > MAX_RESPONSE_BYTES) {
          await reader.cancel();
          throw new CloudflareProviderError(
            'INVALID_RESPONSE',
            'Cloudflare response exceeded the benchmark size limit.',
            response.status,
          );
        }
        chunks.push(value);
      }
    }
  } finally {
    reader.releaseLock();
  }

  const bytes = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder().decode(bytes);
}

function parseInferenceResult(
  payload: unknown,
  latencyMs: number,
  status: number,
): CloudflareInferenceResult {
  if (!isRecord(payload)) {
    throw new CloudflareProviderError(
      'INVALID_RESPONSE',
      'Cloudflare returned an invalid response.',
      status,
    );
  }
  if (payload.success === false) {
    throw new CloudflareProviderError(
      'INVALID_RESPONSE',
      'Cloudflare reported an unsuccessful inference response.',
      status,
    );
  }

  const result = isRecord(payload.result) ? payload.result : payload;
  const firstChoice =
    Array.isArray(result.choices) && isRecord(result.choices[0]) ? result.choices[0] : null;
  const message = firstChoice && isRecord(firstChoice.message) ? firstChoice.message : null;
  const textCandidates = [result.response, message?.content, firstChoice?.text];
  const text = textCandidates.find(
    (candidate): candidate is string => typeof candidate === 'string',
  );
  if (!text || text.trim().length === 0) {
    throw new CloudflareProviderError(
      'INVALID_RESPONSE',
      'Cloudflare returned no generated commentary text.',
      status,
    );
  }

  const usage = isRecord(result.usage)
    ? result.usage
    : isRecord(payload.usage)
      ? payload.usage
      : null;
  const promptTokens = usage ? getUsageCount(usage, 'prompt_tokens', 'input_tokens') : null;
  const completionTokens = usage
    ? getUsageCount(usage, 'completion_tokens', 'output_tokens')
    : null;
  const rawFinishReason =
    firstChoice?.finish_reason ?? message?.finish_reason ?? result.finish_reason;
  const finishReason = typeof rawFinishReason === 'string' ? rawFinishReason : null;

  return {
    text,
    promptTokens,
    completionTokens,
    finishReason,
    truncated: finishReason === 'length' || finishReason === 'max_tokens',
    latencyMs,
  };
}

export function createCloudflareProvider(
  config: CloudflareProviderConfig,
  fetchImplementation: FetchImplementation = fetch,
): (request: CloudflareInferenceRequest) => Promise<CloudflareInferenceResult> {
  const accountId = requiredNonEmptyString(config.accountId, 'account ID');
  const apiToken = requiredNonEmptyString(config.apiToken, 'API token');
  if (!/^[\da-f]{32}$/i.test(accountId)) {
    throw new CloudflareProviderError(
      'INVALID_CONFIGURATION',
      'Cloudflare account ID must contain exactly 32 hexadecimal characters.',
    );
  }
  if (config.model !== CLOUDFLARE_GRANITE_MODEL) {
    throw new CloudflareProviderError(
      'INVALID_CONFIGURATION',
      'Only the approved IBM Granite 4.0 H Micro model is allowed in this benchmark.',
    );
  }
  if (apiToken.length > 4096) {
    throw new CloudflareProviderError('INVALID_CONFIGURATION', 'Cloudflare API token is invalid.');
  }
  const timeoutMs = config.timeoutMs ?? 15_000;
  if (!Number.isInteger(timeoutMs) || timeoutMs < 500 || timeoutMs > 30_000) {
    throw new CloudflareProviderError(
      'INVALID_CONFIGURATION',
      'Cloudflare benchmark timeout must be between 500 and 30000 milliseconds.',
    );
  }

  const endpoint = new URL(
    `/client/v4/accounts/${accountId}/ai/run/${CLOUDFLARE_GRANITE_MODEL}`,
    CLOUDFLARE_API_ORIGIN,
  );

  return async (request) => {
    if (
      typeof request.prompt !== 'string' ||
      request.prompt.trim().length === 0 ||
      request.prompt.length > 8_000
    ) {
      throw new CloudflareProviderError(
        'INVALID_CONFIGURATION',
        'Benchmark prompt must contain between 1 and 8000 characters.',
      );
    }
    if (
      !Number.isInteger(request.maxTokens) ||
      request.maxTokens < 1 ||
      request.maxTokens > MAX_GENERATION_TOKENS
    ) {
      throw new CloudflareProviderError(
        'INVALID_CONFIGURATION',
        `Benchmark maxTokens must be between 1 and ${MAX_GENERATION_TOKENS}.`,
      );
    }
    if (
      !Number.isFinite(request.temperature) ||
      request.temperature < 0 ||
      request.temperature > 0.3
    ) {
      throw new CloudflareProviderError(
        'INVALID_CONFIGURATION',
        'Benchmark temperature must be between 0 and 0.3.',
      );
    }

    const body: Record<string, unknown> = {
      messages: [{ role: 'user', content: request.prompt }],
      max_tokens: request.maxTokens,
      temperature: request.temperature,
    };
    if (request.responseFormat) body.response_format = request.responseFormat;

    const controller = new AbortController();
    const startedAt = performance.now();
    let timedOut = false;
    const timeout = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, timeoutMs);

    try {
      const response = await fetchImplementation(endpoint, {
        method: 'POST',
        headers: {
          authorization: `Bearer ${apiToken}`,
          'content-type': 'application/json',
          accept: 'application/json',
        },
        body: JSON.stringify(body),
        redirect: 'manual',
        signal: controller.signal,
      });

      const retryAfterMs = retryAfterMilliseconds(response.headers.get('retry-after'), Date.now());
      if (response.status < 200 || response.status >= 300) {
        throw providerErrorForStatus(response.status, retryAfterMs);
      }
      if (response.redirected) {
        throw new CloudflareProviderError(
          'INVALID_RESPONSE',
          'Cloudflare unexpectedly redirected the inference request.',
          response.status,
        );
      }

      const contentType = response.headers.get('content-type')?.toLowerCase() ?? '';
      if (!contentType.startsWith('application/json')) {
        throw new CloudflareProviderError(
          'INVALID_RESPONSE',
          'Cloudflare returned an unexpected content type.',
          response.status,
        );
      }

      const responseText = await readBoundedBody(response);
      if (responseText.trim().length === 0) {
        throw new CloudflareProviderError(
          'INVALID_RESPONSE',
          'Cloudflare returned an empty response body.',
          response.status,
        );
      }

      let payload: unknown;
      try {
        payload = JSON.parse(responseText);
      } catch {
        throw new CloudflareProviderError(
          'INVALID_RESPONSE',
          'Cloudflare returned malformed JSON.',
          response.status,
        );
      }
      return parseInferenceResult(
        payload,
        Math.round(performance.now() - startedAt),
        response.status,
      );
    } catch (error) {
      if (error instanceof CloudflareProviderError) throw error;
      if (timedOut || (error instanceof Error && error.name === 'AbortError')) {
        throw new CloudflareProviderError(
          'REQUEST_TIMEOUT',
          'Cloudflare inference exceeded the configured timeout.',
        );
      }
      throw new CloudflareProviderError(
        'NETWORK_ERROR',
        'Cloudflare inference failed due to a network error.',
      );
    } finally {
      clearTimeout(timeout);
    }
  };
}
