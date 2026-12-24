import pino from 'pino';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createAskGeminiInterpreter, createAskService } from '../../src/modules/ask/index.js';
import {
  createInningsSummaryService,
  createInningsSummaryWorker,
  readInningsSummariesForMatch,
} from '../../src/modules/innings-summary/index.js';
import { getScorecardSnapshot } from '../../src/modules/matches/matches.queries.js';
import { createSimulatorService } from '../../src/modules/simulator/index.js';
import { createTestPool, prepareTestDatabase } from '../helpers.js';

const pool = createTestPool();
const logger = pino({ level: 'silent' });

describe('cross-feature statistical consistency at the same snapshot', () => {
  beforeAll(async () => {
    await prepareTestDatabase(pool);
  });

  afterAll(async () => {
    await pool.end();
  });

  it('agrees across scorecard, Ask the Match, and Innings Summary for Innings 1 and active Innings 2', async () => {
    const simulator = createSimulatorService({
      pool,
      logger,
      defaultSeed: 20261221,
      intervalMs: 2500,
      recoveryPolicy: 'fail',
      commentaryEnabled: false,
    });

    // Complete Innings 1 and advance 12 deliveries into Innings 2
    let innings1Completed = false;
    let innings2Balls = 0;
    while (innings2Balls < 12) {
      const res = await simulator.advanceMatch('demo', { mode: 'manual' });
      if (res.status === 'committed') {
        if (res.events.some((e) => e.type === 'innings_completed')) {
          innings1Completed = true;
        } else if (innings1Completed) {
          innings2Balls += 1;
        }
      }
    }

    // Generate Innings 1 deterministic recap
    const worker = createInningsSummaryWorker({
      pool,
      logger,
      summaryService: createInningsSummaryService({
        provider: null,
        logger,
        enabled: false,
        model: 'gemini-3.5-flash-lite',
        timeoutMs: 1000,
      }),
    });
    expect(await worker.processOneJob()).toBe(true);

    const scorecard = await getScorecardSnapshot(pool, 'demo');
    expect(scorecard).not.toBeNull();
    const inn1Card = scorecard!.completedInnings[0]!;
    const inn2Card = scorecard!.currentInnings!;

    const summaryRes = await readInningsSummariesForMatch(pool, { matchId: 'demo', cycleNumber: 1 });
    const inn1Recap = summaryRes.summaries.find((s) => s.innings === 1)!;
    expect(inn1Recap.statistics).not.toBeNull();

    // 1. Scorecard vs Innings 1 Recap must match 100%
    expect(inn1Recap.statistics!.runs).toBe(inn1Card.runs);
    expect(inn1Recap.statistics!.wickets).toBe(inn1Card.wickets);
    expect(inn1Recap.statistics!.legalBalls).toBe(inn1Card.legalBalls);
    expect(inn1Recap.statistics!.overs).toBe(inn1Card.overs);
    expect(inn1Recap.statistics!.extras.total).toBe(inn1Card.extras.total);

    // 2. Ask the Match vs Scorecard (current innings & first innings)
    const askService = createAskService({
      pool,
      logger,
      aiEnabled: false,
      interpreter: createAskGeminiInterpreter({
        provider: {
          name: 'gemini',
          async generateStructuredJson() {
            return { ok: false, reason: 'missing_api_key', durationMs: 0 };
          },
        },
        model: 'gemini-3.5-flash-lite',
        timeoutMs: 1000,
        maxConcurrency: 1,
      }),
    });

    const currentScoreAsk = await askService.askMatch({
      matchId: 'demo',
      question: 'What is the current score?',
    });
    expect(currentScoreAsk.asOfSeq).toBe(scorecard!.match.latestSeq);
    expect(currentScoreAsk.answer).toContain(`${inn2Card.runs}/${inn2Card.wickets}`);
    expect(currentScoreAsk.answer).toContain(inn2Card.overs);

    const firstInningsAsk = await askService.askMatch({
      matchId: 'demo',
      question: 'What was the first innings score?',
    });
    expect(firstInningsAsk.answer).toContain(`${inn1Card.runs}/${inn1Card.wickets}`);
    expect(firstInningsAsk.answer).toContain(inn1Card.overs);

    const extrasMatchAsk = await askService.askMatch({
      matchId: 'demo',
      question: 'How many extras have been conceded?',
    });
    expect(extrasMatchAsk.answer).toContain(
      String(inn1Card.extras.total + inn2Card.extras.total),
    );

    const extrasInningsAsk = await askService.askMatch({
      matchId: 'demo',
      question: 'How many extras have been conceded this innings?',
    });
    expect(extrasInningsAsk.answer).toContain(String(inn2Card.extras.total));
  });
});
