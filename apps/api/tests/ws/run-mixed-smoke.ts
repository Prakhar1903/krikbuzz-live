import assert from 'node:assert/strict';
import { once } from 'node:events';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import pino from 'pino';
import { WebSocket } from 'ws';
import { createApp } from '../../src/app.js';
import { createChatService } from '../../src/modules/chat/index.js';
import { createLeaderboardService } from '../../src/modules/leaderboard/index.js';
import { createPredictionsService } from '../../src/modules/predictions/index.js';
import { createSimulatorScheduler, createSimulatorService } from '../../src/modules/simulator/index.js';
import { createWsHub } from '../../src/modules/ws/index.js';
import { createTestConfig, createTestPool, getTestDatabaseUrl, prepareTestDatabase } from '../helpers.js';

function percentile(sorted: readonly number[], q: number): number {
  if (sorted.length === 0) return 0;
  return sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * q))]!;
}

async function waitUntil(ready: () => boolean, timeoutMs: number): Promise<void> {
  const end = performance.now() + timeoutMs;
  while (!ready()) {
    if (performance.now() >= end) throw new Error('Timed out waiting for WebSocket progress');
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

async function run(): Promise<void> {
  const db = new URL(getTestDatabaseUrl());
  const host = db.searchParams.get('host') ?? db.hostname;
  assert(['127.0.0.1', 'localhost', '[::1]'].includes(host) || host.startsWith('/'),
    'Mixed smoke requires a local PostgreSQL database');
  const pool = createTestPool();
  const logger = pino({ level: 'silent' });
  await prepareTestDatabase(pool);

  const simulatorService = createSimulatorService({
    pool,
    logger,
    defaultSeed: 20261221,
    intervalMs: 2500,
    recoveryPolicy: 'fail',
  });
  const predictionsService = createPredictionsService(pool);
  const leaderboardService = createLeaderboardService(pool);
  const chatService = createChatService({
    pool,
    logger,
    moderator: {
      async moderate(text) {
        if (text.toLowerCase().includes('abusive')) {
          return { status: 'blocked', category: 'harassment' };
        }
        return { status: 'allowed' };
      },
    },
  });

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
  const wsHub = createWsHub({ pool, logger, server, simulatorService, chatService });

  const ballCommitTs = new Map<number, number>();
  const chatCommitTs = new Map<number, number>();
  let totalBallsCommitted = 0;
  let completedOvers = 0;
  let predictionUpdatesCount = 0;

  simulatorService.onDeliveryCommitted((evt) => {
    ballCommitTs.set(evt.ball.seq, performance.now());
    totalBallsCommitted = evt.ball.seq;
    if (evt.events.some((e) => e.type === 'over_completed')) {
      completedOvers += 1;
    }
    if (evt.predictionUpdate) {
      predictionUpdatesCount += 1;
    }
  });

  chatService.onMessageCommitted((evt) => {
    chatCommitTs.set(evt.message.chatSeq, performance.now());
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  const httpBase = `http://127.0.0.1:${port}`;
  const wsBase = `ws://127.0.0.1:${port}/ws`;

  // Create 8 test fans outside latency measurement window
  const tokens: string[] = [];
  for (let i = 0; i < 8; i += 1) {
    const res = await fetch(`${httpBase}/api/auth/signup`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        name: `Mixed Fan ${i + 1}`,
        email: `mixedfan${i + 1}@example.com`,
        password: 'Password123!',
      }),
    });
    assert.equal(res.status, 201);
    const body = (await res.json()) as { token: string };
    tokens.push(body.token);
  }

  // Submit Over 0 predictions for 3 fans
  const buckets = ['0-5', '6-10', '11+'] as const;
  for (let i = 0; i < 3; i += 1) {
    const res = await fetch(`${httpBase}/api/matches/demo/predictions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${tokens[i]}` },
      body: JSON.stringify({ innings: 1, over: 0, bucket: buckets[i] }),
    });
    assert.equal(res.status, 201);
    await res.arrayBuffer();
  }

  interface ClientTracker {
    readonly idx: number;
    readonly subPred: boolean;
    readonly subChat: boolean;
    readonly ws: WebSocket;
    readonly ballSeqs: number[];
    readonly ballSet: Set<number>;
    ballDupes: number;
    ballOutOfOrder: number;
    lastBall: number;
    readonly chatSeqs: number[];
    readonly chatSet: Set<number>;
    chatDupes: number;
    chatOutOfOrder: number;
    lastChat: number;
    predUpdates: number;
  }

  const ballLatencies: number[] = [];
  const chatLatencies: number[] = [];

  function connectTracker(
    idx: number,
    subPred: boolean,
    subChat: boolean,
    since = 0,
    chatSince?: number,
    isReconnect = false,
  ): Promise<ClientTracker> {
    return new Promise((resolve, reject) => {
      const updates =
        subPred && subChat
          ? '&updates=predictions,chat'
          : subPred
            ? '&updates=predictions'
            : subChat
              ? '&updates=chat'
              : '';
      const chatSinceParam = chatSince !== undefined ? `&chatSince=${chatSince}` : '';
      const ws = new WebSocket(`${wsBase}?matchId=demo&since=${since}${updates}${chatSinceParam}`);
      const t: ClientTracker = {
        idx,
        subPred,
        subChat,
        ws,
        ballSeqs: [],
        ballSet: new Set(),
        ballDupes: 0,
        ballOutOfOrder: 0,
        lastBall: since,
        chatSeqs: [],
        chatSet: new Set(),
        chatDupes: 0,
        chatOutOfOrder: 0,
        lastChat: chatSince ?? 0,
        predUpdates: 0,
      };
      ws.on('message', (raw) => {
        const rx = performance.now();
        const msg = JSON.parse(raw.toString('utf8')) as {
          type: string;
          seq?: number;
          chatSeq?: number;
        };
        if (msg.type === 'ball' && typeof msg.seq === 'number') {
          if (t.ballSet.has(msg.seq)) t.ballDupes += 1;
          if (msg.seq <= t.lastBall) t.ballOutOfOrder += 1;
          t.lastBall = msg.seq;
          t.ballSet.add(msg.seq);
          t.ballSeqs.push(msg.seq);
          if (!isReconnect) {
            const cTs = ballCommitTs.get(msg.seq);
            if (cTs !== undefined) ballLatencies.push(rx - cTs);
          }
        } else if (msg.type === 'chat_message' && typeof msg.chatSeq === 'number') {
          if (t.chatSet.has(msg.chatSeq)) t.chatDupes += 1;
          if (msg.chatSeq <= t.lastChat) t.chatOutOfOrder += 1;
          t.lastChat = msg.chatSeq;
          t.chatSet.add(msg.chatSeq);
          t.chatSeqs.push(msg.chatSeq);
          if (!isReconnect) {
            const cTs = chatCommitTs.get(msg.chatSeq);
            if (cTs !== undefined) chatLatencies.push(rx - cTs);
          }
        } else if (msg.type === 'predictions_updated') {
          t.predUpdates += 1;
        }
      });
      ws.once('open', () => resolve(t));
      ws.once('error', reject);
    });
  }

  // 15 ball-only, 10 pred-only, 10 chat-only, 15 combined
  const clients: ClientTracker[] = [];
  for (let i = 0; i < 50; i += 1) {
    const subPred = (i >= 15 && i < 25) || i >= 35;
    const subChat = i >= 25;
    clients.push(await connectTracker(i, subPred, subChat, 0, subChat ? 0 : undefined, false));
  }

  const scheduler = createSimulatorScheduler({
    service: simulatorService,
    logger,
    matchId: 'demo',
    intervalMs: 2500,
    enabled: true,
  });
  scheduler.start();

  let acceptedChat = 0;
  let blockedChat = 0;
  let rateLimitedChat = 0;

  const postChat = async (tokenIdx: number, text: string) => {
    const res = await fetch(`${httpBase}/api/matches/demo/chat`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${tokens[tokenIdx]}` },
      body: JSON.stringify({ text }),
    });
    if (res.status === 201) acceptedChat += 1;
    else if (res.status === 422) blockedChat += 1;
    else if (res.status === 429) rateLimitedChat += 1;
    else assert.fail('Unexpected chat response: ' + res.status);
    await res.arrayBuffer();
  };

  // Initial simultaneous burst across 8 fans (16 accepted) + 1 blocked + 1 rate-limited
  await Promise.all([
    ...Array.from({ length: 8 }, (_, idx) => postChat(idx, `Live cheer ${idx + 1}!`)),
    ...Array.from({ length: 8 }, (_, idx) => postChat(idx, `Come on India ${idx + 1}!`)),
  ]);
  await postChat(0, 'This is abusive content');
  // Fan 0 sends 4 more rapid messages (2 already sent -> 6th hits 429)
  for (let k = 0; k < 4; k += 1) {
    await postChat(0, `Rapid fan 0 msg ${k}`);
  }

  // Disconnect at a known boundary and measure just the backlog at reconnect.
  const target = clients[49]!;
  await waitUntil(() => target.lastBall >= 4 && target.lastChat === acceptedChat, 20_000);
  const closed = once(target.ws, 'close');
  target.ws.close();
  await closed;
  const lastBallBeforeDc = target.lastBall;
  const lastChatBeforeDc = target.lastChat;
  for (let i = 1; i <= 6; i += 1) {
    await postChat(i, `Mid-disconnect chat ${i}`);
  }
  await waitUntil(() => totalBallsCommitted >= lastBallBeforeDc + 3, 15_000);
  const ballBoundary = totalBallsCommitted;
  const chatBoundary = acceptedChat;
  const recStart = performance.now();
  const reconnected = await connectTracker(49, true, true, lastBallBeforeDc, lastChatBeforeDc, true);
  await waitUntil(() => reconnected.lastBall >= ballBoundary && reconnected.lastChat >= chatBoundary, 5000);
  const recDurationMs = Math.round(performance.now() - recStart);

  await postChat(7, 'After recovery');
  await waitUntil(() => completedOvers >= 2, 40_000);
  await scheduler.stop();
  const steady = clients.slice(0, 49);
  await waitUntil(() => [...steady, reconnected].every(c => c.lastBall === totalBallsCommitted &&
    (!c.subChat || c.lastChat === acceptedChat)), 5000);

  // Verify 49 steady clients
  let missingBalls = 0;
  let dupeBalls = reconnected.ballDupes;
  let oooBalls = reconnected.ballOutOfOrder;
  let missingChat = 0;
  let dupeChat = reconnected.chatDupes;
  let oooChat = reconnected.chatOutOfOrder;
  let unexpectedPreds = 0;
  let unexpectedChat = 0;

  for (let i = 0; i < 49; i += 1) {
    const c = clients[i]!;
    dupeBalls += c.ballDupes;
    oooBalls += c.ballOutOfOrder;
    for (let s = 1; s <= totalBallsCommitted; s += 1) {
      if (!c.ballSet.has(s)) missingBalls += 1;
    }
    if (!c.subPred && c.predUpdates > 0) unexpectedPreds += c.predUpdates;
    if (!c.subChat && c.chatSeqs.length > 0) unexpectedChat += c.chatSeqs.length;
    if (c.subChat) {
      dupeChat += c.chatDupes;
      oooChat += c.chatOutOfOrder;
      for (let cs = 1; cs <= acceptedChat; cs += 1) {
        if (!c.chatSet.has(cs)) missingChat += 1;
      }
    }
  }

  let recMissingBalls = 0;
  for (let s = lastBallBeforeDc + 1; s <= totalBallsCommitted; s += 1) {
    if (!reconnected.ballSet.has(s)) recMissingBalls += 1;
  }
  let recMissingChat = 0;
  for (let cs = lastChatBeforeDc + 1; cs <= acceptedChat; cs += 1) {
    if (!reconnected.chatSet.has(cs)) recMissingChat += 1;
  }

  ballLatencies.sort((a, b) => a - b);
  chatLatencies.sort((a, b) => a - b);

  const lbRes = await fetch(`${httpBase}/api/matches/demo/leaderboard`, {
    headers: { authorization: `Bearer ${tokens[0]}` },
  });
  const lb = (await lbRes.json()) as { totalParticipants: number };

  const missedBalls = ballBoundary - lastBallBeforeDc;
  const missedChat = chatBoundary - lastChatBeforeDc;
  const replayedBalls = reconnected.ballSeqs.filter(seq => seq <= ballBoundary).length;
  const replayedChat = reconnected.chatSeqs.filter(seq => seq <= chatBoundary).length;
  const predictionRecipients = steady.filter(c => c.subPred && c.predUpdates > 0).length;

  console.log(
    JSON.stringify(
      {
        distribution: { ballOnly: 15, predOnly: 10, chatOnly: 10, combined: 15, total: 50 },
        cricket: {
          totalBallsCommitted,
          completedOvers,
          expectedSteadyFrames: 49 * totalBallsCommitted,
          receivedSteadyFrames: clients.slice(0, 49).reduce((a, c) => a + c.ballSeqs.length, 0),
          missingBalls,
          dupeBalls,
          oooBalls,
          latencyMs: {
            samples: ballLatencies.length,
            p50: Number(percentile(ballLatencies, 0.5).toFixed(2)),
            p95: Number(percentile(ballLatencies, 0.95).toFixed(2)),
            p99: Number(percentile(ballLatencies, 0.99).toFixed(2)),
            max: Number((ballLatencies[ballLatencies.length - 1] ?? 0).toFixed(2)),
            over1000ms: ballLatencies.filter((x) => x > 1000).length,
          },
        },
        chat: {
          acceptedChat,
          blockedChat,
          rateLimitedChat,
          expectedSteadyChatFrames: 24 * acceptedChat,
          receivedSteadyChatFrames: clients
            .slice(0, 49)
            .filter((c) => c.subChat)
            .reduce((a, c) => a + c.chatSeqs.length, 0),
          missingChat,
          dupeChat,
          oooChat,
          unexpectedChat,
          latencyMs: {
            samples: chatLatencies.length,
            p50: Number(percentile(chatLatencies, 0.5).toFixed(2)),
            p95: Number(percentile(chatLatencies, 0.95).toFixed(2)),
            max: Number((chatLatencies[chatLatencies.length - 1] ?? 0).toFixed(2)),
          },
        },
        predictions: {
          predictionUpdatesCount,
          predictionRecipients,
          unexpectedPreds,
          leaderboardParticipants: lb.totalParticipants,
        },
        reconnect: {
          lastBallBeforeDc,
          lastChatBeforeDc,
          missedBalls,
          replayedBalls,
          recMissingBalls,
          missedChat,
          replayedChat,
          recMissingChat,
          recDurationMs,
        },
      },
      null,
      2,
    ),
  );

  for (const c of clients) c.ws.close();
  reconnected.ws.close();
  await wsHub.stop();
  await new Promise<void>((r) => server.close(() => r()));
  await pool.end();

  assert.equal(missingBalls + missingChat + recMissingBalls + recMissingChat, 0);
  assert.equal(dupeBalls + dupeChat + oooBalls + oooChat + unexpectedChat + unexpectedPreds, 0);
  assert.deepEqual([...target.ballSeqs, ...reconnected.ballSeqs], [...ballCommitTs.keys()]);
  assert.deepEqual([...target.chatSeqs, ...reconnected.chatSeqs],
    [...chatCommitTs.keys()].sort((a, b) => a - b));
  assert.equal(predictionRecipients, 24);
  assert.equal(lb.totalParticipants, 3);
  assert(acceptedChat >= 20 && blockedChat >= 1 && rateLimitedChat >= 1);
  assert.equal(chatCommitTs.size, acceptedChat);
  assert.equal(ballLatencies.length, 49 * totalBallsCommitted + lastBallBeforeDc);
  assert.equal(chatLatencies.length, 24 * acceptedChat + lastChatBeforeDc);
  assert(ballLatencies.every(ms => ms < 1000), 'Connected ball latency exceeded SLA');
}

void run().catch((err) => {
  console.error(err);
  process.exit(1);
});
