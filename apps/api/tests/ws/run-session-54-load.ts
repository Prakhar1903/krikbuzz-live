import assert from 'node:assert/strict';
import { setTimeout as sleep } from 'node:timers/promises';
import { createSimulatorScheduler } from '../../src/modules/simulator/simulator.scheduler.js';
import http from 'node:http';
import pino from 'pino';
import request from 'supertest';
import WebSocket from 'ws';
import { createApp } from '../../src/app.js';
import {
  createAiCoordinator,
  type AiTextProvider,
  type StructuredGenerationRequest,
} from '../../src/modules/ai/index.js';
import { createAskGeminiInterpreter, createAskService } from '../../src/modules/ask/index.js';
import { createAiChatModerator } from '../../src/modules/chat/chat.ai-moderator.js';
import { createChatService } from '../../src/modules/chat/index.js';
import {
  createCommentaryService,
  createCommentaryWorker,
} from '../../src/modules/commentary/index.js';
import {
  createInningsSummaryService,
  createInningsSummaryWorker,
} from '../../src/modules/innings-summary/index.js';
import { createSimulatorService } from '../../src/modules/simulator/index.js';
import { createWsHub } from '../../src/modules/ws/index.js';
import {
  createTestConfig,
  createTestPool,
  getLocalTestDatabaseUrl,
  prepareTestDatabase,
} from '../helpers.js';

type LoadMode = 'ai_idle' | 'all_ai_active' | 'ai_degraded';

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length));
  return Number(sorted[idx]!.toFixed(2));
}

function makeCommentaryPayload(userText: string) {
  const parsed = JSON.parse(userText) as {
    deliveries: Array<{
      seq: number;
      openings?: string[];
      endings?: string[];
      alternatives?: string[];
    }>;
  };
  return JSON.stringify({
    items: parsed.deliveries.map((d) => ({
      seq: d.seq,
      style: 'calm',
      line:
        d.alternatives && d.alternatives.length > 0
          ? d.alternatives[0]!
          : `${d.openings?.[0] ?? '{BOWLER} to {BATTER}, '}${d.endings?.[0] ?? 'no run.'}`,
    })),
  });
}

async function runScenario(mode: LoadMode) {
  getLocalTestDatabaseUrl();
  const contractOnly = process.argv.includes('--contract-only');
  const scheduled = contractOnly || process.argv.includes('--scheduled');
  const count = scheduled ? 20 : mode === 'all_ai_active' ? 130 : 20;
  const pool = createTestPool();
  const logger = pino({ level: 'silent' });
  await prepareTestDatabase(pool);

  const config = createTestConfig({
    aiCommentaryEnabled: mode !== 'ai_idle',
    askAiEnabled: mode !== 'ai_idle',
    inningsSummaryEnabled: mode !== 'ai_idle',
  });

  const coordinator = createAiCoordinator({
    maxTotalConcurrent: 6,
    maxBackgroundConcurrent: 3,
    failureThreshold: 3,
    defaultCooldownMs: 4000,
    maxCooldownMs: 10000,
  });

  let commentaryBatches = 0;
  let commentaryBatchItems = 0;

  const makeMockProvider = (
    kind: 'moderation' | 'commentary' | 'ask' | 'innings_summary',
  ): AiTextProvider => {
    const base: AiTextProvider = {
      name: 'gemini',
      async generateStructuredJson(req: StructuredGenerationRequest) {
        if (mode === 'ai_degraded') {
          await new Promise((r) => setTimeout(r, 150));
          return { ok: false, reason: 'provider_error', statusCode: 503, durationMs: 150 };
        }
        if (kind === 'moderation') {
          await new Promise((r) => setTimeout(r, 120));
          const blocked = /idiot|stupid|abuse/i.test(req.userText);
          return {
            ok: true,
            rawJsonText: JSON.stringify({ classification: blocked ? 'harassment' : 'safe' }),
            durationMs: 120,
          };
        }
        if (kind === 'commentary') {
          await new Promise((r) => setTimeout(r, 250));
          const parsed = JSON.parse(req.userText) as { deliveries: unknown[] };
          commentaryBatches += 1;
          commentaryBatchItems += parsed.deliveries.length;
          return { ok: true, rawJsonText: makeCommentaryPayload(req.userText), durationMs: 250 };
        }
        if (kind === 'ask') {
          await new Promise((r) => setTimeout(r, 180));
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
            durationMs: 180,
          };
        }
        // innings_summary
        await new Promise((r) => setTimeout(r, 1200));
        return {
          ok: true,
          rawJsonText: JSON.stringify({
            headline: 'score',
            narrative: ['batting', 'bowling', 'extras'],
            titles: ['specific', 'category', 'specific'],
          }),
          durationMs: 1200,
        };
      },
    };
    return coordinator.wrapProvider(base, kind);
  };

  const simulator = createSimulatorService({
    pool,
    logger,
    defaultSeed: 20261221,
    intervalMs: 2500,
    recoveryPolicy: 'fail',
    commentaryEnabled: mode !== 'ai_idle',
  });

  // Seed without commentary jobs so the measured work has no pre-existing backlog.
  const seed = createSimulatorService({
    pool,
    logger,
    defaultSeed: 20261221,
    intervalMs: 2500,
    recoveryPolicy: 'fail',
    commentaryEnabled: false,
  });
  // Pre-warm to 114 legal balls (6 balls before Innings 1 completion)
  let preSeq = 0;
  for (let i = 0; i < 150; i += 1) {
    const res = await seed.advanceMatch('demo', { mode: 'manual' });
    if (res.status === 'committed') {
      preSeq = res.latestSeq;
      const legalRes = await pool.query<{ c: string }>(
        'SELECT COUNT(*)::text AS c FROM balls WHERE match_id = $1 AND is_legal = true',
        ['demo'],
      );
      if (Number(legalRes.rows[0]?.c ?? 0) >= 114) break;
    }
  }

  // Create 2 authenticated users for chat
  const appTemp = createApp({ config, pool, logger });
  const u1 = await request(appTemp)
    .post('/api/auth/signup')
    .send({ name: 'Fan One', email: 'fan1@example.com', password: 'Password123!' });
  const token1 = u1.body.token as string;
  const u2 = await request(appTemp)
    .post('/api/auth/signup')
    .send({ name: 'Fan Two', email: 'fan2@example.com', password: 'Password123!' });
  const token2 = u2.body.token as string;

  const chatService = createChatService({
    pool,
    logger,
    moderator: createAiChatModerator({
      provider: makeMockProvider('moderation'),
      model: 'gemini-3.5-flash-lite',
      timeoutMs: 4000,
      maxConcurrency: 5,
      logger,
    }),
  });

  const commentaryWorker = createCommentaryWorker({
    pool,
    logger,
    commentaryService: createCommentaryService({
      provider: mode === 'ai_idle' ? undefined : makeMockProvider('commentary'),
      enabled: mode !== 'ai_idle',
      model: 'gemini-3.5-flash-lite',
      timeoutMs: 4000,
      maxConcurrency: 2,
      maxBatchSize: 2,
      logger,
    }),
    enabled: mode !== 'ai_idle',
    batchSize: 2,
    maxBatchWaitMs: scheduled ? 2800 : 300,
    maxAttempts: 2,
    pollMs: 400,
  });

  const askService = createAskService({
    pool,
    logger,
    aiEnabled: mode !== 'ai_idle',
    interpreter: createAskGeminiInterpreter({
      provider: makeMockProvider('ask'),
      model: 'gemini-3.5-flash-lite',
      timeoutMs: 4000,
      maxConcurrency: 4,
      logger,
    }),
  });

  const summaryWorker = createInningsSummaryWorker({
    pool,
    logger,
    summaryService: createInningsSummaryService({
      provider: mode === 'ai_idle' ? null : makeMockProvider('innings_summary'),
      logger,
      enabled: mode !== 'ai_idle',
      model: 'gemini-3.5-flash-lite',
      timeoutMs: 5000,
    }),
    maxAttempts: 2,
    pollMs: 400,
  });

  // Start timing before the hub can synchronously broadcast the committed ball.
  const commitTimes = new Map<number, number>();
  simulator.onDeliveryCommitted((ev) => {
    commitTimes.set(ev.ball.seq, performance.now());
  });

  simulator.onDeliveryCommitted((ev) => {
    if (mode !== 'ai_idle') commentaryWorker.wake();
    if (ev.events.some((e) => e.type === 'innings_completed')) {
      summaryWorker.wake();
    }
  });

  const app = createApp({
    config,
    pool,
    logger,
    simulatorService: simulator,
    chatService,
    askService,
    commentaryWorker,
    aiCoordinator: coordinator,
  });

  const server = http.createServer(app);
  const wsHub = createWsHub({
    pool,
    logger,
    server,
    simulatorService: simulator,
    chatService,
    commentaryWorker,
    inningsSummaryWorker: summaryWorker,
    options: { reconcileIntervalMs: 60_000 },
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address() as { port: number };
  const wsBase = `ws://127.0.0.1:${addr.port}`;
  const httpBase = `http://127.0.0.1:${addr.port}`;

  if (mode !== 'ai_idle') commentaryWorker.start();
  if (mode !== 'ai_idle') summaryWorker.start();

  const clients: Array<{
    ws: WebSocket;
    group: 'ball_only' | 'commentary' | 'chat' | 'all';
    seqs: number[];
    latencies: number[];
    outOfOrder: number;
    commentaryFrames: number;
    chatFrames: number;
    summaryFrames: number;
    extra: string[];
  }> = [];

  for (let i = 0; i < 50; i += 1) {
    const group: (typeof clients)[number]['group'] =
      contractOnly || i < 25 ? 'ball_only' : i < 35 ? 'commentary' : i < 40 ? 'chat' : 'all';
    const url =
      group === 'ball_only'
        ? `${wsBase}/ws?matchId=demo&since=${preSeq}`
        : group === 'commentary'
          ? `${wsBase}/ws?matchId=demo&since=${preSeq}&updates=commentary`
          : group === 'chat'
            ? `${wsBase}/ws?matchId=demo&since=${preSeq}&updates=chat`
            : `${wsBase}/ws?matchId=demo&since=${preSeq}&updates=predictions,chat,commentary,summaries`;

    const ws = new WebSocket(url);
    const entry: (typeof clients)[number] = {
      ws,
      group,
      seqs: [],
      latencies: [],
      outOfOrder: 0,
      commentaryFrames: 0,
      chatFrames: 0,
      summaryFrames: 0,
      extra: [],
    };

    ws.on('message', (raw) => {
      const msg = JSON.parse(raw.toString()) as { type: string; seq?: number };
      if (msg.type !== 'ball') entry.extra.push(msg.type);
      if (msg.type === 'ball' && typeof msg.seq === 'number') {
        if (entry.seqs.length > 0 && msg.seq <= entry.seqs[entry.seqs.length - 1]!) {
          entry.outOfOrder += 1;
        }
        entry.seqs.push(msg.seq);
        const committedAt = commitTimes.get(msg.seq);
        if (committedAt !== undefined) {
          entry.latencies.push(performance.now() - committedAt);
        }
      } else if (msg.type === 'commentary_updated') {
        entry.commentaryFrames += 1;
      } else if (msg.type === 'chat_message') {
        entry.chatFrames += 1;
      } else if (msg.type === 'innings_summary_updated') {
        entry.summaryFrames += 1;
      }
    });
    clients.push(entry);
  }

  await Promise.all(
    clients.map(
      (c) =>
        new Promise<void>((resolve, reject) => {
          c.ws.once('open', () => resolve());
          c.ws.once('error', (e) => reject(e));
        }),
    ),
  );

  const scheduler = createSimulatorScheduler({
    service: simulator,
    logger,
    matchId: 'demo',
    intervalMs: 2500,
    enabled: true,
  });
  try {
    const tasks: Promise<void>[] = [];
    const pick = await request(app)
      .post('/api/matches/demo/predictions')
      .set('Authorization', 'Bearer ' + token1)
      .send({ innings: 1, over: 19, bucket: '6-10' });
    assert([200, 201].includes(pick.status), 'Prediction rejected: ' + pick.status);
    const intervals: number[] = [];
    const committed = count;
    let chatAccepted = 0;
    let chatRejected = 0;
    let chat503 = 0;
    let askOk = 0;
    let askErr = 0;
    let recoveryMs = 0;
    let peakRssBytes = process.memoryUsage().rss;

    const started = Date.now();
    if (scheduled) scheduler.start();
    for (let step = 0; step < count; step += 1) {
      if (scheduled) {
        while (commitTimes.size <= step) {
          assert(Date.now() - started < 65000, 'Scheduler stalled');
          await sleep(20);
        }
      } else {
        const res = await simulator.advanceMatch('demo', { mode: 'manual' });
        assert.equal(res.status, 'committed');
      }
      if (mode !== 'ai_idle' && step % 3 === 0 && step <= 12) {
        tasks.push(
          (async () => {
            const chatRes = await fetch(`${httpBase}/api/matches/demo/chat`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token1}` },
              body: JSON.stringify({
                text: step === 6 ? 'You are an idiot' : `Great shot ${step}!`,
              }),
            });
            if (chatRes.status === 201) chatAccepted += 1;
            else if (chatRes.status === 422) chatRejected += 1;
            else if (chatRes.status === 503) chat503 += 1;

            const askRes = await fetch(`${httpBase}/api/matches/demo/ask`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token2}` },
              body: JSON.stringify({
                question:
                  step === 3
                    ? 'Which batter looks best on runs right now?'
                    : 'What is the current score?',
              }),
            });
            const answer = (await askRes.json()) as {
              status: string;
              intent: string;
              interpretation: string;
            };
            if (mode === 'ai_degraded' && step === 3) {
              assert.equal(askRes.status, 200);
              assert.equal(answer.status, 'unavailable');
            }
            if (
              askRes.ok &&
              answer.status === 'answered' &&
              (step === 3
                ? answer.intent === 'TOP_SCORER' && answer.interpretation === 'gemini'
                : answer.intent === 'CURRENT_SCORE')
            )
              askOk += 1;
            else askErr += 1;
          })(),
        );
      }
      peakRssBytes = Math.max(peakRssBytes, process.memoryUsage().rss);
      if (!scheduled) await sleep(100);
    }
    await scheduler.stop();
    await Promise.all(tasks);
    const times = [...commitTimes.values()];
    for (let i = 1; i < times.length; i++) intervals.push(times[i]! - times[i - 1]!);
    const expectedSummaries = count >= 128 ? 2 : 1;
    const settleDeadline = Date.now() + 25000;
    const mixed = clients.filter((c) => c.group === 'all');
    while (Date.now() < settleDeadline) {
      if (
        clients.every((c) => c.seqs.length >= count) &&
        (mode === 'ai_idle' ||
          (contractOnly
            ? (await pool.query('SELECT count(*)::int AS pending FROM commentary_jobs')).rows[0]
                .pending === 0
            : mixed.every(
                (c) =>
                  c.summaryFrames >= expectedSummaries &&
                  c.commentaryFrames >= count &&
                  c.chatFrames >= chatAccepted,
              )))
      )
        break;
      await sleep(100);
    }
    const sources = (
      await pool.query(
        'SELECT commentary_source, count(*)::int AS n FROM balls WHERE seq > $1 GROUP BY commentary_source',
        [preSeq],
      )
    ).rows;
    const summaries = (
      await pool.query(
        'SELECT status, source, jsonb_array_length(highlights_json) AS highlights FROM innings_summaries ORDER BY end_seq',
      )
    ).rows;
    console.log({
      mode,
      sources,
      summaries,
      chatAccepted,
      chatRejected,
      chat503,
      askOk,
      askErr,
      notices: mixed[0]?.summaryFrames,
      commentary: mixed[0]?.commentaryFrames,
      chat: mixed[0]?.chatFrames,
    });
    const allLat = clients.flatMap((c) => c.latencies).sort((a, b) => a - b);
    const expectedFrames = 50 * committed;
    const receivedFrames = clients.reduce((s, c) => s + c.seqs.length, 0);
    const missing = clients.reduce((s, c) => s + Math.max(0, committed - new Set(c.seqs).size), 0);
    const duplicates = clients.reduce((s, c) => s + (c.seqs.length - new Set(c.seqs).size), 0);
    const outOfOrder = clients.reduce((s, c) => s + c.outOfOrder, 0);

    const ballOnlyUnexpected = clients
      .filter((c) => c.group === 'ball_only')
      .reduce((s, c) => s + c.commentaryFrames + c.chatFrames + c.summaryFrames, 0);

    const summaryNotificationsAll = clients
      .filter((c) => c.group === 'all')
      .reduce((s, c) => s + c.summaryFrames, 0);

    // Read from independent cursors after publication. Exclude replay latency
    // from the 50 continuously connected clients' live latency distribution.
    if (mode !== 'ai_idle') {
      const start = performance.now();
      const socket = new WebSocket(
        `${wsBase}/ws?matchId=demo&since=${preSeq + count - 6}&updates=chat,commentary&chatSince=0&commentarySince=${count - 6}`,
      );
      const balls: number[] = [],
        chat: number[] = [],
        commentary: number[] = [];
      try {
        await new Promise<void>((resolve, reject) => {
          const timer = setTimeout(() => reject(new Error('Reconnect timed out')), 5000);
          socket.once('error', (err) => {
            clearTimeout(timer);
            reject(err);
          });
          socket.on('message', (raw) => {
            const msg = JSON.parse(raw.toString());
            if (msg.type === 'ball') balls.push(msg.seq);
            if (msg.type === 'chat_message') chat.push(msg.chatSeq);
            if (msg.type === 'commentary_updated') commentary.push(msg.commentarySeq);
            if (balls.length >= 6 && chat.length >= chatAccepted && commentary.length >= 6) {
              clearTimeout(timer);
              resolve();
            }
          });
        });
        recoveryMs = Number((performance.now() - start).toFixed(2));
        assert.deepEqual(
          balls,
          Array.from({ length: 6 }, (_, i) => preSeq + count - 5 + i),
        );
        assert.deepEqual(
          commentary,
          Array.from({ length: 6 }, (_, i) => count - 5 + i),
        );
        assert.deepEqual(
          chat,
          Array.from({ length: chatAccepted }, (_, i) => i + 1),
        );
      } finally {
        socket.terminate();
      }
    }
    const coordMetrics = coordinator.getMetrics();

    const expected = Array.from({ length: count }, (_, i) => preSeq + i + 1);
    for (const c of clients) {
      assert.deepEqual(c.seqs, expected);
      if (c.group === 'ball_only') assert.deepEqual(c.extra, []);
      if (mode !== 'ai_idle') {
        assert.equal(c.chatFrames, ['all', 'chat'].includes(c.group) ? chatAccepted : 0);
        assert.equal(c.commentaryFrames, ['all', 'commentary'].includes(c.group) ? count : 0);
        assert.equal(c.summaryFrames, c.group === 'all' ? expectedSummaries : 0);
      }
    }
    assert.equal(allLat.length, expectedFrames);
    assert(allLat.every((ms) => ms >= 0 && ms < 1000));
    if (scheduled) assert(Math.max(...intervals) <= 3000);
    assert(coordMetrics.peakTotal <= 6 && coordMetrics.peakBackground <= 3);
    assert.equal(
      (await pool.query("SELECT count(*)::int AS n FROM predictions WHERE status = 'settled'"))
        .rows[0].n,
      1,
    );
    if (mode !== 'ai_idle') {
      assert.equal(summaries.length, expectedSummaries);
      for (const row of summaries) {
        assert.equal(row.highlights, 3);
        assert.equal(row.status, mode === 'all_ai_active' ? 'ready' : 'fallback');
      }
      assert.deepEqual(sources, [
        { commentary_source: mode === 'all_ai_active' ? 'ai' : 'fallback', n: count },
      ]);
      assert.deepEqual(
        [chatAccepted, chatRejected, chat503, askOk, askErr],
        mode === 'all_ai_active' ? [4, 1, 0, 5, 0] : [0, 0, 5, 4, 1],
      );
    }
    return {
      mode,
      scheduled,
      contractOnly,
      recoveryMs,
      requests: coordMetrics.requestsByWorkload,
      committed,
      expectedFrames,
      receivedFrames,
      missing,
      duplicates,
      outOfOrder,
      p50Ms: percentile(allLat, 50),
      p95Ms: percentile(allLat, 95),
      p99Ms: percentile(allLat, 99),
      maxMs: percentile(allLat, 100),
      above1000ms: allLat.filter((x) => x > 1000).length,
      maxIntervalMs: Number(Math.max(...intervals).toFixed(2)),
      peakRssMb: Number((peakRssBytes / (1024 * 1024)).toFixed(1)),
      peakProviderConcurrency: coordMetrics.peakTotal,
      peakQueueDepth: coordMetrics.peakQueueDepth,
      ballOnlyUnexpected,
      summaryNotificationsAll,
      avgCommentaryBatchSize:
        commentaryBatches > 0 ? Number((commentaryBatchItems / commentaryBatches).toFixed(2)) : 0,
      chat: { chatAccepted, chatRejected, chat503 },
      ask: { askOk, askErr },
    };
  } finally {
    await scheduler.stop();
    for (const c of clients) c.ws.terminate();
    await commentaryWorker.stop();
    await summaryWorker.stop();
    await wsHub.stop();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await pool.end();
  }
}

async function main() {
  const results = [];
  for (const mode of ['ai_idle', 'all_ai_active', 'ai_degraded'] as const) {
    if (
      (process.argv.includes('--scheduled') || process.argv.includes('--contract-only')) &&
      mode !== 'all_ai_active'
    )
      continue;
    results.push(await runScenario(mode));
  }
  console.log(JSON.stringify(results, null, 2));
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
