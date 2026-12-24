import assert from 'node:assert/strict';
import request from 'supertest';
import { createApp } from '../../src/app.js';
import pino from 'pino';
import { loadAppConfig } from '../../src/config/env.js';
import { createGeminiProvider } from '../../src/modules/ai/index.js';
import {
  createAskGeminiInterpreter,
  createAskService,
} from '../../src/modules/ask/index.js';
import { createSimulatorService } from '../../src/modules/simulator/index.js';
import { createTestPool, getLocalTestDatabaseUrl, prepareTestDatabase } from '../helpers.js';

async function main() {
  if (!process.argv.includes('--live')) {
    console.log('Pass --live to run the controlled real Gemini Ask the Match verification.');
    process.exit(0);
  }

  getLocalTestDatabaseUrl();
  const config = loadAppConfig({
    ...process.env,
    DATABASE_URL: getLocalTestDatabaseUrl(),
    ASK_AI_ENABLED: 'true',
    LOG_LEVEL: 'silent',
  });

  if (!config.geminiApiKey) {
    throw new Error('GEMINI_API_KEY is not configured.');
  }

  const pool = createTestPool();
  const logger = pino({ level: 'silent' });
  await prepareTestDatabase(pool);

  try {
    const sim = createSimulatorService({
      pool,
      logger,
      defaultSeed: 20261221,
      intervalMs: 2500,
      recoveryPolicy: 'fail',
    });

    // Generate 18 deliveries for realistic batting/bowling/wicket stats.
    for (let i = 0; i < 18; i += 1) {
      await sim.advanceMatch('demo', { mode: 'manual' });
    }

    let geminiCalls = 0;
    const rawGemini = createGeminiProvider({ apiKey: config.geminiApiKey });
    const countingProvider = {
      name: 'gemini' as const,
      async generateStructuredJson(req: Parameters<typeof rawGemini.generateStructuredJson>[0]) {
        assert.ok(geminiCalls < 6, 'Exceeded 6-request live verification cap');
        geminiCalls += 1;
        const result = await rawGemini.generateStructuredJson(req);
        if (!result.ok) console.log({ reason: result.reason, status: result.statusCode });
        return result;
      },
    };

    const askService = createAskService({
      pool,
      logger,
      interpreter: createAskGeminiInterpreter({
        provider: countingProvider,
        model: config.askAiModel,
        timeoutMs: config.askAiTimeoutMs,
        maxConcurrency: 2,
        logger,
      }),
      aiEnabled: true,
    });

    const app = createApp({ config, pool, logger, simulatorService: sim, askService });
    const questions = [
      'Which batter has contributed the most runs in this match so far?',
      'Which bowler has dismissed the most batters in this innings?',
      'Compare Aarav Kulkarni and Rohan Deshmukh with the bat.',
      'What is the current partnership between the batters?',
      'How many runs came from boundaries so far?',
      'Tell me about the stadium pitch report and forecast for tomorrow.',
    ];

    // Fixed seed, independently checked against the 18 stored delivery rows.
    const expected = [
      ['TOP_SCORER', /Rohan Deshmukh leads the scoring with 9 runs from 9 balls/],
      ['MOST_WICKETS', /Dylan Whitaker leads the bowling with 1 wicket for 3 runs/],
      ['COMPARE_BATTERS', /Aarav Kulkarni has 8 runs .*Rohan Deshmukh has 9 runs/],
      ['CURRENT_PARTNERSHIP', /Kabir Malhotra and Aarav Kulkarni have added 2 runs from 3 legal balls/],
      ['BOUNDARY_RUNS', /^8 runs have come from boundaries/],
      ['UNSUPPORTED', /simulated cricket match/],
    ] as const;
    const results = [];
    for (const [index, q] of questions.entries()) {
      const start = performance.now();
      const before = geminiCalls;
      const { body: res } = await request(app).post('/api/matches/demo/ask').send({ question: q }).expect(200);
      const [intent, answerPattern] = expected[index]!;
      const needsAi = !['CURRENT_PARTNERSHIP', 'UNSUPPORTED'].includes(intent);
      const passed = res.intent === intent && res.asOfSeq === 18 && answerPattern.test(res.answer)
        && res.status === (intent === 'UNSUPPORTED' ? 'unsupported' : 'answered')
        && (needsAi ? geminiCalls > before && res.interpretation === 'gemini' : geminiCalls === before);
      results.push({
        question: q, passed, providerCalled: geminiCalls > before,
        intent: res.intent,
        status: res.status,
        interpretation: res.interpretation,
        source: res.source,
        answer: res.answer,
        durationMs: Math.round(performance.now() - start),
      });
    }

    console.log(JSON.stringify({ geminiCalls, results }, null, 2));
    assert.ok(results.every(r => r.passed), 'Gemini or factual verification failed');
  } finally {
    await pool.end();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
