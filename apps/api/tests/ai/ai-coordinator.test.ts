import { describe, expect, it } from 'vitest';
import { createAiCoordinator, createGeminiProvider } from '../../src/modules/ai/index.js';
import type { AiTextProvider, StructuredGenerationRequest } from '../../src/modules/ai/index.js';

function makeOkRequest(timeoutMs = 5000): StructuredGenerationRequest {
  return {
    model: 'gemini-3.5-flash-lite',
    systemInstruction: 'test',
    userText: 'hello',
    responseJsonSchema: { type: 'object' },
    timeoutMs,
  };
}

describe('AiCoordinator shared admission and circuit breaker', () => {
  it('enforces maxBackgroundConcurrent while reserving interactive slots for moderation and ask', async () => {
    const coordinator = createAiCoordinator({
      maxTotalConcurrent: 4,
      maxBackgroundConcurrent: 2,
    });

    let releaseBg!: () => void;
    const bgGate = new Promise<void>((r) => {
      releaseBg = r;
    });

    const slowBgProvider: AiTextProvider = {
      name: 'gemini',
      async generateStructuredJson() {
        await bgGate;
        return { ok: true, rawJsonText: '{}', durationMs: 50 };
      },
    };

    const fastInteractiveProvider: AiTextProvider = {
      name: 'gemini',
      async generateStructuredJson() {
        return { ok: true, rawJsonText: '{"ok":true}', durationMs: 5 };
      },
    };

    const commentary = coordinator.wrapProvider(slowBgProvider, 'commentary');
    const summary = coordinator.wrapProvider(slowBgProvider, 'innings_summary');
    const moderation = coordinator.wrapProvider(fastInteractiveProvider, 'moderation');
    const ask = coordinator.wrapProvider(fastInteractiveProvider, 'ask');

    // Fill the 2 background slots
    const p1 = commentary.generateStructuredJson(makeOkRequest());
    const p2 = summary.generateStructuredJson(makeOkRequest());

    // 3rd background call is deferred immediately with rate_limited
    const bgOverflow = await commentary.generateStructuredJson(makeOkRequest());
    expect(bgOverflow.ok).toBe(false);
    if (!bgOverflow.ok) {
      expect(bgOverflow.reason).toBe('rate_limited');
    }

    // Interactive moderation & ask still succeed immediately in reserved slots!
    const [modRes, askRes] = await Promise.all([
      moderation.generateStructuredJson(makeOkRequest()),
      ask.generateStructuredJson(makeOkRequest()),
    ]);
    expect(modRes.ok).toBe(true);
    expect(askRes.ok).toBe(true);

    releaseBg();
    await Promise.all([p1, p2]);
    const metrics = coordinator.getMetrics();
    expect(metrics.activeTotal).toBe(0);
    expect(metrics.activeBackground).toBe(0);
    expect(metrics.peakBackground).toBe(2);
    expect(metrics.peakTotal).toBeLessThanOrEqual(4);
  });

  it('opens shared cooldown on repeated 5xx/429 and recovers via half-open probe', async () => {
    let fakeNow = 10_000;
    const coordinator = createAiCoordinator({
      failureThreshold: 2,
      defaultCooldownMs: 5_000,
      maxCooldownMs: 20_000,
      now: () => fakeNow,
    });

    let shouldFail = true;
    let calls = 0;
    const flakyProvider: AiTextProvider = {
      name: 'gemini',
      async generateStructuredJson() {
        calls += 1;
        if (shouldFail) {
          return { ok: false, reason: 'provider_error', statusCode: 503, durationMs: 10 };
        }
        return { ok: true, rawJsonText: '{"classification":"safe"}', durationMs: 10 };
      },
    };

    const mod = coordinator.wrapProvider(flakyProvider, 'moderation');
    const comm = coordinator.wrapProvider(flakyProvider, 'commentary');

    // 2 consecutive failures open shared cooldown
    await mod.generateStructuredJson(makeOkRequest());
    await mod.generateStructuredJson(makeOkRequest());
    expect(coordinator.getMetrics().cooldownActive).toBe(true);

    // During cooldown, commentary does not even hit base provider
    const callsBefore = calls;
    const blocked = await comm.generateStructuredJson(makeOkRequest());
    expect(blocked.ok).toBe(false);
    expect(calls).toBe(callsBefore);

    // Advance past cooldown -> single half-open probe succeeds and closes cooldown
    fakeNow += 6_000;
    shouldFail = false;
    const recovered = await mod.generateStructuredJson(makeOkRequest());
    expect(recovered.ok).toBe(true);
    expect(coordinator.getMetrics().cooldownActive).toBe(false);
  });

  it('releases slot cleanly even if underlying provider throws', async () => {
    const coordinator = createAiCoordinator({ maxTotalConcurrent: 2, maxBackgroundConcurrent: 1 });
    const throwingProvider: AiTextProvider = {
      name: 'gemini',
      async generateStructuredJson() {
        throw new Error('boom');
      },
    };

    const ask = coordinator.wrapProvider(throwingProvider, 'ask');
    const res = await ask.generateStructuredJson(makeOkRequest());
    expect(res.ok).toBe(false);
    expect(coordinator.getMetrics().activeTotal).toBe(0);
  });
});

it('keeps queued traffic and late successes from cancelling a model quota cooldown', async () => {
  let time = 100;
  const coordinator = createAiCoordinator({ maxTotalConcurrent: 2, now: () => time });
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  let calls = 0;
  const provider = coordinator.wrapProvider(
    {
      name: 'gemini',
      async generateStructuredJson() {
        calls++;
        if (calls === 1) await gate;
        else if (calls === 2)
          return { ok: false, reason: 'rate_limited', retryAfterMs: 2000, durationMs: 1 };
        return { ok: true, rawJsonText: '{}', durationMs: 1 };
      },
    },
    'ask',
  );
  const send = () => provider.generateStructuredJson(makeOkRequest());
  const late = send();
  const quota = send();
  const queued = send();
  expect((await quota).ok).toBe(false);
  expect(await queued).toMatchObject({ ok: false, reason: 'rate_limited' });
  release();
  await late;
  expect((await send()).ok).toBe(false);
  expect(calls).toBe(2);
  expect((await provider.generateStructuredJson({ ...makeOkRequest(), model: 'other' })).ok).toBe(
    true,
  );
  time += 2100;
  const probes = await Promise.all([send(), send(), send()]);
  expect(probes.filter((x) => x.ok)).toHaveLength(1);
  expect(coordinator.getMetrics()).toMatchObject({
    activeTotal: 0,
    queueDepth: 0,
    totalRequests: 4,
    cooldownActive: false,
  });
});

it('backs off on repeated timeouts and thrown network failures, then resumes', async () => {
  let time = 10;
  const coordinator = createAiCoordinator({
    now: () => time,
    failureThreshold: 2,
    defaultCooldownMs: 500,
  });
  let calls = 0;
  const provider = coordinator.wrapProvider(
    {
      name: 'gemini',
      async generateStructuredJson() {
        calls++;
        if (calls === 1) throw new Error('offline');
        if (calls === 2) return { ok: false, reason: 'timeout', durationMs: 100 };
        return { ok: true, rawJsonText: '{}', durationMs: 1 };
      },
    },
    'moderation',
  );
  const send = () => provider.generateStructuredJson(makeOkRequest());
  await send();
  await send();
  expect((await send()).ok).toBe(false);
  expect(calls).toBe(2);
  time += 501;
  expect((await send()).ok).toBe(true);
});

it('shares a long Gemini billing cooldown across features and probes after expiry', async () => {
  let now = 100;
  let calls = 0;
  const coordinator = createAiCoordinator({ now: () => now });
  const provider = createGeminiProvider({
    apiKey: 'fixture',
    fetchImpl: async () => {
      calls++;
      return new Response('{}', { status: 402 });
    },
  });
  const chat = coordinator.wrapProvider(provider, 'moderation');
  const ask = coordinator.wrapProvider(provider, 'ask');
  expect(await chat.generateStructuredJson(makeOkRequest())).toMatchObject({
    statusCode: 402, reason: 'rate_limited', retryAfterMs: 900_000,
  });
  now += 61_000;
  expect(await ask.generateStructuredJson(makeOkRequest())).toMatchObject({ retryAfterMs: 839_000 });
  expect(calls).toBe(1);
  now += 839_000;
  await Promise.all([ask.generateStructuredJson(makeOkRequest()), chat.generateStructuredJson(makeOkRequest())]);
  expect(calls).toBe(2);
});

it('charges reservation time against the Ask provider deadline', async () => {
  let clock = 0;
  const coordinator = createAiCoordinator({
    now: () => clock,
    reserveRequest: async () => { clock += 300; return true; },
  });
  const calls: number[] = [];
  const ask = coordinator.wrapProvider({
    name: 'gemini',
    async generateStructuredJson(request) {
      calls.push(request.timeoutMs);
      return { ok: true, rawJsonText: '{}', durationMs: 1 };
    },
  }, 'ask');
  await ask.generateStructuredJson(makeOkRequest(500));
  expect(await ask.generateStructuredJson(makeOkRequest(250))).toMatchObject({
    ok: false, reason: 'timeout',
  });
  expect(calls).toEqual([200]);
  expect(coordinator.getMetrics().activeTotal).toBe(0);
});
