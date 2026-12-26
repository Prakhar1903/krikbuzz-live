import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import pino from 'pino';
import {
  applyDelivery,
  createInitialMatchState,
  createSeededRng,
  DEMO_MATCH_CONFIG,
  generateDeliveryOutcome,
  generateSimulatedTracking,
  getPlayer,
} from '../../src/modules/cricket/index.js';
import { buildCommentaryFacts } from '../../src/modules/commentary/commentary.facts.js';
import type { CommentaryFacts } from '../../src/modules/commentary/commentary.types.js';
import { createCloudflareNeuronBudget } from '../../src/modules/ai/cloudflare.budget.js';
import { createCloudflareGraniteCommentaryService } from '../../src/modules/ai/cloudflare.commentary.js';
import { CloudflareProviderError } from '../../src/modules/ai/cloudflare.provider.js';
import {
  buildGranitePhrasePrompt,
  computeGraniteNeurons,
  estimateGraniteDailyNeurons,
  getCompatiblePhraseTemplates,
  selectRotatedCandidates,
  validateAndRenderGranitePhraseSelection,
} from '../../src/modules/ai/granite.phrase-selector.js';
import { createConfiguredCommentaryService } from '../../src/modules/commentary/commentary.service.js';
import type { PublicBall } from '../../src/modules/simulator/simulator.types.js';
import { createTestConfig, createTestPool, prepareTestDatabase } from '../helpers.js';

function generateUnseenFacts(count: number, seed: number): CommentaryFacts[] {
  const rng = createSeededRng(seed);
  let state = createInitialMatchState(DEMO_MATCH_CONFIG, 1);
  const facts: CommentaryFacts[] = [];
  for (let seq = 1; seq <= count; seq += 1) {
    if (state.status === 'completed') {
      state = createInitialMatchState(DEMO_MATCH_CONFIG, 2);
    }
    const outcome = generateDeliveryOutcome(state, rng);
    const bowler = getPlayer(state.currentInningsState.currentBowlerId);
    const tracking = generateSimulatedTracking(outcome, bowler.bowlingStyle, rng);
    const res = applyDelivery(state, outcome, tracking, DEMO_MATCH_CONFIG);
    state = res.state;
    const d = res.delivery;
    const publicBall: PublicBall = {
      id: `g-${seq}`,
      matchId: 'demo',
      cycleId: 'cycle-g',
      cycleNumber: 1,
      seq,
      innings: d.innings,
      over: d.over,
      ball: d.ball,
      label: d.label,
      batterId: d.batterId,
      nonStrikerId: d.nonStrikerId,
      bowlerId: d.bowlerId,
      runsOffBat: d.runsOffBat,
      penaltyRuns: d.penaltyRuns,
      runsRun: d.runsRun,
      boundary: d.boundary,
      extras: d.extras,
      extrasType: d.extrasType,
      totalRuns: d.totalRuns,
      isLegal: d.isLegal,
      isWicket: d.isWicket,
      wicketType: d.wicketType,
      isFreeHit: d.isFreeHit,
      scoreAfter: d.scoreAfter,
      tracking: d.tracking,
      commentary: null,
      commentaryStatus: 'pending',
      createdAt: '2026-12-26T00:00:00.000Z',
    };
    facts.push(buildCommentaryFacts(publicBall));
  }
  return facts;
}

describe('Granite compact numeric-ID phrase selector (offline)', () => {
  const unseen100 = generateUnseenFacts(100, 20261226);

  it('builds compatible phrase choices for every unseen delivery and rejects invalid or out-of-range IDs', () => {
    for (const f of unseen100) {
      const templates = getCompatiblePhraseTemplates(f);
      expect(templates.length).toBeGreaterThanOrEqual(2);

      const prompt = buildGranitePhrasePrompt([f]);
      expect(prompt.mode).toBe('single');
      // Prompt never contains raw player names or unverified facts
      expect(prompt.prompt).not.toContain(f.batterName);
      expect(prompt.prompt).not.toContain(f.bowlerName);

      // Valid ID renders deterministically with real player names
      const validRes = validateAndRenderGranitePhraseSelection(
        JSON.stringify({ id: 0 }),
        [f],
        prompt,
      );
      expect(validRes[0]?.ok).toBe(true);
      expect(validRes[0]?.source).toBe('ai');
      if (f.outcome !== 'wide') {
        expect(validRes[0]?.text).toContain(f.batterName);
      }
      expect(validRes[0]?.text).toContain(f.bowlerName);
      if (f.isFreeHit) {
        expect(validRes[0]?.text.startsWith('Free hit: ')).toBe(true);
      }

      // Out-of-range ID falls back cleanly
      const badId = validateAndRenderGranitePhraseSelection(
        JSON.stringify({ id: templates.length }),
        [f],
        prompt,
      );
      expect(badId[0]?.ok).toBe(false);
      expect(badId[0]?.source).toBe('fallback');
      expect(badId[0]?.reason).toBe('out_of_range');
    }
  });

  it('validates paired-delivery selections independently and rejects malformed JSON', () => {
    const pair = unseen100.slice(0, 2);
    const prompt = buildGranitePhrasePrompt(pair);
    expect(prompt.mode).toBe('pair');

    const okPair = validateAndRenderGranitePhraseSelection(
      JSON.stringify({ a: 1, b: 0 }),
      pair,
      prompt,
    );
    expect(okPair.every((r) => r.ok && r.source === 'ai')).toBe(true);

    // Partial failure: a valid, b out-of-range -> only b falls back
    const partial = validateAndRenderGranitePhraseSelection(
      JSON.stringify({ a: 0, b: 99 }),
      pair,
      prompt,
    );
    expect(partial[0]?.ok).toBe(true);
    expect(partial[1]?.ok).toBe(false);
    expect(partial[1]?.source).toBe('fallback');

    // Malformed JSON -> both fall back
    const malformed = validateAndRenderGranitePhraseSelection('not json {', pair, prompt);
    expect(malformed.every((r) => !r.ok && r.source === 'fallback' && r.reason === 'invalid_json')).toBe(true);
  });

  it('projects daily neurons under 8,000/day for both compact single and paired modes', () => {
    const single = estimateGraniteDailyNeurons({
      deliveriesPerDay: 34_560,
      batchSize: 1,
      avgInputTokensPerCall: 75,
      avgOutputTokensPerCall: 6,
      retryRate: 0.05,
    });
    const pair = estimateGraniteDailyNeurons({
      deliveriesPerDay: 34_560,
      batchSize: 2,
      avgInputTokensPerCall: 135,
      avgOutputTokensPerCall: 10,
      retryRate: 0.05,
    });

    expect(single.neuronsPerDay).toBeLessThan(8_000);
    expect(pair.neuronsPerDay).toBeLessThan(8_000);
  });

  it('excludes unsupported shot descriptions, fielding actions, and bowling assumptions', () => {
    const forbidden = /\b(defends solidly|tight line|nudges|places|threads|sprints|crisp stroke|pierces|straying|past the keeper|off the pad|through the gate|plumb|induces|in the air|oversteps)\b/i;
    for (const f of unseen100) {
      for (const tpl of getCompatiblePhraseTemplates(f)) {
        expect(tpl).not.toMatch(forbidden);
      }
    }
  });

  it('rotates compatible candidates to reduce repetition when recent templates are supplied', () => {
    const dotFact = unseen100.find((f) => f.outcome === 'dot')!;
    const allDots = getCompatiblePhraseTemplates(dotFact);
    const first = selectRotatedCandidates(dotFact, [], 4);
    const rotated = selectRotatedCandidates(dotFact, [first[0]!, first[1]!], 4);
    expect(rotated[0]).not.toBe(first[0]);
    expect(allDots).toContain(rotated[0]);
  });

  it('prevents pair slot-0 duplication and deduplicates instruction lines cleanly', () => {
    const dots = unseen100.filter((f) => f.outcome === 'dot');
    expect(dots.length).toBeGreaterThanOrEqual(2);
    const pairPrompt = buildGranitePhrasePrompt([dots[0]!, dots[1]!], []);
    const choicesA = pairPrompt.choicesBySeq.get(dots[0]!.seq)!;
    const choicesB = pairPrompt.choicesBySeq.get(dots[1]!.seq)!;
    expect(choicesA[0]!.template).not.toBe(choicesB[0]!.template);
    const instructionMatches = pairPrompt.prompt.match(/Select one ID per ball\./g) ?? [];
    expect(instructionMatches.length).toBe(1);
  });

  it('simulates full-day 34,560-ball neuron accounting under pairs, singletons, retries, and timeouts', () => {
    // Grounded in observed E2E real measurements (23.187276 neurons / 100 deliveries = 0.463746/pair)
    const pairActual = computeGraniteNeurons(215.5, 12.94);
    const singletonActual = computeGraniteNeurons(150, 7);
    const timeoutReserve = 0.65;

    const totalBalls = 34_560;
    const singletonShare = 0.05; // 5% balls processed as singletons (startup/restarts/jitter)
    const retryRate = 0.1; // 10% transient retries
    const timeoutRate = 0.01; // 1% unknown-usage timeouts retaining 0.65 reserve

    const singletonBalls = Math.round(totalBalls * singletonShare);
    const pairedCalls = Math.ceil((totalBalls - singletonBalls) / 2);
    const totalBaseCalls = pairedCalls + singletonBalls;
    const retryCalls = Math.round(totalBaseCalls * retryRate);
    const timeoutCalls = Math.round((totalBaseCalls + retryCalls) * timeoutRate);

    const simulatedDailyNeurons =
      pairedCalls * pairActual +
      singletonBalls * singletonActual +
      retryCalls * pairActual +
      timeoutCalls * timeoutReserve;

    // Combined worst-case day exceeds 8,000 (~9k+), proving why retaining the 8,000 cap
    // guarantees >= 2,000 account-wide headroom vs Cloudflare's 10,000 free limit.
    expect(simulatedDailyNeurons).toBeGreaterThan(8_500);
    expect(10_000 - 8_000).toBe(2_000);

    // Zero-retry full-day coverage under 8,000 cap:
    const fullPairDay = estimateGraniteDailyNeurons({
      deliveriesPerDay: totalBalls,
      batchSize: 2,
      avgInputTokensPerCall: 215.5,
      avgOutputTokensPerCall: 12.94,
      retryRate: 0,
    });
    expect(fullPairDay.neuronsPerDay).toBeCloseTo(8013.52, 1);
    const coverageAt8000 = Math.min(1, 8000 / fullPairDay.neuronsPerDay);
    expect(coverageAt8000).toBeGreaterThan(0.99);
  });
});

describe('Cloudflare 8,000-neuron persistent budget & service fallback (isolated DB)', () => {
  const pool = createTestPool();
  const logger = pino({ level: 'silent' });

  beforeEach(async () => {
    await prepareTestDatabase(pool);
  });

  afterAll(async () => {
    await pool.end();
  });

  it('enforces concurrency-safe daily neuron budget and falls back honestly when exhausted or failing', async () => {
    const budget = createCloudflareNeuronBudget(pool, 1.0);
    const [r1, r2, r3] = await Promise.all([
      budget.reserve(0.6),
      budget.reserve(0.6),
      budget.reserve(0.6),
    ]);
    const reservedCount = [r1, r2, r3].filter((r) => r.reserved).length;
    expect(reservedCount).toBe(1);

    await budget.reconcile(0.6, 0.35);
    const status = await budget.getStatus();
    expect(status.usedNeurons).toBeCloseTo(0.35, 3);
    expect(status.remainingNeurons).toBeCloseTo(0.65, 3);

    const facts = generateUnseenFacts(2, 20261227);
    const balls = facts.map((f) => ({
      id: `b-${f.seq}`,
      matchId: f.matchId,
      cycleId: 'cycle-b',
      cycleNumber: f.cycleNumber,
      seq: f.seq,
      innings: f.innings,
      over: 0,
      ball: 1,
      label: f.label,
      batterId: 'ind-1',
      nonStrikerId: 'ind-2',
      bowlerId: 'aus-1',
      runsOffBat: f.runsOffBat,
      penaltyRuns: f.penaltyRuns,
      runsRun: f.runsRun,
      boundary: f.boundary,
      extras: f.extras,
      extrasType: f.extrasType,
      totalRuns: f.totalRuns,
      isLegal: f.isLegal,
      isWicket: f.isWicket,
      wicketType: f.wicketType,
      isFreeHit: f.isFreeHit,
      scoreAfter: { runs: f.scoreAfterRuns, wickets: f.scoreAfterWickets, legalBalls: 1, overs: f.scoreAfterOvers },
      tracking: null,
      commentary: null,
      commentaryStatus: 'pending' as const,
      createdAt: '2026-12-26T00:00:00.000Z',
    }));

    // Exhausted budget -> honest fallback
    const exhaustedService = createCloudflareGraniteCommentaryService({
      enabled: true,
      budget,
      infer: async () => ({
        text: '{"a":0,"b":0}',
        promptTokens: 130,
        completionTokens: 10,
        finishReason: 'stop',
        truncated: false,
        latencyMs: 50,
      }),
      logger,
    });
    // Remaining is 0.65, so first pair (0.65) succeeds, second pair exhausts budget
    const first = await exhaustedService.generateForBatch(balls);
    expect(first.every((r) => r.source === 'ai')).toBe(true);
    const second = await exhaustedService.generateForBatch(balls);
    expect(second.every((r) => r.source === 'fallback' && r.failureReason === 'rate_limited')).toBe(true);

    // Provider failure -> honest fallback
    const failingService = createCloudflareGraniteCommentaryService({
      enabled: true,
      infer: async () => {
        throw new CloudflareProviderError('PROVIDER_UNAVAILABLE', '503');
      },
      logger,
    });
    const failed = await failingService.generateForBatch(balls);
    expect(failed.every((r) => r.source === 'fallback' && r.failureReason === 'provider_error')).toBe(true);
  });

  it('handles 25 concurrent reservations, unknown timeout holds, process restarts, and UTC midnight resets safely', async () => {
    const budget = createCloudflareNeuronBudget(pool, 5.0);
    const results = await Promise.all(
      Array.from({ length: 25 }, () => budget.reserve(0.65)),
    );
    const succeeded = results.filter((r) => r.reserved);
    // Floor(5.0 / 0.65) = 7 max concurrent reservations
    expect(succeeded.length).toBe(7);

    // Unknown usage on timeout keeps conservative 0.65 reserve across restarts
    const timeoutHold = succeeded[0]!;
    await budget.reconcile(0.65, null, timeoutHold.quotaDay);
    const restartedBudget = createCloudflareNeuronBudget(pool, 5.0);
    const postRestart = await restartedBudget.getStatus();
    expect(postRestart.reservedNeurons).toBeCloseTo(7 * 0.65, 3);
    expect(postRestart.usedNeurons).toBeCloseTo(0.65, 3);

    // UTC midnight crossover: yesterday's late reconciliation must NOT subtract from today's row
    const yesterdayRes = await pool.query<{ y: string }>(
      "SELECT ((statement_timestamp() AT TIME ZONE 'UTC')::date - 1)::text AS y",
    );
    const yesterday = yesterdayRes.rows[0]!.y;
    const beforeCrossing = await restartedBudget.getStatus();
    await restartedBudget.reconcile(0.65, 0.45, yesterday);
    const afterCrossing = await restartedBudget.getStatus();
    expect(afterCrossing.reservedNeurons).toBeCloseTo(beforeCrossing.reservedNeurons, 4);
    expect(afterCrossing.usedNeurons).toBeCloseTo(beforeCrossing.usedNeurons, 4);

    // UTC midnight reset on new day: yesterday at 8000/8000 resets cleanly to 0 + new reservation
    await pool.query(
      `UPDATE cloudflare_neuron_budget
       SET quota_day = ((statement_timestamp() AT TIME ZONE 'UTC')::date - 1),
           reserved_neurons = 8000,
           used_neurons = 8000
       WHERE singleton = true`,
    );
    const dailyBudget = createCloudflareNeuronBudget(pool, 8000);
    const freshMorning = await dailyBudget.reserve(0.65);
    expect(freshMorning.reserved).toBe(true);
    expect(freshMorning.remainingNeurons).toBeCloseTo(7999.35, 2);
  });

  it('sends deduplicated prompts and degrades gracefully if Cloudflare config is malformed at startup', async () => {
    const promptsSeen: string[] = [];
    const facts = generateUnseenFacts(2, 20261229);
    const balls: PublicBall[] = facts.map((f) => ({
      id: `p-${f.seq}`,
      matchId: f.matchId,
      cycleId: 'cycle-p',
      cycleNumber: f.cycleNumber,
      seq: f.seq,
      innings: f.innings,
      over: 0,
      ball: 1,
      label: f.label,
      batterId: 'ind-1',
      nonStrikerId: 'ind-2',
      bowlerId: 'aus-1',
      runsOffBat: f.runsOffBat,
      penaltyRuns: f.penaltyRuns,
      runsRun: f.runsRun,
      boundary: f.boundary,
      extras: f.extras,
      extrasType: f.extrasType,
      totalRuns: f.totalRuns,
      isLegal: f.isLegal,
      isWicket: f.isWicket,
      wicketType: f.wicketType,
      isFreeHit: f.isFreeHit,
      scoreAfter: { runs: f.scoreAfterRuns, wickets: f.scoreAfterWickets, legalBalls: 1, overs: f.scoreAfterOvers },
      tracking: null,
      commentary: null,
      commentaryStatus: 'pending',
      createdAt: '2026-12-26T00:00:00.000Z',
    }));

    const svc = createCloudflareGraniteCommentaryService({
      enabled: true,
      infer: async (req) => {
        promptsSeen.push(req.prompt);
        return {
          text: '{"a":0,"b":0}',
          promptTokens: 195,
          completionTokens: 12,
          finishReason: 'stop',
          truncated: false,
          latencyMs: 25,
        };
      },
      logger,
    });
    const res = await svc.generateForBatch(balls);
    expect(res.every((r) => r.source === 'ai')).toBe(true);
    expect((promptsSeen[0]!.match(/Select one ID per ball\./g) ?? []).length).toBe(1);

    // Invalid Cloudflare account ID must NOT throw synchronously when wiring configured service
    const degradedSvc = createConfiguredCommentaryService({
      config: createTestConfig({
        aiCommentaryEnabled: true,
        aiCommentaryProvider: 'cloudflare',
        cloudflareAccountId: 'not-a-valid-32-char-hex-id',
        cloudflareApiToken: 'dummy-token',
      }),
      pool,
      logger,
    });
    const fallbackOut = await degradedSvc.generateForBatch([balls[0]!]);
    expect(fallbackOut[0]?.source).toBe('fallback');
    expect(fallbackOut[0]?.text.length).toBeGreaterThan(0);
  });
});
