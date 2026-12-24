import { describe, expect, it } from 'vitest';
import type { AiTextProvider, StructuredGenerationResult } from '../../src/modules/ai/index.js';
import { createCommentaryService } from '../../src/modules/commentary/index.js';
import type { PublicBall } from '../../src/modules/simulator/simulator.types.js';

function makeBall(overrides: Partial<PublicBall> = {}): PublicBall {
  const seq = overrides.seq ?? 101;
  return {
    id: overrides.id ?? `ball-${seq}`,
    matchId: overrides.matchId ?? 'demo',
    cycleId: overrides.cycleId ?? 'cycle-1',
    cycleNumber: overrides.cycleNumber ?? 1,
    seq,
    innings: overrides.innings ?? 1,
    over: overrides.over ?? 2,
    ball: overrides.ball ?? 4,
    label: overrides.label ?? '2.4',
    batterId: overrides.batterId ?? 'IND-01',
    nonStrikerId: overrides.nonStrikerId ?? 'IND-02',
    bowlerId: overrides.bowlerId ?? 'AUS-08',
    runsOffBat: overrides.runsOffBat ?? 0,
    penaltyRuns: overrides.penaltyRuns ?? 0,
    runsRun: overrides.runsRun ?? 0,
    boundary: overrides.boundary ?? null,
    extras: overrides.extras ?? 0,
    extrasType: overrides.extrasType ?? null,
    totalRuns: overrides.totalRuns ?? 0,
    isLegal: overrides.isLegal ?? true,
    isWicket: overrides.isWicket ?? false,
    wicketType: overrides.wicketType ?? null,
    isFreeHit: overrides.isFreeHit ?? false,
    scoreAfter: overrides.scoreAfter ?? {
      runs: 22,
      wickets: 1,
      legalBalls: 16,
      overs: '2.4',
    },
    tracking: null,
    commentary: null,
    commentaryStatus: 'pending',
    createdAt: '2026-12-23T12:00:00.000Z',
  };
}

function mockProvider(
  handler: () => Promise<StructuredGenerationResult>,
): AiTextProvider & { calls: number } {
  const provider: AiTextProvider & { calls: number } = {
    name: 'gemini',
    calls: 0,
    async generateStructuredJson() {
      provider.calls += 1;
      return handler();
    },
  };
  return provider;
}

describe('Commentary Service — AI Validation, Batching & Reliability', () => {
  it('renders valid AI commentary and maps reordered batch items strictly by seq', async () => {
    const provider = mockProvider(async () => ({
      ok: true,
      durationMs: 42,
      rawJsonText: JSON.stringify({
        items: [
          { seq: 102, style: 'excited', line: 'SIX! {BATTER} clears the boundary off {BOWLER}!' },
          { seq: 101, style: 'calm', line: '{BOWLER} to {BATTER}, no run from that delivery.' },
        ],
      }),
    }));

    const service = createCommentaryService({
      provider,
      enabled: true,
      model: 'gemini-3.5-flash-lite',
      timeoutMs: 8000,
      maxConcurrency: 2,
      maxBatchSize: 2,
    });

    const b1 = makeBall({ seq: 101, totalRuns: 0 });
    const b2 = makeBall({ seq: 102, runsOffBat: 6, totalRuns: 6, boundary: 6 });

    const results = await service.generateForBatch([b1, b2]);
    expect(provider.calls).toBe(1);
    expect(results).toHaveLength(2);
    expect(results[0]).toMatchObject({
      seq: 101,
      source: 'ai',
      outcome: 'generated',
      style: 'calm',
      text: 'Mitchell Harper to Aarav Kulkarni, no run from that delivery.',
    });
    expect(results[1]).toMatchObject({
      seq: 102,
      source: 'ai',
      outcome: 'generated',
      style: 'excited',
      text: 'SIX! Aarav Kulkarni clears the boundary off Mitchell Harper!',
    });
  });

  it.each([
    ['unknown placeholder', '{BATTER} hits {UNKNOWN} off {BOWLER}, no run.'],
    ['missing bowler placeholder', '{BATTER} leaves it alone, no run.'],
    ['wrong outcome (four on dot)', 'FOUR! {BATTER} drives {BOWLER} to the boundary.'],
    ['wrong outcome (six on four)', 'SIX! {BATTER} smashes {BOWLER}!'],
    ['invented digit', '{BATTER} hits {BOWLER} for 150, no run.'],
    ['ungrounded crowd claim', '{BOWLER} to {BATTER}, no run as the crowd erupts.'],
    ['ungrounded fielding claim', '{BOWLER} to {BATTER}, no run straight to midwicket.'],
    ['multiline text', '{BOWLER} to {BATTER},\nno run.'],
    ['markup injection', '<b>{BOWLER}</b> to {BATTER}, no run.'],
    ['external url', '{BOWLER} to {BATTER}, no run https://evil.test'],
    ['excessive length', `{BOWLER} to {BATTER}, no run ${'a'.repeat(180)}.`],
  ])('rejects invalid/hallucinated model line (%s) and falls back safely', async (_label, line) => {
    const provider = mockProvider(async () => ({
      ok: true,
      durationMs: 25,
      rawJsonText: JSON.stringify({
        items: [{ seq: 101, style: 'calm', line }],
      }),
    }));

    const service = createCommentaryService({
      provider,
      enabled: true,
      model: 'gemini-3.5-flash-lite',
      timeoutMs: 8000,
      maxConcurrency: 2,
      maxBatchSize: 2,
    });

    const res = await service.generateForDelivery(makeBall({ seq: 101, totalRuns: 0 }));
    expect(res.source).toBe('fallback');
    expect(res.outcome).toBe('fallback');
    expect(res.failureReason).toBe('factual_mismatch');
    expect(res.retryable).toBe(true);
    expect(res.text).toMatch(/no run/i);
  });

  it('isolates partial batch failures (missing/duplicate/invalid seq) without discarding valid items', async () => {
    const provider = mockProvider(async () => ({
      ok: true,
      durationMs: 30,
      rawJsonText: JSON.stringify({
        items: [
          { seq: 101, style: 'calm', line: '{BOWLER} to {BATTER}, no run.' },
          // seq 102 is missing; seq 999 is unknown
          { seq: 999, style: 'calm', line: '{BOWLER} to {BATTER}, no run.' },
        ],
      }),
    }));

    const service = createCommentaryService({
      provider,
      enabled: true,
      model: 'gemini-3.5-flash-lite',
      timeoutMs: 8000,
      maxConcurrency: 2,
      maxBatchSize: 2,
    });

    const results = await service.generateForBatch([
      makeBall({ seq: 101, totalRuns: 0 }),
      makeBall({ seq: 102, runsOffBat: 1, totalRuns: 1 }),
    ]);

    expect(results[0]?.source).toBe('ai');
    expect(results[1]?.source).toBe('fallback');
    expect(results[1]?.failureReason).toBe('missing_sequence');
  });

  it.each([
    ['timeout', { ok: false as const, reason: 'timeout' as const, durationMs: 8000 }, true],
    [
      'network_error',
      { ok: false as const, reason: 'network_error' as const, durationMs: 120 },
      true,
    ],
    [
      'rate_limited',
      { ok: false as const, reason: 'rate_limited' as const, retryAfterMs: 5000, durationMs: 40 },
      true,
    ],
    [
      'provider_error',
      { ok: false as const, reason: 'provider_error' as const, statusCode: 500, durationMs: 50 },
      true,
    ],
    [
      'safety_blocked',
      { ok: false as const, reason: 'safety_blocked' as const, durationMs: 50 },
      false,
    ],
    [
      'empty_response',
      { ok: false as const, reason: 'empty_response' as const, durationMs: 50 },
      true,
    ],
    [
      'unsupported_finish_reason',
      { ok: false as const, reason: 'unsupported_finish_reason' as const, durationMs: 50 },
      false,
    ],
  ])(
    'handles provider failure %s safely with fallback',
    async (reason, failure, expectedRetryable) => {
      const provider = mockProvider(async () => failure);
      const service = createCommentaryService({
        provider,
        enabled: true,
        model: 'gemini-3.5-flash-lite',
        timeoutMs: 8000,
        maxConcurrency: 2,
        maxBatchSize: 2,
      });

      const res = await service.generateForDelivery(makeBall({ seq: 101, totalRuns: 0 }));
      expect(res.source).toBe('fallback');
      expect(res.failureReason).toBe(reason);
      expect(res.retryable).toBe(expectedRetryable);
      expect(res.text.length).toBeGreaterThan(0);
    },
  );

  it('handles empty batch, disabled mode, missing credentials, and malformed JSON without calling provider unnecessarily', async () => {
    const provider = mockProvider(async () => ({
      ok: true,
      durationMs: 10,
      rawJsonText: '{not json',
    }));

    const disabledService = createCommentaryService({
      provider,
      enabled: false,
      model: 'gemini-3.5-flash-lite',
      timeoutMs: 8000,
      maxConcurrency: 2,
      maxBatchSize: 2,
    });
    expect(await disabledService.generateForBatch([])).toEqual([]);
    const disabledRes = await disabledService.generateForDelivery(makeBall());
    expect(disabledRes.failureReason).toBe('disabled');
    expect(provider.calls).toBe(0);

    const noKeyService = createCommentaryService({
      provider: undefined,
      enabled: true,
      model: 'gemini-3.5-flash-lite',
      timeoutMs: 8000,
      maxConcurrency: 2,
      maxBatchSize: 2,
    });
    const noKeyRes = await noKeyService.generateForDelivery(makeBall());
    expect(noKeyRes.failureReason).toBe('missing_api_key');

    const jsonService = createCommentaryService({
      provider,
      enabled: true,
      model: 'gemini-3.5-flash-lite',
      timeoutMs: 8000,
      maxConcurrency: 2,
      maxBatchSize: 2,
    });
    const badJsonRes = await jsonService.generateForDelivery(makeBall());
    expect(badJsonRes.source).toBe('fallback');
    expect(badJsonRes.failureReason).toBe('invalid_json');
  });
});

describe('Per-delivery factual boundaries', () => {
  const options = {
    enabled: true,
    model: 'test',
    timeoutMs: 8000,
    maxConcurrency: 1,
    maxBatchSize: 2,
  };
  const item = { seq: 101, style: 'calm', line: '{BOWLER} to {BATTER}, no run.' };
  function withItems(items: unknown[]) {
    const provider = mockProvider(async () => ({
      ok: true,
      durationMs: 1,
      rawJsonText: JSON.stringify({ items }),
    }));
    return createCommentaryService({ ...options, provider });
  }

  it.each<[Partial<PublicBall>, string]>([
    [{}, '{BATTER} to {BOWLER}, no run.'],
    [{}, '{BOWLER} to {BATTER}, no run. Taylor dives in the rain.'],
    [{}, '{BOWLER} to {BATTER}, no run after seven consecutive yorkers.'],
    [{ boundary: 4, runsOffBat: 4, totalRuns: 4 }, '{BOWLER} to {BATTER}, SIX!'],
    [{ isWicket: true, wicketType: 'lbw' }, '{BOWLER} to {BATTER}, caught!'],
    [
      { extrasType: 'wide', extras: 3, totalRuns: 3, isLegal: false },
      '{BOWLER} to {BATTER}, one wide.',
    ],
    [
      {
        extrasType: 'no_ball',
        boundary: 4,
        runsOffBat: 4,
        totalRuns: 5,
        extras: 1,
        isLegal: false,
      },
      '{BOWLER} to {BATTER}, no-ball and SIX!',
    ],
  ])('rejects an unsupported claim for %j', async (ball, line) => {
    const service = withItems([{ ...item, line }]);
    expect(await service.generateForDelivery(makeBall(ball))).toMatchObject({
      source: 'fallback',
      failureReason: 'factual_mismatch',
    });
  });

  it('isolates a malformed item and rejects a duplicate even when malformed', async () => {
    const invalid = { ...item, seq: 102, style: 'unsupported' };
    for (const duplicate of [false, true]) {
      const service = withItems([item, invalid, ...(duplicate ? [{ ...item, seq: 102 }] : [])]);
      const results = await service.generateForBatch([makeBall(), makeBall({ seq: 102 })]);
      expect(results[0]?.source).toBe('ai');
      expect(results[1]?.failureReason).toBe(duplicate ? 'duplicate_sequence' : 'invalid_schema');
    }
  });

  it('preserves free-hit context on another no-ball and isolates cycles', async () => {
    const service = withItems([item]);
    const ball = makeBall({
      isFreeHit: true,
      extrasType: 'no_ball',
      extras: 1,
      isLegal: false,
      totalRuns: 1,
    });
    expect((await service.generateForDelivery(ball)).text).toMatch(/^Free hit: No-ball/);
    await expect(
      service.generateForBatch([ball, makeBall({ seq: 102, cycleNumber: 2 })]),
    ).rejects.toThrow(/cycles/);
  });

  it('releases concurrency after provider exceptions and honors cooldown', async () => {
    const provider = mockProvider(async () => {
      if (provider.calls === 1) throw new Error('simulated failure');
      return { ok: false, reason: 'rate_limited', durationMs: 5, retryAfterMs: 5000 };
    });
    const service = createCommentaryService({ ...options, provider });
    expect((await service.generateForDelivery(makeBall())).failureReason).toBe('provider_error');
    expect((await service.generateForDelivery(makeBall())).failureReason).toBe('rate_limited');
    expect((await service.generateForDelivery(makeBall())).retryAfterMs).toBeGreaterThan(0);
    expect(provider.calls).toBe(2);
  });
});
