import assert from 'node:assert/strict';
import { once } from 'node:events';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { monitorEventLoopDelay } from 'node:perf_hooks';
import pino from 'pino';
import { WebSocket } from 'ws';
import { createApp } from '../../src/app.js';
import { createChatService, type ChatModerator } from '../../src/modules/chat/index.js';
import { createLeaderboardService } from '../../src/modules/leaderboard/index.js';
import { createPredictionsService } from '../../src/modules/predictions/index.js';
import { createSimulatorScheduler, createSimulatorService } from '../../src/modules/simulator/index.js';
import { createWsHub } from '../../src/modules/ws/index.js';
import { createTestConfig, createTestPool, getTestDatabaseUrl, prepareTestDatabase } from '../helpers.js';

function percentile(sorted: readonly number[], q: number): number {
  if (sorted.length === 0) return 0;
  return sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * q))]!;
}

function summarizeLatencies(samples: readonly number[]) {
  const sorted = [...samples].sort((a, b) => a - b);
  return {
    samples: sorted.length,
    p50: Number(percentile(sorted, 0.5).toFixed(2)),
    p95: Number(percentile(sorted, 0.95).toFixed(2)),
    p99: Number(percentile(sorted, 0.99).toFixed(2)),
    max: Number((sorted.at(-1) ?? 0).toFixed(2)),
    over1000ms: sorted.filter((x) => x >= 1000).length,
  };
}

async function waitUntil(ready: () => boolean, timeoutMs: number, label: string): Promise<void> {
  const end = performance.now() + timeoutMs;
  while (!ready()) {
    if (performance.now() >= end) throw new Error(`Timed out waiting for: ${label}`);
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

interface WsClientRecord {
  ws: WebSocket;
  subChat: boolean;
  subPred: boolean;
  balls: number[];
  chats: number[];
  preds: number[];
  dupesBall: number;
  dupesChat: number;
  oooBall: number;
  oooChat: number;
  unexpectedChat: number;
  unexpectedPred: number;
}

async function openWsClient(
  url: string,
  subChat: boolean,
  subPred: boolean,
  ballCommitTs: Map<number, number>,
  chatCommitTs: Map<number, number>,
  ballLatencies: number[],
  chatLatencies: number[],
  recordLiveLatency = true,
): Promise<WsClientRecord> {
  const ws = new WebSocket(url, { handshakeTimeout: 5000 });
  const rec: WsClientRecord = {
    ws,
    subChat,
    subPred,
    balls: [],
    chats: [],
    preds: [],
    dupesBall: 0,
    dupesChat: 0,
    oooBall: 0,
    oooChat: 0,
    unexpectedChat: 0,
    unexpectedPred: 0,
  };

  ws.on('message', (raw) => {
    const now = performance.now();
    const frame = JSON.parse(raw.toString('utf8')) as Record<string, unknown>;
    if (frame.type === 'ball') {
      const seq = frame.seq as number;
      if (rec.balls.includes(seq)) rec.dupesBall += 1;
      if (rec.balls.length > 0 && seq <= rec.balls[rec.balls.length - 1]!) rec.oooBall += 1;
      rec.balls.push(seq);
      const ts = ballCommitTs.get(seq);
      if (recordLiveLatency && ts !== undefined) ballLatencies.push(now - ts);
    } else if (frame.type === 'chat_message') {
      if (!subChat) rec.unexpectedChat += 1;
      const seq = frame.chatSeq as number;
      if (rec.chats.includes(seq)) rec.dupesChat += 1;
      if (rec.chats.length > 0 && seq <= rec.chats[rec.chats.length - 1]!) rec.oooChat += 1;
      rec.chats.push(seq);
      const ts = chatCommitTs.get(seq);
      if (recordLiveLatency && ts !== undefined) chatLatencies.push(now - ts);
    } else if (frame.type === 'predictions_updated') {
      if (!subPred) rec.unexpectedPred += 1;
      rec.preds.push(frame.asOfSeq as number);
    }
  });

  await once(ws, 'open');
  return rec;
}

async function signupFans(httpBase: string, count: number, prefix: string): Promise<string[]> {
  const tokens: string[] = [];
  for (let i = 0; i < count; i += 1) {
    const res = await fetch(`${httpBase}/api/auth/signup`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        email: `${prefix}-${i}@example.com`,
        password: 'Password123!',
        name: `${prefix} ${i}`,
      }),
    });
    assert.equal(res.status, 201, `Signup failed for ${prefix}-${i}`);
    const body = (await res.json()) as { token: string };
    tokens.push(body.token);
  }
  return tokens;
}

async function main(): Promise<void> {
  const dbUrl = new URL(getTestDatabaseUrl());
  const host = dbUrl.searchParams.get('host') ?? dbUrl.hostname;
  assert(
    ['127.0.0.1', 'localhost', '[::1]'].includes(host) || host.startsWith('/'),
    'Load test requires a local PostgreSQL database',
  );
  assert(dbUrl.pathname.endsWith('_test'), 'Load test requires a *_test database');

  const loopDelay = monitorEventLoopDelay({ resolution: 10 });
  loopDelay.enable();
  const rssBeforeMb = Number((process.memoryUsage().rss / (1024 * 1024)).toFixed(2));
  let rssPeakMb = rssBeforeMb;
  const sampleRss = () => {
    const mb = Number((process.memoryUsage().rss / (1024 * 1024)).toFixed(2));
    if (mb > rssPeakMb) rssPeakMb = mb;
  };

  const pool = createTestPool();
  const logger = pino({ level: 'silent' });
  await prepareTestDatabase(pool);

  let modMode: 'fast' | 'slow' | 'unavailable' = 'fast';
  const moderator: ChatModerator = {
    async moderate(text) {
      if (modMode === 'unavailable') return { status: 'unavailable' };
      if (modMode === 'slow') await new Promise((r) => setTimeout(r, 600));
      if (text.toLowerCase().includes('abusive')) return { status: 'blocked', category: 'harassment' };
      return { status: 'allowed' };
    },
  };

  const simulatorService = createSimulatorService({
    pool,
    logger,
    defaultSeed: 20261221,
    intervalMs: 2500,
    recoveryPolicy: 'fail',
  });
  const predictionsService = createPredictionsService(pool);
  const leaderboardService = createLeaderboardService(pool);
  const chatService = createChatService({ pool, logger, moderator });

  const app = createApp({
    config: createTestConfig({ simulatorEnabled: false }),
    pool,
    logger,
    simulatorService,
    predictionsService,
    leaderboardService,
    chatService,
  });

  const server = http.createServer(app);
  // Hold each reconnect after its first chat batch until concurrent posts commit.
  let pausedReplays = 0;
  let resumeReplay!: () => void;
  const replayGate = new Promise<void>((resolve) => { resumeReplay = resolve; });
  const wsHub = createWsHub({
    pool, logger, server, simulatorService, chatService,
    options: {
      chatReplayBatchSize: 5,
      async onChatReplayBatchSent() {
        if (!resumeRequired) return;
        pausedReplays++;
        await replayGate;
      },
    },
  });
  let resumeRequired = false;
  const sampler = setInterval(sampleRss, 100);
  sampler.unref();
  const sequences = (since: number, end: number) =>
    Array.from({ length: end - since }, (_, index) => since + index + 1);

  const ballCommitTs = new Map<number, number>();
  const chatCommitTs = new Map<number, number>();
  let latestBallSeq = 0;
  let latestChatSeq = 0;

  simulatorService.onDeliveryCommitted((evt) => {
    ballCommitTs.set(evt.ball.seq, performance.now());
    latestBallSeq = evt.ball.seq;
  });
  chatService.onMessageCommitted((evt) => {
    chatCommitTs.set(evt.message.chatSeq, performance.now());
    latestChatSeq = evt.message.chatSeq;
  });

  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const port = (server.address() as AddressInfo).port;
  const httpBase = `http://127.0.0.1:${port}`;
  const wsBase = `ws://127.0.0.1:${port}/ws`;

  const scheduler = createSimulatorScheduler({
    service: simulatorService,
    logger,
    matchId: 'demo',
    intervalMs: 2500,
    enabled: true,
  });

  // ---------------------------------------------------------------------------
  // SCENARIO A: 50-client baseline scoreboard (20 deliveries @ 2.5s)
  // ---------------------------------------------------------------------------
  const baselineClients: WsClientRecord[] = [];
  const baselineBallLat: number[] = [];
  const baselineChatLat: number[] = [];
  for (let i = 0; i < 50; i += 1) {
    baselineClients.push(
      await openWsClient(`${wsBase}?matchId=demo`, false, false, ballCommitTs, chatCommitTs, baselineBallLat, baselineChatLat),
    );
  }
  scheduler.start();
  await waitUntil(() => latestBallSeq >= 20, 60_000, 'Scenario A 20 balls');
  await waitUntil(() => baselineClients.every((c) => c.balls.length >= 20), 5_000, 'Scenario A delivery');
  await scheduler.stop();
  for (const c of baselineClients) assert.deepEqual(c.balls, sequences(0, 20));
  assert.equal(baselineBallLat.length, 1000);
  sampleRss();

  const scenarioABallCheck = {
    clients: baselineClients.length,
    balls: 20,
    missing: baselineClients.reduce((s, c) => s + Math.max(0, 20 - new Set(c.balls).size), 0),
    dupes: baselineClients.reduce((s, c) => s + c.dupesBall, 0),
    ooo: baselineClients.reduce((s, c) => s + c.oooBall, 0),
    latency: summarizeLatencies(baselineBallLat),
  };
  assert.equal(scenarioABallCheck.missing, 0);
  assert.equal(scenarioABallCheck.dupes, 0);
  assert.equal(scenarioABallCheck.ooo, 0);
  assert.equal(scenarioABallCheck.latency.over1000ms, 0);
  for (const c of baselineClients) c.ws.close();

  // ---------------------------------------------------------------------------
  // SCENARIO B: 50-client mixed traffic (10 ball, 10 pred, 15 chat, 15 all)
  // 20 additional balls + 100 accepted chat messages + predictions
  // ---------------------------------------------------------------------------
  const fanTokens = await signupFans(httpBase, 25, 'loadfan');
  const mixedStartBall = latestBallSeq;
  const mixedClients: WsClientRecord[] = [];
  const mixedBallLat: number[] = [];
  const mixedChatLat: number[] = [];

  for (let i = 0; i < 50; i += 1) {
    const subPred = (i >= 10 && i < 20) || i >= 35;
    const subChat = i >= 20;
    const updates = [subPred ? 'predictions' : null, subChat ? 'chat' : null].filter(Boolean);
    const q = updates.length > 0 ? `&updates=${updates.join(',')}` : '';
    mixedClients.push(
      await openWsClient(
        `${wsBase}?matchId=demo&since=${mixedStartBall}${q}`,
        subChat,
        subPred,
        ballCommitTs,
        chatCommitTs,
        mixedBallLat,
        mixedChatLat,
      ),
    );
  }

  const state = await fetch(`${httpBase}/api/matches/demo/predictions`);
  assert.equal(state.status, 200);
  const { window } = await state.json() as { window: { status: string; innings: number; over: number } };
  assert.equal(window.status, 'open');
  // Submit 3 predictions for upcoming over
  for (let i = 0; i < 3; i += 1) {
    const prediction = await fetch(`${httpBase}/api/matches/demo/predictions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${fanTokens[i]}` },
      body: JSON.stringify({ innings: window.innings, over: window.over, bucket: i === 0 ? '0-5' : i === 1 ? '6-10' : '11+' }),
    });
    assert.equal(prediction.status, 201);
  }
  scheduler.start();

  // Send 100 accepted chat messages paced across 25 fans (4 per fan -> within 5/10s limit)
  for (let i = 0; i < 100; i += 1) {
    if (i) await new Promise((resolve) => setTimeout(resolve, 350));
    const tok = fanTokens[i % 25]!;
    const res = await fetch(`${httpBase}/api/matches/demo/chat`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${tok}` },
      body: JSON.stringify({ text: `Mixed load message #${i + 1}`, clientMessageId: crypto.randomUUID() }),
    });
    assert.equal(res.status, 201, `Chat #${i + 1} failed with ${res.status}`);
  }

  const targetMixedBall = mixedStartBall + 20;
  await waitUntil(() => latestBallSeq >= targetMixedBall, 60_000, 'Scenario B 20 balls');
  await waitUntil(
    () =>
      mixedClients.every((c) => c.balls.length >= 20) &&
      mixedClients.filter((c) => c.subChat).every((c) => c.chats.length >= 100),
    5_000,
    'Scenario B fan-out',
  );
  sampleRss();

  const chatSubs = mixedClients.filter((c) => c.subChat);
  const board = await fetch(`${httpBase}/api/matches/demo/leaderboard`);
  assert.equal(board.status, 200);
  const { leaderboard } = await board.json() as { leaderboard: { points: number }[] };
  assert.equal(leaderboard.length, 3);
  assert.equal(leaderboard[0]?.points, 10);
  for (const c of mixedClients) {
    assert.deepEqual(c.balls, sequences(mixedStartBall, targetMixedBall));
    assert.deepEqual(c.chats, c.subChat ? sequences(0, 100) : []);
    assert.equal(c.preds.length > 0, c.subPred);
  }
  assert.equal(mixedBallLat.length, 1000);
  assert.equal(mixedChatLat.length, 3000);
  const scenarioB = {
    settledPoints: leaderboard.map((entry) => entry.points),
    predictionRecipients: mixedClients.filter((c) => c.preds.length).length,
    clients: mixedClients.length,
    balls: 20,
    chatMessages: 100,
    missingBalls: mixedClients.reduce((s, c) => s + Math.max(0, 20 - new Set(c.balls).size), 0),
    missingChat: chatSubs.reduce((s, c) => s + Math.max(0, 100 - new Set(c.chats).size), 0),
    dupes: mixedClients.reduce((s, c) => s + c.dupesBall + c.dupesChat, 0),
    ooo: mixedClients.reduce((s, c) => s + c.oooBall + c.oooChat, 0),
    unexpected: mixedClients.reduce((s, c) => s + c.unexpectedChat + c.unexpectedPred, 0),
    ballLatency: summarizeLatencies(mixedBallLat),
    chatLatency: summarizeLatencies(mixedChatLat),
  };
  assert.equal(scenarioB.missingBalls, 0);
  assert.equal(scenarioB.missingChat, 0);
  assert.equal(scenarioB.dupes, 0);
  assert.equal(scenarioB.ooo, 0);
  assert.equal(scenarioB.unexpected, 0);
  assert.equal(scenarioB.ballLatency.over1000ms, 0);

  // ---------------------------------------------------------------------------
  // SCENARIO C: Reconnect storm (10 clients disconnect, miss 3 balls + 15 chats)
  // ---------------------------------------------------------------------------
  const reconnectSubset = mixedClients.slice(35, 45);
  const savedCursors = reconnectSubset.map((c) => ({
    ballSince: c.balls[c.balls.length - 1]!,
    chatSince: c.chats[c.chats.length - 1]!,
  }));
  for (const c of reconnectSubset) c.ws.close();
  await new Promise((r) => setTimeout(r, 150));

  const preDcBall = latestBallSeq;
  const preDcChat = latestChatSeq;
  for (let i = 0; i < 15; i += 1) {
    const tok = fanTokens[(i + 5) % 25]!;
    const res = await fetch(`${httpBase}/api/matches/demo/chat`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${tok}` },
      body: JSON.stringify({ text: `Missed during DC #${i + 1}`, clientMessageId: crypto.randomUUID() }),
    });
    assert.equal(res.status, 201);
  }
  await waitUntil(() => latestBallSeq >= preDcBall + 3, 12_000, 'Scenario C 3 missed balls');

  const offlineChatEnd = latestChatSeq;
  const offlineBallEnd = latestBallSeq;
  resumeRequired = true;
  const recStart = performance.now();
  const reconnected: WsClientRecord[] = [];
  for (const cur of savedCursors) {
    reconnected.push(
      await openWsClient(
        `${wsBase}?matchId=demo&since=${cur.ballSince}&updates=predictions,chat&chatSince=${cur.chatSince}`,
        true,
        true,
        ballCommitTs,
        chatCommitTs,
        [],
        [],
        false,
      ),
    );
  }
  await waitUntil(() => pausedReplays === reconnected.length, 5000, 'paused replay clients');
  // Commit 5 live messages during replay
  for (let i = 0; i < 5; i += 1) {
    const midReplay = await fetch(`${httpBase}/api/matches/demo/chat`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${fanTokens[i]!}` },
      body: JSON.stringify({ text: `During replay #${i + 1}`, clientMessageId: crypto.randomUUID() }),
    });
    assert.equal(midReplay.status, 201);
  }
  resumeRequired = false;
  resumeReplay();
  const targetRecBall = latestBallSeq;
  const targetRecChat = latestChatSeq;
  await waitUntil(
    () =>
      reconnected.every(
        (c, idx) =>
          (c.balls.at(-1) ?? 0) >= targetRecBall &&
          (c.chats.at(-1) ?? 0) >= targetRecChat &&
          c.balls.length >= targetRecBall - savedCursors[idx]!.ballSince &&
          c.chats.length >= targetRecChat - savedCursors[idx]!.chatSince,
      ),
    5_000,
    'Scenario C catch-up',
  );
  const recCatchupMs = Number((performance.now() - recStart).toFixed(2));
  for (const [i, c] of reconnected.entries()) {
    assert.deepEqual(c.balls, sequences(savedCursors[i]!.ballSince, targetRecBall));
    assert.deepEqual(c.chats, sequences(savedCursors[i]!.chatSince, targetRecChat));
  }
  for (const c of mixedClients.filter((client) => !reconnectSubset.includes(client))) {
    assert.deepEqual(c.balls, sequences(mixedStartBall, targetRecBall));
    assert.deepEqual(c.chats, c.subChat ? sequences(0, targetRecChat) : []);
  }
  assert.equal(summarizeLatencies(mixedBallLat).over1000ms, 0);
  const scenarioC = {
    duringReplay: targetRecChat - offlineChatEnd,
    reconnectedClients: reconnected.length,
    missedBallsEach: offlineBallEnd - preDcBall,
    missedChatsEach: offlineChatEnd - preDcChat,
    dupes: reconnected.reduce((s, c) => s + c.dupesBall + c.dupesChat, 0),
    ooo: reconnected.reduce((s, c) => s + c.oooBall + c.oooChat, 0),
    catchupMs: recCatchupMs,
  };
  assert.equal(scenarioC.dupes, 0);
  assert.equal(scenarioC.ooo, 0);
  for (const c of reconnected) c.ws.close();
  for (const c of mixedClients) {
    if (c.ws.readyState === WebSocket.OPEN) c.ws.close();
  }

  // ---------------------------------------------------------------------------
  // SCENARIO D & E: Slow moderation (600ms) + 503 outage + 429 burst
  // ---------------------------------------------------------------------------
  const slowMonitorClient = await openWsClient(
    `${wsBase}?matchId=demo&updates=chat`,
    true,
    false,
    ballCommitTs,
    chatCommitTs,
    [],
    [],
    false,
  );
  modMode = 'slow';
  const slowStart = performance.now();
  const slowRes = await fetch(`${httpBase}/api/matches/demo/chat`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${fanTokens[10]!}` },
    body: JSON.stringify({ text: 'Slow moderation check', clientMessageId: crypto.randomUUID() }),
  });
  const slowDurationMs = Number((performance.now() - slowStart).toFixed(2));
  assert.equal(slowRes.status, 201);

  modMode = 'unavailable';
  const unavailRes = await fetch(`${httpBase}/api/matches/demo/chat`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${fanTokens[11]!}` },
    body: JSON.stringify({ text: 'Unavailable check', clientMessageId: crypto.randomUUID() }),
  });
  assert.equal(unavailRes.status, 503);

  modMode = 'fast';
  const burstToken = fanTokens[24]!;
  let passed429 = 0;
  let rejected429 = 0;
  let retryAfterHeader = '';
  await Promise.all(Array.from({ length: 8 }, async (_, i) => {
    const r = await fetch(`${httpBase}/api/matches/demo/chat`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${burstToken}` },
      body: JSON.stringify({ text: `Burst #${i}` }),
    });
    if (r.status === 201) passed429 += 1;
    else if (r.status === 429) {
      rejected429 += 1;
      retryAfterHeader = r.headers.get('Retry-After') ?? retryAfterHeader;
    }
  }));
  assert.equal(passed429, 5);
  assert.equal(rejected429, 3);
  await waitUntil(() => slowMonitorClient.chats.length >= 6, 3000, 'accepted messages');
  assert.deepEqual(slowMonitorClient.chats, sequences(targetRecChat, targetRecChat + 6));
  assert.equal(latestChatSeq, targetRecChat + 6);
  assert.notEqual(retryAfterHeader, '');

  slowMonitorClient.ws.close();
  await new Promise((r) => setTimeout(r, 100));
  await scheduler.stop();
  const hubStatsBeforeStop = wsHub.getStats();
  await wsHub.stop();
  const hubStatsAfterStop = wsHub.getStats();
  await new Promise<void>((r) => server.close(() => r()));
  const poolStatsBeforeEnd = {
    total: pool.totalCount,
    idle: pool.idleCount,
    waiting: pool.waitingCount,
  };
  await pool.end();
  clearInterval(sampler);
  assert.equal(hubStatsAfterStop.totalConnections, 0);
  loopDelay.disable();
  sampleRss();
  const rssAfterMb = Number((process.memoryUsage().rss / (1024 * 1024)).toFixed(2));

  console.log(
    JSON.stringify(
      {
        scenarioA: scenarioABallCheck,
        scenarioB,
        scenarioC,
        scenarioDE: {
          slowModerationStatus: slowRes.status,
          slowDurationMs,
          unavailableStatus: unavailRes.status,
          burstAccepted: passed429,
          burstRejected429: rejected429,
          retryAfterHeader,
        },
        processAndDb: {
          rssBeforeMb,
          rssPeakMb,
          rssAfterMb,
          eventLoopP95Ms: Number((loopDelay.percentile(95) / 1e6).toFixed(2)),
          eventLoopMaxMs: Number((loopDelay.max / 1e6).toFixed(2)),
          poolStatsBeforeEnd,
          hubStatsBeforeStop,
          hubStatsAfterStop,
        },
      },
      null,
      2,
    ),
  );
}

setTimeout(() => {
  console.error('Load verification exceeded its three-minute deadline');
  process.exit(1);
}, 180_000).unref();

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
