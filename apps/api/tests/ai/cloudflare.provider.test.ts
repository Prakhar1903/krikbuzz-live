import { describe, expect, it, vi } from 'vitest';
import {
  CLOUDFLARE_GRANITE_MODEL,
  CloudflareProviderError,
  createCloudflareProvider,
} from '../../src/modules/ai/cloudflare.provider.js';

const config = {
  accountId: '0123456789abcdef0123456789abcdef',
  apiToken: 'test-token-never-logged',
  model: CLOUDFLARE_GRANITE_MODEL,
};

function jsonResponse(payload: unknown, status: number = 200): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8' },
  });
}

describe('Cloudflare Granite benchmark provider', () => {
  it('uses the fixed Cloudflare endpoint, bearer auth, approved model, and bounded request fields', async () => {
    const fetchMock = vi.fn<typeof fetch>(async () =>
      jsonResponse({
        result: {
          response: 'S1|A dot ball for Ari.',
          usage: { prompt_tokens: 14, completion_tokens: 7 },
        },
        success: true,
      }),
    );
    const infer = createCloudflareProvider(config, fetchMock);
    await infer({ prompt: 'facts only', maxTokens: 32, temperature: 0 });

    expect(fetchMock).toHaveBeenCalledOnce();
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(String(url)).toBe(
      'https://api.cloudflare.com/client/v4/accounts/0123456789abcdef0123456789abcdef/ai/run/@cf/ibm-granite/granite-4.0-h-micro',
    );
    expect(init?.headers).toEqual({
      authorization: 'Bearer test-token-never-logged',
      'content-type': 'application/json',
      accept: 'application/json',
    });
    expect(init?.redirect).toBe('manual');
    expect(JSON.parse(String(init?.body))).toEqual({
      messages: [{ role: 'user', content: 'facts only' }],
      max_tokens: 32,
      temperature: 0,
    });
  });

  it('rejects missing credentials, invalid account IDs, non-Granite models, and unsafe parameters', async () => {
    expect(() => createCloudflareProvider({ ...config, apiToken: '' })).toThrow(
      CloudflareProviderError,
    );
    expect(() => createCloudflareProvider({ ...config, accountId: 'not-an-account' })).toThrow(
      /32 hexadecimal/,
    );
    expect(() => createCloudflareProvider({ ...config, model: '@cf/meta/other-model' })).toThrow(
      /Only the approved/,
    );

    const infer = createCloudflareProvider(config, vi.fn<typeof fetch>());
    await expect(infer({ prompt: 'facts', maxTokens: 97, temperature: 0 })).rejects.toThrow(
      /maxTokens/,
    );
    await expect(infer({ prompt: 'facts', maxTokens: 32, temperature: 0.4 })).rejects.toThrow(
      /temperature/,
    );
    await expect(
      infer({ prompt: 'x'.repeat(8_001), maxTokens: 32, temperature: 0 }),
    ).rejects.toThrow(/prompt/);
  });

  it.each([
    [400, 'REQUEST_REJECTED'],
    [401, 'AUTHENTICATION_FAILED'],
    [402, 'BILLING_REQUIRED'],
    [403, 'AUTHENTICATION_FAILED'],
    [404, 'MODEL_UNAVAILABLE'],
    [408, 'REQUEST_TIMEOUT'],
    [429, 'QUOTA_EXCEEDED'],
    [500, 'PROVIDER_UNAVAILABLE'],
    [502, 'PROVIDER_UNAVAILABLE'],
    [503, 'PROVIDER_UNAVAILABLE'],
    [504, 'REQUEST_TIMEOUT'],
  ] as const)(
    'normalizes HTTP %s without exposing provider response details',
    async (status, code) => {
      const secret = 'provider diagnostic with secret test-token-never-logged';
      const fetchMock = vi.fn<typeof fetch>(async () => new Response(secret, { status }));
      const infer = createCloudflareProvider(config, fetchMock);

      const error = await infer({ prompt: 'facts', maxTokens: 32, temperature: 0 }).catch(
        (caught: unknown) => caught,
      );
      expect(error).toBeInstanceOf(CloudflareProviderError);
      expect((error as CloudflareProviderError).code).toBe(code);
      expect((error as Error).message).not.toContain('test-token-never-logged');
      expect((error as Error).message).not.toContain('provider diagnostic');
    },
  );

  it('parses Workers AI response/usage and choices-based response variants', async () => {
    const responses = [
      jsonResponse({
        success: true,
        result: {
          response: 'S1|A single for Ari.',
          usage: { prompt_tokens: 11, completion_tokens: 6 },
        },
      }),
      jsonResponse({
        success: true,
        result: {
          choices: [{ message: { content: 'S1|No run for Ari.' }, finish_reason: 'stop' }],
          usage: { input_tokens: 15, output_tokens: 5 },
        },
      }),
    ];
    const fetchMock = vi.fn<typeof fetch>(async () => responses.shift()!);
    const infer = createCloudflareProvider(config, fetchMock);

    await expect(infer({ prompt: 'facts', maxTokens: 32, temperature: 0 })).resolves.toMatchObject({
      text: 'S1|A single for Ari.',
      promptTokens: 11,
      completionTokens: 6,
      truncated: false,
    });
    await expect(infer({ prompt: 'facts', maxTokens: 32, temperature: 0 })).resolves.toMatchObject({
      text: 'S1|No run for Ari.',
      promptTokens: 15,
      completionTokens: 5,
      finishReason: 'stop',
    });
  });

  it('flags truncation and conservatively represents absent usage metadata', async () => {
    const fetchMock = vi.fn<typeof fetch>(async () =>
      jsonResponse({
        success: true,
        result: {
          choices: [{ finish_reason: 'length', message: { content: 'S1|A single' } }],
        },
      }),
    );
    const infer = createCloudflareProvider(config, fetchMock);
    await expect(infer({ prompt: 'facts', maxTokens: 32, temperature: 0 })).resolves.toMatchObject({
      text: 'S1|A single',
      promptTokens: null,
      completionTokens: null,
      truncated: true,
    });
  });

  it('rejects malformed, empty, unsuccessful, oversized, and non-JSON responses', async () => {
    const payloads = [
      new Response('{bad json', { headers: { 'content-type': 'application/json' } }),
      new Response('', { headers: { 'content-type': 'application/json' } }),
      jsonResponse({ success: false, result: { response: 'ignored' } }),
      jsonResponse({ success: true, result: {} }),
      new Response('not json', { headers: { 'content-type': 'text/plain' } }),
      new Response('x'.repeat(65 * 1024), { headers: { 'content-type': 'application/json' } }),
      new Response('redirect', { status: 302, headers: { location: 'https://example.com' } }),
    ];
    const fetchMock = vi.fn<typeof fetch>(async () => payloads.shift()!);
    const infer = createCloudflareProvider(config, fetchMock);

    for (let index = 0; index < 7; index += 1) {
      await expect(
        infer({ prompt: 'facts', maxTokens: 32, temperature: 0 }),
      ).rejects.toBeInstanceOf(CloudflareProviderError);
    }
  });

  it('normalizes network errors and aborts a timed-out request', async () => {
    const networkFailure = createCloudflareProvider(
      config,
      vi.fn<typeof fetch>(async () => {
        throw new Error('network details must not escape');
      }),
    );
    await expect(
      networkFailure({ prompt: 'facts', maxTokens: 32, temperature: 0 }),
    ).rejects.toMatchObject({ code: 'NETWORK_ERROR' });

    const timedOut = createCloudflareProvider(
      { ...config, timeoutMs: 500 },
      vi.fn<typeof fetch>(
        (_input, init) =>
          new Promise((_resolve, reject) => {
            init?.signal?.addEventListener('abort', () => {
              const error = new Error('aborted');
              error.name = 'AbortError';
              reject(error);
            });
          }),
      ),
    );
    await expect(
      timedOut({ prompt: 'facts', maxTokens: 32, temperature: 0 }),
    ).rejects.toMatchObject({ code: 'REQUEST_TIMEOUT' });
  });

  it('respects a retry hint without automatically retrying', async () => {
    const fetchMock = vi.fn<typeof fetch>(
      async () =>
        new Response('ignored', {
          status: 429,
          headers: { 'retry-after': '2' },
        }),
    );
    const infer = createCloudflareProvider(config, fetchMock);
    await expect(infer({ prompt: 'facts', maxTokens: 32, temperature: 0 })).rejects.toMatchObject({
      code: 'QUOTA_EXCEEDED',
      retryAfterMs: 2_000,
    });
    expect(fetchMock).toHaveBeenCalledOnce();
  });
});
