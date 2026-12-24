import http from 'node:http';
import pino from 'pino';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import { createApp } from '../../src/app.js';
import {
  claimDueInningsSummaryJob,
  completeInningsSummaryWithLease,
  createInningsSummaryService,
  createInningsSummaryWorker,
  readInningsSummariesForMatch,
  recoverRecentCompletedInningsJobs,
} from '../../src/modules/innings-summary/index.js';
import { createSimulatorService } from '../../src/modules/simulator/index.js';
import { createWsHub } from '../../src/modules/ws/index.js';
import {
  createTestConfig,
  createTestPool,
  prepareTestDatabase,
} from '../helpers.js';

const pool = createTestPool();
const logger = pino({ level: 'silent' });
const config = createTestConfig({
  aiCommentaryEnabled: false,
  inningsSummaryEnabled: true,
});

function waitForOpen(ws: WebSocket): Promise<void> {
  if (ws.readyState === WebSocket.OPEN) return Promise.resolve();
  return new Promise((resolve, reject) => {
    ws.once('open', () => resolve());
    ws.once('error', (err) => reject(err));
  });
}

describe('innings summary integration (DB + Worker + REST + WS)', () => {
  beforeAll(async () => {
    await prepareTestDatabase(pool);
  });

  beforeEach(async () => {
    await prepareTestDatabase(pool);
  });

  afterAll(async () => {
    await pool.end();
  });

  it('creates one summary job atomically on innings completion, claims with SKIP LOCKED, rejects stale lease, and serves REST', async () => {
    const simulator = createSimulatorService({
      pool,
      logger,
      defaultSeed: 20261221,
      intervalMs: 2500,
      recoveryPolicy: 'fail',
      commentaryEnabled: false,
    });

    // Advance until 1st innings completes (max 150 deliveries)
    let innings1EndSeq = 0;
    for (let i = 0; i < 150; i += 1) {
      const res = await simulator.advanceMatch('demo', { mode: 'manual' });
      if (res.status === 'committed' && res.events.some((e) => e.type === 'innings_completed')) {
        innings1EndSeq = res.latestSeq;
        break;
      }
    }
    expect(innings1EndSeq).toBeGreaterThan(0);

    // Pending summary visible on REST without private lease fields
    const app = createApp({ config, pool, logger, simulatorService: simulator });
    const pendingRes = await request(app).get('/api/matches/demo/innings-summaries');
    expect(pendingRes.status).toBe(200);
    expect(pendingRes.body.summaries).toHaveLength(1);
    expect(pendingRes.body.summaries[0].status).toBe('pending');
    expect(pendingRes.body.summaries[0].lease_token).toBeUndefined();

    // Concurrent claim: only 1 worker can claim the pending job
    const [claim1, claim2] = await Promise.all([
      claimDueInningsSummaryJob(pool, { leaseMs: 30_000, maxAttempts: 2 }),
      claimDueInningsSummaryJob(pool, { leaseMs: 30_000, maxAttempts: 2 }),
    ]);
    expect(Boolean(claim1) !== Boolean(claim2)).toBe(true);
    const claimed = claim1 ?? claim2!;

    // Stale lease token cannot complete the job
    const staleAttempt = await completeInningsSummaryWithLease(pool, {
      id: claimed.id,
      leaseToken: '00000000-0000-0000-0000-000000000000',
      status: 'fallback',
      source: 'deterministic',
      headline: 'Stale headline',
      summaryText: 'Stale summary text that must not persist.',
      highlights: [
        {
          id: 'highlight-1',
          type: 'a',
          category: 'observation',
          title: 'A',
          description: 'Desc A',
          primaryMetric: { label: 'L', value: '1' },
          secondaryMetrics: [],
          playerIds: [],
          evidenceRefs: [],
        },
        {
          id: 'highlight-2',
          type: 'b',
          category: 'observation',
          title: 'B',
          description: 'Desc B',
          primaryMetric: { label: 'L', value: '2' },
          secondaryMetrics: [],
          playerIds: [],
          evidenceRefs: [],
        },
        {
          id: 'highlight-3',
          type: 'c',
          category: 'observation',
          title: 'C',
          description: 'Desc C',
          primaryMetric: { label: 'L', value: '3' },
          secondaryMetrics: [],
          playerIds: [],
          evidenceRefs: [],
        },
      ],
      statistics: {
        matchId: 'demo',
        cycleNumber: 1,
        innings: 1,
        battingTeamId: 'india',
        bowlingTeamId: 'australia',
        battingTeam: 'India',
        bowlingTeam: 'Australia',
        startSeq: 1,
        endSeq: innings1EndSeq,
        endReason: 'overs_completed',
        runs: 100,
        wickets: 2,
        legalBalls: 120,
        overs: '20.0',
        runRate: '5.00',
        fours: 5,
        sixes: 2,
        boundaryRuns: 32,
        dotBalls: 40,
        extras: { wides: 1, noBalls: 0, byes: 0, legByes: 0, total: 1 },
        topScorers: [],
        notableBatters: [],
        bestBowlers: [],
        notableBowlers: [],
        highestPartnership: null,
        phases: [],
        target: null,
        runsRequiredBeforeFinalBall: null,
        ballsRemaining: null,
        wicketsRemaining: null,
        result: null,
      },
      momentum: [],
      facts: {
        schemaVersion: 1,
        matchId: 'demo',
        cycleNumber: 1,
        innings: 1,
        battingTeam: 'India',
        bowlingTeam: 'Australia',
        approvedPlayerNames: [],
        approvedTeamNames: ['India', 'Australia'],
        placeholders: {},
        allowedNumbers: [],
      },
      lastErrorCode: null,
    });
    expect(staleAttempt).toBeNull();

    // Expire the lease and let worker reclaim and finish it with mock Gemini
    await pool.query(
      `UPDATE innings_summaries SET lease_expires_at = clock_timestamp() - interval '5 seconds' WHERE id = $1`,
      [claimed.id],
    );

    let aiCalls = 0;
    const summaryService = createInningsSummaryService({
      provider: {
        name: 'gemini',
        async generateStructuredJson() {
          aiCalls += 1;
          return {
            ok: true,
            rawJsonText: JSON.stringify({
              headline: 'score', narrative: ['batting', 'bowling', 'extras'],
              titles: ['specific', 'category', 'specific'],
            }),
            durationMs: 10,
          };
        },
      },
      logger,
      enabled: true,
      model: 'gemini-3.5-flash-lite',
      timeoutMs: 3000,
    });

    const worker = createInningsSummaryWorker({
      pool,
      logger,
      summaryService,
      maxAttempts: 3,
      leaseMs: 30_000,
    });

    const processed = await worker.processOneJob();
    expect(processed).toBe(true);
    expect(aiCalls).toBe(1);

    // Reading REST again returns ready summary and does NOT invoke Gemini again
    const readyRes = await request(app).get('/api/matches/demo/innings-summaries');
    expect(readyRes.status).toBe(200);
    expect(readyRes.body.summaries[0].status).toBe('ready');
    expect(readyRes.body.summaries[0].source).toBe('gemini');
    expect(readyRes.body.summaries[0].highlights).toHaveLength(3);
    expect(aiCalls).toBe(1);

    // Query validation checks
    expect((await request(app).get('/api/matches/unknown-match/innings-summaries')).status).toBe(404);
    expect((await request(app).get('/api/matches/demo/innings-summaries?cycleNumber=abc')).status).toBe(400);
    expect((await request(app).get('/api/matches/demo/innings-summaries?cycleNumber=1&cycleNumber=2')).status).toBe(400);
  });

  it('rolls back a final ball and recovers an expired final attempt after rollover', async () => {
    const simulator = createSimulatorService({
      pool, logger, defaultSeed: 20261221, intervalMs: 2500,
      recoveryPolicy: 'fail', commentaryEnabled: false,
    });
    for (let i = 0; i < 119; i++) await simulator.advanceMatch('demo', { mode: 'manual' });
    await expect(simulator.advanceMatch('demo', {
      mode: 'manual', beforeCommitHook: () => { throw new Error('rollback fixture'); },
    })).rejects.toThrow();
    expect((await pool.query('SELECT id FROM innings_summaries')).rowCount).toBe(0);
    for (let i = 120; i <= 243; i++) await simulator.advanceMatch('demo', { mode: 'manual' });
    const lease = await claimDueInningsSummaryJob(pool, { leaseMs: 5000, maxAttempts: 1 });
    expect(lease?.innings).toBe(1);
    await pool.query("UPDATE innings_summaries SET lease_expires_at = clock_timestamp() - interval '1 second' WHERE id = $1", [lease!.id]);
    let calls = 0;
    const worker = createInningsSummaryWorker({
      pool, logger, maxAttempts: 1,
      summaryService: { async generateRecap() { calls++; throw new Error('unexpected generation'); } },
    });
    expect(await worker.processOneJob()).toBe(true);
    expect(calls).toBe(0);
    const old = await readInningsSummariesForMatch(pool, { matchId: 'demo', cycleNumber: 1 });
    expect(old.summaries).toHaveLength(2);
    expect(old.summaries[0]).toMatchObject({ status: 'fallback', endSeq: 120, statistics: {
      runs: 173, wickets: 4, bestBowlers: [{ name: 'Dylan Whitaker', runsConceded: 31, wickets: 2 }],
    } });
    expect(old.summaries[0]?.highlights).toHaveLength(3);
    const current = await readInningsSummariesForMatch(pool, { matchId: 'demo' });
    expect(current.cycleNumber).toBe(2);
    expect(current.summaries).toHaveLength(0);
  });

  it('delivers innings_summary_updated to summaries subscribers after endSeq and never to ball-only clients', async () => {
    const simulator = createSimulatorService({
      pool,
      logger,
      defaultSeed: 20261221,
      intervalMs: 2500,
      recoveryPolicy: 'fail',
      commentaryEnabled: false,
    });

    const summaryService = createInningsSummaryService({
      provider: null,
      logger,
      enabled: false,
      model: 'gemini-3.5-flash-lite',
      timeoutMs: 2000,
    });

    const worker = createInningsSummaryWorker({
      pool,
      logger,
      summaryService,
      pollMs: 500,
    });

    const app = createApp({ config, pool, logger, simulatorService: simulator });
    const server = http.createServer(app);
    const wsHub = createWsHub({
      pool,
      logger,
      server,
      simulatorService: simulator,
      inningsSummaryWorker: worker,
      options: { reconcileIntervalMs: 60_000 },
    });

    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const addr = server.address() as { port: number };
    const baseUrl = `ws://127.0.0.1:${addr.port}`;

    worker.start();

    const ballOnlyWs = new WebSocket(`${baseUrl}/ws?matchId=demo&since=0`);
    const summaryWs = new WebSocket(`${baseUrl}/ws?matchId=demo&since=0&updates=summaries`);
    await Promise.all([waitForOpen(ballOnlyWs), waitForOpen(summaryWs)]);

    const ballOnlyFrames: Array<{ type: string }> = [];
    const summaryClientFrames: Array<{ type: string; seq?: number; endSeq?: number }> = [];

    ballOnlyWs.on('message', (data) => {
      ballOnlyFrames.push(JSON.parse(data.toString()) as { type: string });
    });
    summaryWs.on('message', (data) => {
      summaryClientFrames.push(
        JSON.parse(data.toString()) as { type: string; seq?: number; endSeq?: number },
      );
    });

    // Complete 1st innings
    let endSeq = 0;
    for (let i = 0; i < 150; i += 1) {
      const res = await simulator.advanceMatch('demo', { mode: 'manual' });
      if (res.status === 'committed' && res.events.some((e) => e.type === 'innings_completed')) {
        endSeq = res.latestSeq;
        break;
      }
    }
    expect(endSeq).toBeGreaterThan(0);

    worker.wake();

    // Wait up to 3s for innings_summary_updated on summaryWs
    const deadline = Date.now() + 3000;
    while (
      Date.now() < deadline &&
      !summaryClientFrames.some((f) => f.type === 'innings_summary_updated')
    ) {
      await new Promise((r) => setTimeout(r, 50));
    }

    const summaryNoticeIdx = summaryClientFrames.findIndex(
      (f) => f.type === 'innings_summary_updated',
    );
    expect(summaryNoticeIdx).toBeGreaterThan(-1);

    // Final ball (endSeq) must have arrived BEFORE the summary notification
    const finalBallIdx = summaryClientFrames.findIndex(
      (f) => f.type === 'ball' && f.seq === endSeq,
    );
    expect(finalBallIdx).toBeGreaterThan(-1);
    expect(finalBallIdx).toBeLessThan(summaryNoticeIdx);

    // Ball-only client must NEVER receive innings_summary_updated
    expect(ballOnlyFrames.some((f) => f.type === 'innings_summary_updated')).toBe(false);

    // Verify bounded recovery helper is idempotent when job already exists
    expect(await recoverRecentCompletedInningsJobs(pool, 'demo')).toBe(0);
    const stored = await readInningsSummariesForMatch(pool, { matchId: 'demo', cycleNumber: 1 });
    expect(stored.summaries).toHaveLength(1);

    ballOnlyWs.close();
    summaryWs.close();
    await worker.stop();
    await wsHub.stop();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });
});
