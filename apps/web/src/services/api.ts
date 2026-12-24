import type { ApiErrorBody } from '@krikbuzz/shared';

export type ApiErrorKind =
  | 'invalid_credentials'
  | 'unauthorized'
  | 'forbidden'
  | 'conflict'
  | 'validation'
  | 'rate_limited'
  | 'not_found'
  | 'server'
  | 'network'
  | 'timeout'
  | 'unknown';

export interface ApiErrorDetail {
  path?: string;
  message: string;
}

export class ApiError extends Error {
  public readonly kind: ApiErrorKind;
  public readonly status: number | null;
  public readonly code: string;
  public readonly details: ApiErrorDetail[];
  public readonly retryAfterSeconds: number | null;

  constructor(params: {
    kind: ApiErrorKind;
    status: number | null;
    code: string;
    message: string;
    details?: ApiErrorDetail[];
    retryAfterSeconds?: number | null;
  }) {
    super(params.message);
    this.name = 'ApiError';
    this.kind = params.kind;
    this.status = params.status;
    this.code = params.code;
    this.details = params.details ?? [];
    this.retryAfterSeconds = params.retryAfterSeconds ?? null;
  }
}

export interface ApiRequestOptions {
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  body?: unknown;
  token?: string | null;
  signal?: AbortSignal;
  timeoutMs?: number;
  anonymousRead?: (headers: Headers) => void;
  authContext?: 'login' | 'session' | 'public';
}

const DEFAULT_TIMEOUT_MS = 12_000;

function isApiErrorBody(value: unknown): value is ApiErrorBody {
  if (typeof value !== 'object' || value === null || !('error' in value)) {
    return false;
  }
  const inner = (value as { error?: unknown }).error;
  return (
    typeof inner === 'object' &&
    inner !== null &&
    typeof (inner as { code?: unknown }).code === 'string' &&
    typeof (inner as { message?: unknown }).message === 'string'
  );
}

function parseDetails(raw: unknown): ApiErrorDetail[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter(
      (item): item is { path?: unknown; message: string } =>
        typeof item === 'object' &&
        item !== null &&
        typeof (item as { message?: unknown }).message === 'string',
    )
    .map((item) => ({
      path: typeof item.path === 'string' ? item.path : undefined,
      message: item.message,
    }));
}

function classifyHttpError(
  status: number,
  code: string,
  authContext: 'login' | 'session' | 'public',
): ApiErrorKind {
  if (status === 401) {
    if (authContext === 'login' || code === 'INVALID_CREDENTIALS') {
      return 'invalid_credentials';
    }
    return 'unauthorized';
  }
  if (status === 403) return 'forbidden';
  if (status === 404) return 'not_found';
  if (status === 409) return 'conflict';
  if (status === 429) return 'rate_limited';
  if (status === 400 || status === 422) return 'validation';
  if (status >= 500) return 'server';
  return 'unknown';
}

export function buildApiPath(path: string): string {
  const normalized = path.startsWith('/') ? path : `/${path}`;
  return normalized.startsWith('/api/') ? normalized : `/api${normalized}`;
}

export async function apiRequest<T>(path: string, options: ApiRequestOptions = {}): Promise<T> {
  const {
    method = 'GET',
    body,
    token,
    signal,
    timeoutMs = DEFAULT_TIMEOUT_MS,
    authContext = 'public',
  } = options;

  const controller = new AbortController();
  let timedOut = false;

  const onExternalAbort = () => controller.abort();
  if (signal) {
    if (signal.aborted) {
      controller.abort();
    } else {
      signal.addEventListener('abort', onExternalAbort, { once: true });
    }
  }

  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);

  const headers = new Headers();
  headers.set('Accept', 'application/json');

  if (body !== undefined) {
    headers.set('Content-Type', 'application/json');
  }

  // Only attach Authorization header to same-origin relative /api requests
  if (token) {
    headers.set('Authorization', `Bearer ${token}`);
  }

  let response: Response;
  let parsed: unknown = null;
  try {
    response = await fetch(buildApiPath(path), {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal: controller.signal,
      credentials: options.anonymousRead ? 'omit' : 'same-origin',
    });
    // Headers can arrive long before the body. Keep timeout and cancellation active.
    if (
      response.status !== 204 &&
      response.headers.get('content-type')?.includes('application/json')
    ) {
      try {
        parsed = await response.json();
      } catch (error) {
        if (!(error instanceof SyntaxError)) throw error;
      }
    }
  } catch (error) {
    if (timedOut) {
      throw new ApiError({
        kind: 'timeout',
        status: null,
        code: 'TIMEOUT',
        message: 'The request took too long to respond. Please try again.',
      });
    }
    if (error instanceof DOMException && error.name === 'AbortError') {
      throw error;
    }
    throw new ApiError({
      kind: 'network',
      status: null,
      code: 'NETWORK_ERROR',
      message:
        typeof navigator !== 'undefined' && navigator.onLine === false
          ? "You're offline. Check your connection and try again."
          : "Couldn't reach Krikbuzz right now. Please check your connection and try again.",
    });
  } finally {
    clearTimeout(timer);
    if (signal) {
      signal.removeEventListener('abort', onExternalAbort);
    }
  }

  if (!response.ok) {
    const retryAfterHeader = response.headers.get('Retry-After');
    let retryAfterSeconds: number | null = null;
    if (retryAfterHeader) {
      const trimmed = retryAfterHeader.trim();
      if (/^\d+$/.test(trimmed)) {
        retryAfterSeconds = Math.max(1, Number(trimmed));
      } else {
        const parsedDate = Date.parse(trimmed);
        if (Number.isFinite(parsedDate)) {
          retryAfterSeconds = Math.max(1, Math.ceil((parsedDate - Date.now()) / 1000));
        }
      }
    }

    if (isApiErrorBody(parsed)) {
      const code = parsed.error.code;
      throw new ApiError({
        kind: classifyHttpError(response.status, code, authContext),
        status: response.status,
        code,
        message: parsed.error.message,
        details: parseDetails(parsed.error.details),
        retryAfterSeconds,
      });
    }

    throw new ApiError({
      kind: classifyHttpError(response.status, 'HTTP_ERROR', authContext),
      status: response.status,
      code: 'HTTP_ERROR',
      retryAfterSeconds,
      message:
        response.status === 429
          ? 'Too many attempts. Please wait a moment and try again.'
          : response.status >= 500
            ? 'Something went wrong on our side. Please try again.'
            : 'Request could not be completed. Please try again.',
    });
  }

  if (parsed === null && response.status !== 204) {
    throw new ApiError({
      kind: 'unknown',
      status: response.status,
      code: 'INVALID_RESPONSE',
      message: 'Received an unexpected response from the server.',
    });
  }

  if (!token && method === 'GET' && !response.redirected) options.anonymousRead?.(response.headers);
  return parsed as T;
}
