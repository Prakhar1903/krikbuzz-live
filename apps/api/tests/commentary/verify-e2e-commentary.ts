import assert from 'node:assert/strict';
import { once } from 'node:events';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import pino from 'pino';
import { WebSocket } from 'ws';
import { createApp } from '../../src/app.js';
import { loadAppConfig } from '../../src/config/env.js';
import { createGeminiProvider } from '../../src/modules/ai/index.js';
import { createCommentaryService, createConfiguredCommentaryWorker } from '../../src/modules/commentary/index.js';
import { createSimulatorService } from '../../src/modules/simulator/index.js';
import { createWsHub } from '../../src/modules/ws/index.js';
import { createTestPool, getLocalTestDatabaseUrl, prepareTestDatabase } from '../helpers.js';

async function waitUntil(ready: () => boolean, timeoutMs: number, label: string): Promise<void> {
  const end = Date.now() + timeoutMs;
  while (!ready()) {
    if (Date.now() >= end) throw new Error(`Timed out waiting for: ${label}`);
    await new Promise((r) => setTimeout(r, 25));
  }
}

async function main() {
  if (!process.argv.includes('--live')) {
    console.log('Pass --live to run the controlled real Gemini E2E commentary verification.');
    process.exit(0);
  }

  getLocalTestDatabaseUrl();
  const baseConfig = loadAppConfig({
    ...process.env,
    DATABASE_URL: getLocalTestDatabaseUrl(),
    AI_COMMENTARY_ENABLED: 'true',
    AI_COMMENTARY_BATCH_SIZE: '2',
    AI_COMMENTARY_MAX_BATCH_WAIT_MS: '800',
    AI_COMMENTARY_MAX_ATTEMPTS: '1',
    AI_COMMENTARY_POLL_MS: '1000',
    SIMULATOR_ENABLED: 'false',
    LOG_LEVEL: 'silent',
  });

  if (!baseConfig.geminiApiKey || baseConfig.aiProvider !== 'gemini') {
    console.log('Skipping live Gemini E2E: GEMINI_API_KEY is not configured.');
    process.exit(1);
  }

  const pool = createTestPool();
  const logger = pino({ level: 'silent' });
  await prepareTestDatabase(pool);

  const simulatorService = createSimulatorService({
    pool,
    logger,
    defaultSeed: baseConfig.simulatorSeed,
    intervalMs: baseConfig.simulatorIntervalMs,
    recoveryPolicy: baseConfig.simulatorRecoveryPolicy,
    commentaryEnabled: true,
  });

  let calls = 0;
  const provider = createGeminiProvider({
    apiKey: baseConfig.geminiApiKey,
    fetchImpl: async (url, init) => {
      if (calls >= 4) throw new Error('Provider request limit reached');
      calls++;
      return fetch(url, init);
    },
  });
  const commentaryWorker = createConfiguredCommentaryWorker({
    commentaryService: createCommentaryService({
      provider, enabled: true, model: baseConfig.aiCommentaryModel,
      timeoutMs: baseConfig.aiCommentaryTimeoutMs, maxConcurrency: 2, maxBatchSize: 2,
    }),
    config: baseConfig,
    pool,
    logger,
  });

  simulatorService.onDeliveryCommitted(() => {
    commentaryWorker.wake();
  });

  const app = createApp({
    config: baseConfig,
    pool,
    logger,
    simulatorService,
    commentaryWorker,
  });

  const server = http.createServer(app);
  const wsHub = createWsHub({
    pool,
    logger,
    server,
    simulatorService,
    commentaryWorker,
    options: { reconcileIntervalMs: 5000 },
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as AddressInfo).port;
  const baseHttp = `http://127.0.0.1:${port}`;
  const baseWs = `ws://127.0.0.1:${port}/ws`;

  try {
    const ballOnlyFrames: Array<Record<string, unknown>> = [];
    const wsBallOnly = new WebSocket(`${baseWs}?matchId=demo&since=0`);
    wsBallOnly.on('message', (d) => ballOnlyFrames.push(JSON.parse(d.toString())));
    await once(wsBallOnly, 'open');

    const commFrames: Array<Record<string, unknown>> = [];
    const wsComm = new WebSocket(`${baseWs}?matchId=demo&since=0&updates=commentary&commentarySince=0`);
    wsComm.on('message', (d) => commFrames.push(JSON.parse(d.toString())));
    await once(wsComm, 'open');


    for (let i = 1; i <= 3; i += 1) {
      const committed = await simulatorService.advanceMatch('demo', { mode: 'manual' });
      assert.equal(committed.status, 'committed');

    }

    await waitUntil(() => ballOnlyFrames.filter((f) => f.type === 'ball').length === 3, 5000, '3 ball-only frames');
    await waitUntil(() => commFrames.filter((f) => f.type === 'ball').length === 3, 5000, '3 ball frames');

    assert(commFrames.every((f) => f.commentaryStatus === 'pending'));
    commentaryWorker.start();

    await waitUntil(
      () => commFrames.filter((f) => f.type === 'commentary_updated').length === 3,
      20_000,
      '3 commentary_updated frames',
    );

    // Ball-only client must NOT have received any commentary_updated frames.
    assert.equal(ballOnlyFrames.some((f) => f.type === 'commentary_updated'), false);

    // Verify REST history & recovery endpoints.
    const ballsRes = await fetch(`${baseHttp}/api/matches/demo/balls?since=0`);
    assert.equal(ballsRes.status, 200);
    const ballsJson = (await ballsRes.json()) as {
      balls: Array<{ seq: number; commentary: string | null; commentaryStatus: string }>;
    };
    assert.equal(ballsJson.balls.length, 3);
    for (const b of ballsJson.balls) {
      assert.ok(b.commentary && b.commentary.length > 0);
      assert.ok(b.commentaryStatus === 'ready' || b.commentaryStatus === 'failed');
    }

    const commRes = await fetch(`${baseHttp}/api/matches/demo/commentary?since=0&limit=10`);
    assert.equal(commRes.status, 200);
    const commJson = (await commRes.json()) as {
      latestCommentarySeq: number;
      updates: Array<{
        commentarySeq: number;
        ballSeq: number;
        commentary: string;
        commentaryStatus: string;
        source: string;
      }>;
    };
    assert.equal(commJson.latestCommentarySeq, 3);
    assert.equal(commJson.updates.length, 3);

    // Verify reconnect recovery with commentarySince=0.
    const recoveredFrames: Array<Record<string, unknown>> = [];
    const wsRecover = new WebSocket(`${baseWs}?matchId=demo&since=3&updates=commentary&commentarySince=0`);
    wsRecover.on('message', (d) => recoveredFrames.push(JSON.parse(d.toString())));
    await once(wsRecover, 'open');
    await waitUntil(
      () => recoveredFrames.filter((f) => f.type === 'commentary_updated').length === 3,
      5000,
      '3 recovered commentary frames',
    );

    const status = await commentaryWorker.getStatus('demo');
    console.log(
      JSON.stringify(
        {
          calls, status,
          updates: commJson.updates,
        },
        null,
        2,
      ),
    );

    assert(calls > 0 && calls <= 4);
    assert.equal(status.completedAiCount, 3, 'Fallback is not successful AI generation');
    for (const frames of [commFrames, recoveredFrames]) {
      const updates = frames.filter((f) => f.type === 'commentary_updated');
      assert.deepEqual(updates.map((f) => f.commentarySeq), [1, 2, 3]);
      for (const [i, frame] of updates.entries()) {
        const stored = commJson.updates[i]!;
        assert.equal(stored.source, 'ai');
        assert.equal(stored.commentaryStatus, 'ready');
        assert.equal(frame.ballSeq, stored.ballSeq);
        assert.equal(frame.commentary, stored.commentary);
        assert.equal(ballsJson.balls.find((b) => b.seq === stored.ballSeq)?.commentary, stored.commentary);
      }
    }
    wsBallOnly.close();
    wsComm.close();
    wsRecover.close();
  } finally {
    await commentaryWorker.stop();
    await wsHub.stop();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await pool.end();
  }
}

main().catch((err) => {
  console.error('Live commentary verification failed', err instanceof Error ? err.name : 'error');
  process.exit(1);
});
