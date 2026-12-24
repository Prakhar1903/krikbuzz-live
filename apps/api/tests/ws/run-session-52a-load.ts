import assert from 'node:assert/strict';
import { once } from 'node:events';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import pino from 'pino';
import { WebSocket } from 'ws';
import { createChatService } from '../../src/modules/chat/index.js';
import { createApp } from '../../src/app.js';
import type { AiTextProvider } from '../../src/modules/ai/ai.types.js';
import {
  createAskGeminiInterpreter,
  createAskService,
} from '../../src/modules/ask/index.js';
import {
  createSimulatorScheduler,
  createSimulatorService,
} from '../../src/modules/simulator/index.js';
import { createWsHub } from '../../src/modules/ws/index.js';
import {
  createTestConfig,
  createTestPool,
  getLocalTestDatabaseUrl,
  prepareTestDatabase,
} from '../helpers.js';

import { createCommentaryService, createCommentaryWorker } from '../../src/modules/commentary/index.js';

function makeAiLines(prompt: string) {
  const parsed = JSON.parse(prompt) as {
    deliveries: Array<{
      seq: number;
      openings?: string[];
      endings?: string[];
      alternatives?: string[];
    }>;
  };
  return parsed.deliveries.map((d) => ({
    seq: d.seq,
    style: 'calm' as const,
    line:
      d.alternatives && d.alternatives.length > 0
        ? d.alternatives[0]!
        : `${d.openings?.[0] ?? '{BOWLER} to {BATTER}, '}${d.endings?.[0] ?? 'no run.'}`,
  }));
}

function percentile(sorted: readonly number[], q: number): number {
  if (sorted.length === 0) return 0;
  return sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * q))]!;
}

async function main() {
  getLocalTestDatabaseUrl();
  const pool = createTestPool();
  const logger = pino({ level: 'silent' });
  await prepareTestDatabase(pool);

  const delayMs = process.argv.includes('--slow') ? 3500 : 200;
  let providerCalls = 0;
  let maxPoolWaiting = 0;
  const monitor = setInterval(() => { maxPoolWaiting = Math.max(maxPoolWaiting, pool.waitingCount); }, 20);
  const commentaryProvider: AiTextProvider = {
    name: 'gemini',
    async generateStructuredJson(req) {
      await new Promise(r => setTimeout(r, 120));
      return { ok: true, rawJsonText: JSON.stringify({ items: makeAiLines(req.userText) }), durationMs: 120 };
    },
  };
  const commentaryService = createCommentaryService({
    provider: commentaryProvider,
    logger,
    enabled: true,
    model: 'gemini-3.5-flash-lite',
    timeoutMs: 8000,
    maxConcurrency: 2,
    maxBatchSize: 2,
  });

  const commentaryWorker = createCommentaryWorker({
    pool,
    logger,
    commentaryService,
    enabled: true,
    matchId: 'demo',
    maxConcurrency: 2,
    batchSize: 2,
    maxBatchWaitMs: 2800,
    maxAttempts: 3,
    retryBaseMs: 500,
    retryMaxMs: 5000,
    pollMs: 500,
  });

  const delayedAiProvider: AiTextProvider = {
    name: 'gemini',
    async generateStructuredJson() {
      providerCalls += 1;
      await new Promise((r) => setTimeout(r, delayMs));
      return {
        ok: true,
        rawJsonText: JSON.stringify({
          intent: 'TOP_SCORER',
          scope: 'MATCH',
          team: null,
          player: null,
          secondPlayer: null,
          innings: null,
          over: null,
          window: null,
        }),
        durationMs: delayMs,
      };
    },
  };

  const sim = createSimulatorService({
    pool,
    logger,
    defaultSeed: 20261221,
    intervalMs: 2500,
    recoveryPolicy: 'fail',
    commentaryEnabled: true,
  });
  const scheduler = createSimulatorScheduler({
    service: sim,
    logger,
    matchId: 'demo',
    intervalMs: 2500,
    enabled: true,
  });

  const askService = createAskService({
    pool,
    logger,
    interpreter: createAskGeminiInterpreter({
      provider: delayedAiProvider,
      model: 'gemini-3.5-flash-lite',
      timeoutMs: 6000,
      maxConcurrency: 4,
      logger,
    }),
    aiEnabled: true,
  });

  const chatService = createChatService({
    pool, logger, moderator: { async moderate() { return { status: 'allowed' }; } },
  });
  const app = createApp({
    chatService,
    config: createTestConfig({
      askAiEnabled: true,
      askRateLimitGuest: 100,
      askRateLimitUser: 100,
    }),
    pool,
    logger,
    simulatorService: sim,
    simulatorScheduler: scheduler,
    askService,
    commentaryWorker,
  });

  const server = http.createServer(app);
  const wsHub = createWsHub({ pool, logger, server, simulatorService: sim, commentaryWorker, chatService });

  const ballCommitTs = new Map<number, number>();
  const committedSeqs: number[] = [];
  sim.onDeliveryCommitted((e) => {
    ballCommitTs.set(e.ball.seq, performance.now());
    committedSeqs.push(e.ball.seq);
    commentaryWorker.wake();
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as AddressInfo).port;
  const baseHttp = `http://127.0.0.1:${port}`;
  const baseWs = `ws://127.0.0.1:${port}/ws?matchId=demo`;

  let chatFrames = 0;
  let predictionFrames = 0;
  let commentaryFrames = 0;
  const ballLatencies: number[] = [];
  const clients: Array<{ ws: WebSocket; seqs: number[]; dupes: number }> = [];

  try {
    for (let i = 0; i < 50; i += 1) {
      const ws = new WebSocket(i < 25 ? baseWs : baseWs + '&updates=predictions,chat,commentary');
      const rec = { ws, seqs: [] as number[], dupes: 0 };
      ws.on('message', (d) => {
        const now = performance.now();
        const f = JSON.parse(d.toString()) as { type: string; seq?: number };
        if (f.type === 'chat_message') chatFrames++;
        if (f.type === 'predictions_updated') predictionFrames++;
        if (f.type === 'commentary_updated') commentaryFrames++;
        if (f.type === 'ball' && typeof f.seq === 'number') {
          if (rec.seqs.includes(f.seq)) rec.dupes += 1;
          else rec.seqs.push(f.seq);
          const ts = ballCommitTs.get(f.seq);
          if (ts !== undefined) ballLatencies.push(now - ts);
        }
      });
      await once(ws, 'open');
      clients.push(rec);
    }

    const signup = await fetch(baseHttp + '/api/auth/signup', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'load52@example.com', name: 'Load Fan', password: 'Password123!' }),
    });
    assert.equal(signup.status, 201);
    const { token } = await signup.json() as { token: string };
    const fanPost = async (resource: string, data: object) => {
      const response = await fetch(baseHttp + '/api/matches/demo/' + resource, {
        method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
        body: JSON.stringify(data),
      });
      assert.equal(response.status, 201);
    };
    await fanPost('predictions', { innings: 1, over: 0, bucket: '6-10' });
    commentaryWorker.start();
    scheduler.start();
    const deadline = performance.now() + 25_000;
    while (!committedSeqs.length && performance.now() < deadline) {
      await new Promise(r => setTimeout(r, 25));
    }
    assert.ok(committedSeqs.length > 0, 'Simulator did not start');

    const askLatencies: number[] = [];
    let askOk = 0;
    let askFailures = 0;

    const questions = [
      'What is the current score?',
      'Who is the top scorer?',
      'Who has taken the most wickets?',
      'Which batter looks best on runs right now?',
      'How many sixes have been hit?',
    ];

    // Launch six bursts independently so slow provider calls overlap live balls.
    await Promise.all(Array.from({ length: 6 }, async (_, round) => {
      await new Promise(r => setTimeout(r, round * 2400));
      if (round === 1 || round === 4) await fanPost('chat', { text: 'Great over ' + round });
      await Promise.all(questions.map(async (question, index) => {
        const t0 = performance.now();
        const res = await fetch(`${baseHttp}/api/matches/demo/ask`, {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          // Context disables interpretation caching for the provider workload.
          body: JSON.stringify({ question, context: { cycleNumber: 1 } }),
        });
        const body = await res.json() as { status: string; intent: string; interpretation: string; asOfSeq: number };
        askLatencies.push(performance.now() - t0);
        const expected = ['CURRENT_SCORE', 'TOP_SCORER', 'MOST_WICKETS', 'TOP_SCORER', 'TEAM_SIXES'];
        if (res.ok && body.status === 'answered' && body.intent === expected[index] &&
            body.asOfSeq > 0 && (index !== 3 || body.interpretation === 'gemini')) askOk += 1;
        else askFailures += 1;
      }));
    }));
    while (committedSeqs.length < 6 && performance.now() < deadline) {
      await new Promise(r => setTimeout(r, 25));
    }
    await scheduler.stop();
    await new Promise((r) => setTimeout(r, 200));

    const sortedBall = [...ballLatencies].sort((a, b) => a - b);
    const sortedAsk = [...askLatencies].sort((a, b) => a - b);
    let missing = 0;
    let dupes = 0;
    for (const c of clients) {
      if (c.seqs.length !== committedSeqs.length) missing += committedSeqs.length - c.seqs.length;
      dupes += c.dupes;
      c.ws.close();
    }

    const times = [...ballCommitTs.values()];
    const maxIntervalMs = Math.max(...times.slice(1).map((t, i) => t - times[i]!));
    const worker = await commentaryWorker.getStatus('demo');
    const pick = await pool.query("SELECT status, points_awarded FROM predictions WHERE match_id = 'demo'");
    const report = {
      chatFrames, predictionFrames, commentaryFrames, prediction: pick.rows[0],
      delayMs, providerCalls, maxPoolWaiting, maxIntervalMs,
      commentaryPublished: worker.completedAiCount,
      ballFrames: sortedBall.length,
      wsClients: clients.length,
      committedBalls: committedSeqs.length,
      missingBalls: missing,
      duplicateBalls: dupes,
      wsBallP95Ms: Number(percentile(sortedBall, 0.95).toFixed(2)),
      wsBallMaxMs: Number((sortedBall.at(-1) ?? 0).toFixed(2)),
      askRequests: askOk + askFailures,
      askOk,
      askFailures,
      askP50Ms: Number(percentile(sortedAsk, 0.5).toFixed(2)),
      askP95Ms: Number(percentile(sortedAsk, 0.95).toFixed(2)),
      askMaxMs: Number((sortedAsk.at(-1) ?? 0).toFixed(2)),
    };
    console.log(JSON.stringify(report, null, 2));

    assert.equal(chatFrames, 50);
    assert.ok(commentaryFrames >= 25 && predictionFrames >= 25);
    assert.deepEqual(pick.rows, [{ status: 'settled', points_awarded: 10 }]);
    assert.ok(committedSeqs.length >= 6);
    assert.ok(maxIntervalMs <= 3000);
    assert.ok(worker.completedAiCount > 0);
    assert.equal(providerCalls, 6);
    assert.equal(sortedBall.length, committedSeqs.length * 50);
    for (const c of clients) assert.deepEqual(c.seqs, committedSeqs);
    assert.equal(missing, 0);
    assert.equal(dupes, 0);
    assert.equal(askFailures, 0);
    assert.ok((sortedBall.at(-1) ?? 0) < 1000);
  } finally {
    await scheduler.stop();
    clearInterval(monitor);
    await commentaryWorker.stop();
    await wsHub.stop();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await pool.end();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
