import { describe, expect, it, vi } from 'vitest';
import { createGeminiProvider, type FetchLike } from '../../src/modules/ai/gemini.provider.js';

describe('Gemini AI Provider', () => {
  const sampleSchema = {
    type: 'object',
    properties: { classification: { type: 'string', enum: ['safe', 'harassment'] } },
    required: ['classification'],
    additionalProperties: false,
  };

  it('constructs a secure HTTPS request with header auth and separated system/user content', async () => {
    let capturedUrl = '';
    let capturedInit: RequestInit | undefined;

    const mockFetch: FetchLike = async (input, init) => {
      capturedUrl = String(input);
      capturedInit = init;
      return new Response(
        JSON.stringify({
          candidates: [
            {
              finishReason: 'STOP',
              content: { parts: [{ text: '{"classification":"safe"}' }] },
            },
          ],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    };

    const provider = createGeminiProvider({ apiKey: 'test-key-123', fetchImpl: mockFetch });
    const res = await provider.generateStructuredJson({
      model: 'gemini-3.5-flash-lite',
      systemInstruction: 'Classify this message.',
      userText: 'What a six!',
      responseJsonSchema: sampleSchema,
      timeoutMs: 2500,
    });

    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.rawJsonText).toBe('{"classification":"safe"}');
    }

    expect(capturedUrl).toBe(
      'https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent',
    );
    expect(capturedUrl).not.toContain('test-key-123');
    expect(capturedInit?.method).toBe('POST');
    expect(capturedInit?.redirect).toBe('error');

    const headers = capturedInit?.headers as Record<string, string>;
    expect(headers['x-goog-api-key']).toBe('test-key-123');
    expect(headers['Content-Type']).toBe('application/json');

    const body = JSON.parse(String(capturedInit?.body));
    expect(body.systemInstruction).toEqual({ parts: [{ text: 'Classify this message.' }] });
    expect(body.contents).toEqual([{ role: 'user', parts: [{ text: 'What a six!' }] }]);
    expect(body.generationConfig).toMatchObject({
      temperature: 0,
      candidateCount: 1,
      responseMimeType: 'application/json',
      responseJsonSchema: sampleSchema,
    });
  });

  it('rejects missing API key and invalid model identifiers before making network calls', async () => {
    let called = false;
    const mockFetch: FetchLike = async () => {
      called = true;
      return new Response('{}', { status: 200 });
    };

    const noKey = createGeminiProvider({ apiKey: '', fetchImpl: mockFetch });
    expect(
      await noKey.generateStructuredJson({
        model: 'gemini-3.5-flash-lite',
        systemInstruction: 'sys',
        userText: 'hi',
        responseJsonSchema: sampleSchema,
        timeoutMs: 1000,
      }),
    ).toMatchObject({ ok: false, reason: 'missing_api_key' });

    const withKey = createGeminiProvider({ apiKey: 'key', fetchImpl: mockFetch });
    expect(
      await withKey.generateStructuredJson({
        model: '../evil/endpoint',
        systemInstruction: 'sys',
        userText: 'hi',
        responseJsonSchema: sampleSchema,
        timeoutMs: 1000,
      }),
    ).toMatchObject({ ok: false, reason: 'invalid_model' });

    expect(called).toBe(false);
  });

  it('maps HTTP 400/401/403/404/429/500/503 and malformed/blocked provider responses safely', async () => {
    const makeProvider = (handler: FetchLike) =>
      createGeminiProvider({ apiKey: 'key', fetchImpl: handler });

    const call = (p: ReturnType<typeof createGeminiProvider>, timeoutMs = 1500) =>
      p.generateStructuredJson({
        model: 'gemini-3.5-flash-lite',
        systemInstruction: 'sys',
        userText: 'hi',
        responseJsonSchema: sampleSchema,
        timeoutMs,
      });

    expect(await call(makeProvider(async () => new Response('', { status: 400 })))).toMatchObject({
      ok: false,
      reason: 'bad_request',
      statusCode: 400,
    });
    expect(await call(makeProvider(async () => new Response('', { status: 401 })))).toMatchObject({
      ok: false,
      reason: 'auth_error',
      statusCode: 401,
    });
    expect(await call(makeProvider(async () => new Response('', { status: 403 })))).toMatchObject({
      ok: false,
      reason: 'auth_error',
      statusCode: 403,
    });
    expect(await call(makeProvider(async () => new Response('', { status: 404 })))).toMatchObject({
      ok: false,
      reason: 'bad_request',
      statusCode: 404,
    });
    expect(
      await call(
        makeProvider(async () => new Response('', { status: 429, headers: { 'Retry-After': '7' } })),
      ),
    ).toMatchObject({
      ok: false,
      reason: 'rate_limited',
      statusCode: 429,
      retryAfterMs: 7000,
    });
    expect(await call(makeProvider(async () => new Response('', { status: 503 })))).toMatchObject({
      ok: false,
      reason: 'provider_error',
      statusCode: 503,
    });
    expect(
      await call(makeProvider(async () => Promise.reject(new Error('ECONNRESET')))),
    ).toMatchObject({ ok: false, reason: 'network_error' });

    // Empty / multi-candidate / tool-call / safety / truncated finishReason
    expect(await call(makeProvider(async () => Response.json({ candidates: [] })))).toMatchObject({
      ok: false,
      reason: 'empty_response',
    });
    expect(
      await call(
        makeProvider(async () =>
          Response.json({
            candidates: [
              { finishReason: 'STOP', content: { parts: [{ text: '{}' }] } },
              { finishReason: 'STOP', content: { parts: [{ text: '{}' }] } },
            ],
          }),
        ),
      ),
    ).toMatchObject({ ok: false, reason: 'empty_response' });
    expect(
      await call(
        makeProvider(async () =>
          Response.json({
            candidates: [{ finishReason: 'STOP', content: { parts: [{ functionCall: {} }] } }],
          }),
        ),
      ),
    ).toMatchObject({ ok: false, reason: 'empty_response' });
    expect(
      await call(
        makeProvider(async () =>
          Response.json({
            candidates: [{ finishReason: 'MAX_TOKENS', content: { parts: [{ text: '{"class' }] } }],
          }),
        ),
      ),
    ).toMatchObject({ ok: false, reason: 'unsupported_finish_reason', finishReason: 'MAX_TOKENS' });
    expect(
      await call(
        makeProvider(async () =>
          Response.json({
            promptFeedback: { blockReason: 'SAFETY' },
          }),
        ),
      ),
    ).toMatchObject({ ok: false, reason: 'safety_blocked' });
  });

  it('rejects missing completion status and non-answer parts even beside valid text', async () => {
    const answer = { text: '{"classification":"safe"}' };
    for (const candidate of [
      { content: { parts: [answer] } },
      { finishReason: 'STOP', content: { parts: [{ ...answer, thought: true }] } },
      { finishReason: 'STOP', content: { parts: [answer, { executableCode: {} }] } },
      { finishReason: 'STOP', content: { parts: [answer, { text: 42 }] } },
    ]) {
      const provider = createGeminiProvider({
        apiKey: 'test',
        fetchImpl: async () => Response.json({ candidates: [candidate] }),
      });
      expect(await provider.generateStructuredJson({
        model: 'gemini-3.5-flash-lite', systemInstruction: 'sys', userText: 'hi',
        responseJsonSchema: sampleSchema, timeoutMs: 500,
      })).toMatchObject({ ok: false });
    }
  });

  it('aborts a stalled response body after receiving headers', async () => {
    const provider = createGeminiProvider({
      apiKey: 'test',
      fetchImpl: async (_, init) => new Response(new ReadableStream({
        start(controller) {
          init?.signal?.addEventListener('abort', () => controller.error(init.signal?.reason), { once: true });
        },
      })),
    });
    expect(await provider.generateStructuredJson({
      model: 'gemini-3.5-flash-lite', systemInstruction: 'sys', userText: 'hi',
      responseJsonSchema: sampleSchema, timeoutMs: 40,
    })).toMatchObject({ ok: false, reason: 'timeout' });
  });

  it('aborts and returns timeout when headers stall beyond timeoutMs', async () => {
    const stalledHeadersFetch: FetchLike = (_url, init) =>
      new Promise((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => reject(init.signal?.reason), { once: true });
      });

    const p = createGeminiProvider({ apiKey: 'key', fetchImpl: stalledHeadersFetch });
    const res = await p.generateStructuredJson({
      model: 'gemini-3.5-flash-lite',
      systemInstruction: 'sys',
      userText: 'hi',
      responseJsonSchema: sampleSchema,
      timeoutMs: 40,
    });
    expect(res).toMatchObject({ ok: false, reason: 'timeout' });
  });
});

it('respects longer Retry-After, structured delays and Pacific daily resets', async () => {
  vi.useFakeTimers();
  try {
    vi.setSystemTime(new Date('2026-03-08T08:00:00Z')); // 23-hour spring-forward day
    for (const [detail, expected] of [
      [{}, 120_000],
      [{ retryDelay: '180.5s' }, 180_500],
      [{ violations: [{ quotaId: 'GenerateRequestsPerDayPerProjectPerModel' }] }, 23 * 3600_000],
    ] as const) {
      const provider = createGeminiProvider({
        apiKey: 'fixture',
        fetchImpl: async () => new Response(JSON.stringify({ error: { details: [detail] } }), {
          status: 429, headers: { 'Retry-After': '120' },
        }),
      });
      const result = await provider.generateStructuredJson({
        model: 'test', systemInstruction: '', userText: '', responseJsonSchema: {}, timeoutMs: 5000,
      });
      if (result.ok) throw new Error('Expected quota failure');
      expect(result.retryAfterMs).toBeGreaterThanOrEqual(expected);
      expect(result.retryAfterMs).toBeLessThan(expected + 1000);
    }
  } finally {
    vi.useRealTimers();
  }
});
