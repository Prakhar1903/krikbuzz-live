import pino from 'pino';
import { commentaryEnvSchema, moderationEnvSchema } from '../../src/config/env.js';
import { createGeminiProvider } from '../../src/modules/ai/index.js';
import { createCommentaryService } from '../../src/modules/commentary/index.js';
import type { PublicBall } from '../../src/modules/simulator/simulator.types.js';

function makeSyntheticBall(overrides: Partial<PublicBall>): PublicBall {
  const seq = overrides.seq ?? 1;
  return {
    id: `live-check-${seq}`,
    matchId: 'demo',
    cycleId: 'cycle-live-check',
    cycleNumber: 1,
    seq,
    innings: 1,
    over: overrides.over ?? 0,
    ball: overrides.ball ?? 1,
    label: overrides.label ?? '0.1',
    batterId: overrides.batterId ?? 'IND-01',
    nonStrikerId: 'IND-02',
    bowlerId: overrides.bowlerId ?? 'AUS-08',
    runsOffBat: overrides.runsOffBat ?? 0,
    penaltyRuns: 0,
    runsRun: overrides.runsOffBat ?? 0,
    boundary: overrides.boundary ?? null,
    extras: overrides.extras ?? 0,
    extrasType: overrides.extrasType ?? null,
    totalRuns: overrides.totalRuns ?? 0,
    isLegal: overrides.isLegal ?? true,
    isWicket: overrides.isWicket ?? false,
    wicketType: overrides.wicketType ?? null,
    isFreeHit: overrides.isFreeHit ?? false,
    scoreAfter: overrides.scoreAfter ?? {
      runs: 0,
      wickets: 0,
      legalBalls: 1,
      overs: '0.1',
    },
    tracking: null,
    commentary: null,
    commentaryStatus: 'pending',
    createdAt: new Date().toISOString(),
  };
}

async function main(): Promise<void> {
  if (!process.argv.includes('--live')) {
    console.error('Refusing to run live Gemini commentary check without explicit --live flag.');
    process.exit(1);
  }

  const config = moderationEnvSchema.merge(commentaryEnvSchema).parse(process.env);
  if (config.AI_PROVIDER !== 'gemini' || !config.GEMINI_API_KEY) {
    throw new Error('Gemini unavailable');
  }

  const provider = createGeminiProvider({ apiKey: config.GEMINI_API_KEY });
  const service = createCommentaryService({
    provider,
    enabled: true,
    model: config.AI_COMMENTARY_MODEL,
    timeoutMs: config.AI_COMMENTARY_TIMEOUT_MS,
    maxConcurrency: 1,
    maxBatchSize: 2,
    logger: pino({ level: 'silent' }),
  });

  const singleCases: Array<{ name: string; ball: PublicBall }> = [
    { name: 'Dot ball', ball: makeSyntheticBall({ seq: 1, label: '0.1', totalRuns: 0 }) },
    {
      name: 'Boundary four',
      ball: makeSyntheticBall({ seq: 2, label: '0.2', runsOffBat: 4, boundary: 4, totalRuns: 4 }),
    },
    {
      name: 'Six',
      ball: makeSyntheticBall({ seq: 3, label: '0.3', runsOffBat: 6, boundary: 6, totalRuns: 6 }),
    },
    {
      name: 'Wicket (bowled)',
      ball: makeSyntheticBall({ seq: 4, label: '0.4', isWicket: true, wicketType: 'bowled' }),
    },
    {
      name: 'No-ball + four',
      ball: makeSyntheticBall({
        seq: 5,
        label: '0.5',
        extrasType: 'no_ball',
        extras: 1,
        runsOffBat: 4,
        boundary: 4,
        totalRuns: 5,
        isLegal: false,
      }),
    },
  ];

  // 5 single requests + 1 two-ball batch = 6 total provider requests max.
  for (const c of singleCases) {
    const res = await service.generateForDelivery(c.ball);
    console.log(c.name, {
      seq: res.seq,
      source: res.source,
      outcome: res.outcome,
      durationMs: res.durationMs,
      failureReason: res.failureReason,
      text: res.text,
    });
    if (res.source !== 'ai') process.exitCode = 1;
    if (res.source !== 'ai' && res.failureReason !== 'factual_mismatch') {
      console.error('Stopping early due to provider unavailability/rate limit.');
      process.exit(1);
    }
  }

  const batchResults = await service.generateForBatch([
    makeSyntheticBall({ seq: 6, label: '0.6', runsOffBat: 1, totalRuns: 1 }),
    makeSyntheticBall({
      seq: 7,
      label: '1.1',
      extrasType: 'wide',
      extras: 1,
      totalRuns: 1,
      isLegal: false,
    }),
  ]);
  for (const res of batchResults) {
    if (res.source !== 'ai') process.exitCode = 1;
    console.log('Batch item', {
      seq: res.seq,
      source: res.source,
      outcome: res.outcome,
      durationMs: res.durationMs,
      failureReason: res.failureReason,
      text: res.text,
    });
  }
}

main().catch(() => {
  console.error('Live commentary check failed. Check Gemini configuration and connectivity.');
  process.exit(1);
});
