import assert from 'node:assert/strict';
import { once } from 'node:events';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { monitorEventLoopDelay } from 'node:perf_hooks';
import pino from 'pino';
import { WebSocket } from 'ws';
import { createApp } from '../../src/app.js';
import type { AiTextProvider, StructuredGenerationRequest } from '../../src/modules/ai/ai.types.js';
import { createChatService, type ChatModerator } from '../../src/modules/chat/index.js';
import {
  createCommentaryService,
  createCommentaryWorker,
} from '../../src/modules/commentary/index.js';
import { createLeaderboardService } from '../../src/modules/leaderboard/index.js';
import { createPredictionsService } from '../../src/modules/predictions/index.js';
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
    await new Promise((resolve) => setTimeout(resolve, 15));
  }
}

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

interface WsClientRecord {
  ws: WebSocket;
  subPred: boolean;
  subChat: boolean;
  subComm: boolean;
  balls: number[];
  chats: number[];
  comms: number[];
  preds: number[];
  dupesBall: number;
  dupesChat: number;
  dupesComm: number;
  oooBall: number;
  oooChat: number;
  oooComm: number;
  unexpectedPred: number;
  unexpectedChat: number;
  unexpectedComm: number;
}

async function openClient(
  url: string,
  subPred: boolean,
  subChat: boolean,
  subComm: boolean,
  ballCommitTs: Map<number, number>,
  chatCommitTs: Map<number, number>,
  commCommitTs: Map<number, number>,
  ballLatencies: number[],
  chatLatencies: number[],
  commWsLatencies: number[],
  replayThrough?: { balls: number; chats: number; comms: number },
  prior?: Pick<WsClientRecord, "balls" | "chats" | "comms">,
): Promise<WsClientRecord> {
  const ws = new WebSocket(url, { handshakeTimeout: 5000 });
  const rec: WsClientRecord = {
    ws,
    subPred,
    subChat,
    subComm,
    balls: prior?.balls ?? [],
    chats: prior?.chats ?? [],
    comms: prior?.comms ?? [],
    preds: [],
    dupesBall: 0,
    dupesChat: 0,
    dupesComm: 0,
    oooBall: 0,
    oooChat: 0,
    oooComm: 0,
    unexpectedPred: 0,
    unexpectedChat: 0,
    unexpectedComm: 0,
  };

  ws.on('message', (raw) => {
    const now = performance.now();
    const frame = JSON.parse(raw.toString()) as {
      type: string;
      seq?: number;
      chatSeq?: number;
      commentarySeq?: number;
      ballSeq?: number;
      asOfSeq?: number;
      replay?: boolean;
    };

    if (frame.type === 'ball' && typeof frame.seq === 'number') {
      if (rec.balls.includes(frame.seq)) {
        rec.dupesBall += 1;
      } else {
        const last = rec.balls.at(-1);
        if (last !== undefined && frame.seq <= last) rec.oooBall += 1;
        rec.balls.push(frame.seq);
      }
      const ts = ballCommitTs.get(frame.seq);
      if (frame.seq > (replayThrough?.balls ?? 0) && ts !== undefined) {
        ballLatencies.push(now - ts);
      }
    } else if (frame.type === 'predictions_updated' && typeof frame.asOfSeq === 'number') {
      if (!rec.subPred) rec.unexpectedPred += 1;
      rec.preds.push(frame.asOfSeq);
    } else if (frame.type === 'chat_message' && typeof frame.chatSeq === 'number') {
      if (!rec.subChat) rec.unexpectedChat += 1;
      if (rec.chats.includes(frame.chatSeq)) {
        rec.dupesChat += 1;
      } else {
        const last = rec.chats.at(-1);
        if (last !== undefined && frame.chatSeq <= last) rec.oooChat += 1;
        rec.chats.push(frame.chatSeq);
      }
      const ts = chatCommitTs.get(frame.chatSeq);
      if (frame.chatSeq > (replayThrough?.chats ?? 0) && !frame.replay && ts !== undefined) {
        chatLatencies.push(now - ts);
      }
    } else if (frame.type === 'commentary_updated' && typeof frame.commentarySeq === 'number') {
      if (!rec.subComm || !frame.ballSeq || !rec.balls.includes(frame.ballSeq)) rec.unexpectedComm += 1;
      if (rec.comms.includes(frame.commentarySeq)) {
        rec.dupesComm += 1;
      } else {
        const last = rec.comms.at(-1);
        if (last !== undefined && frame.commentarySeq <= last) rec.oooComm += 1;
        rec.comms.push(frame.commentarySeq);
      }
      const ts = commCommitTs.get(frame.commentarySeq);
      if (frame.commentarySeq > (replayThrough?.comms ?? 0) && ts !== undefined) {
        commWsLatencies.push(now - ts);
      }
    }
  });

  await once(ws, 'open');
  return rec;
}

async function main() {
  getLocalTestDatabaseUrl();
  const pool = createTestPool();
  const logger = pino({ level: 'silent' });
  const loopMonitor = monitorEventLoopDelay({ resolution: 20 });
  loopMonitor.enable();

  await prepareTestDatabase(pool);

  let providerRequests = 0;
  let totalItemsRequested = 0;
  const providerGenLatencies: number[] = [];

  const commentaryProvider: AiTextProvider = {
    name: 'gemini',
    async generateStructuredJson(req: StructuredGenerationRequest) {
      const start = performance.now();
      providerRequests += 1;
      const parsed = JSON.parse(req.userText) as { deliveries: unknown[] };
      totalItemsRequested += parsed.deliveries.length;
      // Exercise the worker with overlapping calls and out-of-order completions.
      const delay = process.argv.includes('--slow') ? (providerRequests === 1 ? 7000 : 3000) : 150;
      await new Promise((r) => setTimeout(r, delay));
      const durationMs = performance.now() - start;
      providerGenLatencies.push(durationMs);
      return {
        ok: true,
        rawJsonText: JSON.stringify({ items: makeAiLines(req.userText) }),
        durationMs: Math.round(durationMs),
      };
    },
  };

  const deterministicModerator: ChatModerator = {
    async moderate() {
      return { status: 'allowed' };
    },
  };

  const simulatorService = createSimulatorService({
    pool,
    logger,
    defaultSeed: 20261221,
    intervalMs: 2500,
    recoveryPolicy: 'fail',
    commentaryEnabled: true,
  });

  const simulatorScheduler = createSimulatorScheduler({
    service: simulatorService,
    logger,
    matchId: 'demo',
    intervalMs: 2500,
    enabled: true,
  });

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
    pollMs: 2000,
  });

  const chatService = createChatService({
    pool,
    logger,
    moderator: deterministicModerator,
  });
  const predictionsService = createPredictionsService(pool);
  const leaderboardService = createLeaderboardService(pool);

  const app = createApp({
    config: createTestConfig({ aiCommentaryEnabled: true }),
    pool,
    logger,
    simulatorService,
    simulatorScheduler,
    predictionsService,
    leaderboardService,
    chatService,
    commentaryWorker,
  });

  const server = http.createServer(app);
  const wsHub = createWsHub({
    pool,
    logger,
    server,
    simulatorService,
    chatService,
    commentaryWorker,
    options: { reconcileIntervalMs: 5000 },
  });

  const ballCommitTs = new Map<number, number>();
  const chatCommitTs = new Map<number, number>();
  const commCommitTs = new Map<number, number>();
  const deliveryToCommLatencies: number[] = [];
  const ballLatencies: number[] = [];
  const chatLatencies: number[] = [];
  const commWsLatencies: number[] = [];
  const committedBallSeqs: number[] = [];
  const committedChatSeqs: number[] = [];
  const committedCommSeqs: number[] = [];

  simulatorService.onDeliveryCommitted((event) => {
    ballCommitTs.set(event.ball.seq, performance.now());
    committedBallSeqs.push(event.ball.seq);
    commentaryWorker.wake();
  });

  chatService.onMessageCommitted((event) => {
    chatCommitTs.set(event.message.chatSeq, performance.now());
    committedChatSeqs.push(event.message.chatSeq);
  });

  commentaryWorker.onCommentaryUpdated((event) => {
    const now = performance.now();
    commCommitTs.set(event.commentarySeq, now);
    committedCommSeqs.push(event.commentarySeq);
    const ballTs = ballCommitTs.get(event.ballSeq);
    if (ballTs !== undefined) {
      deliveryToCommLatencies.push(now - ballTs);
    }
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as AddressInfo).port;
  const baseHttp = `http://127.0.0.1:${port}`;
  const baseWs = `ws://127.0.0.1:${port}/ws`;

  let peakRssBytes = process.memoryUsage().rss;
  const sampler = setInterval(() => { peakRssBytes = Math.max(peakRssBytes, process.memoryUsage().rss); }, 100);
  let unexpectedHttpErrors = 0;
  let unexpectedSocketClosures = 0;

  try {
    // Sign up 2 fan accounts for chat & predictions.
    const signup = async (email: string, name: string) => {
      const res = await fetch(`${baseHttp}/api/auth/signup`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password: 'Password123!', name }),
      });
      assert.equal(res.status, 201);
      return (await res.json()) as { token: string };
    };
    const fan1 = await signup('load51b_1@example.com', 'Load Fan 1');
    const fan2 = await signup('load51b_2@example.com', 'Load Fan 2');

    // Open 50 mixed WebSocket clients:
    // 10 ball-only, 5 ball+pred, 5 ball+chat, 10 ball+comm, 20 ball+pred+chat+comm
    const clients: WsClientRecord[] = [];
    const specs: Array<[boolean, boolean, boolean, number]> = [
      [false, false, false, 10],
      [true, false, false, 5],
      [false, true, false, 5],
      [false, false, true, 10],
      [true, true, true, 20],
    ];

    for (const [subPred, subChat, subComm, count] of specs) {
      const updates: string[] = [];
      if (subPred) updates.push('predictions');
      if (subChat) updates.push('chat');
      if (subComm) updates.push('commentary');
      const query = updates.length > 0 ? `&updates=${updates.join(',')}` : '';
      for (let i = 0; i < count; i += 1) {
        const c = await openClient(
          `${baseWs}?matchId=demo${query}`,
          subPred,
          subChat,
          subComm,
          ballCommitTs,
          chatCommitTs,
          commCommitTs,
          ballLatencies,
          chatLatencies,
          commWsLatencies,
        );
        c.ws.on('close', () => {
          unexpectedSocketClosures += 1;
        });
        clients.push(c);
      }
    }

    assert.equal(clients.length, 50);
    assert.equal(wsHub.getStats().totalConnections, 50);

    commentaryWorker.start();


    // Lock in the first-over prediction before starting the scheduler.
    const predRes = await fetch(`${baseHttp}/api/matches/demo/predictions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${fan1.token}`,
      },
      body: JSON.stringify({ innings: 1, over: 0, bucket: '6-10' }),
    });
    if (predRes.status !== 201) {
      unexpectedHttpErrors += 1;
      console.error('Prediction HTTP error:', predRes.status, await predRes.text());
    }

    assert.equal(predRes.status, 201);
    simulatorScheduler.start();
    // Run 20 scheduled deliveries (~50s). Mid-run after 8 balls, disconnect 10 commentary subscribers.
    await waitUntil(() => committedBallSeqs.length >= 8, 30_000, '8 balls committed');

    const reconnectGroup = clients.filter((c) => c.subComm && c.subChat).slice(0, 10);
    await waitUntil(() => reconnectGroup.every((c) => c.balls.length === 8), 1000, 'ball 8 received before disconnect');
    assert(reconnectGroup.every((c) => c.comms.length < 8));
    const savedCursors = reconnectGroup.map((c) => ({
      subPred: c.subPred,
      subChat: c.subChat,
      ballCursor: c.balls.at(-1) ?? 0,
      chatCursor: c.chats.at(-1) ?? 0,
      commCursor: c.comms.at(-1) ?? 0,
      ballsBefore: [...c.balls],
      chatsBefore: [...c.chats],
      commsBefore: [...c.comms],
    }));

    for (const c of reconnectGroup) {
      c.ws.removeAllListeners('close');
      c.ws.close();
    }

    // Post 2 chat messages while 10 subscribers are disconnected.
    for (let i = 1; i <= 2; i += 1) {
      const chatRes = await fetch(`${baseHttp}/api/matches/demo/chat`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${i === 1 ? fan1.token : fan2.token}`,
        },
        body: JSON.stringify({ text: `Live cheer number ${i} during match!` }),
      });
      if (chatRes.status !== 201) {
        unexpectedHttpErrors += 1;
        console.error('Chat HTTP error:', chatRes.status, await chatRes.text());
      }
    }

    // Wait for 14 balls committed (Over 2 completes around ball 12 -> settles prediction!).
    await waitUntil(() => committedBallSeqs.length >= 14, 25_000, '14 balls committed');

    // Reconnect the 10 commentary subscribers with saved cursors and measure catch-up!
    const catchupStart = performance.now();
    const recoveryTarget = { balls: committedBallSeqs.length, chats: committedChatSeqs.length, comms: committedCommSeqs.length };
    const reconnected: WsClientRecord[] = [];
    for (const saved of savedCursors) {
      const updates = ['commentary'];
      if (saved.subPred) updates.push('predictions');
      if (saved.subChat) updates.push('chat');
      const chatPart = saved.subChat ? `&chatSince=${saved.chatCursor}` : '';
      const c = await openClient(
        `${baseWs}?matchId=demo&since=${saved.ballCursor}&updates=${updates.join(',')}${chatPart}&commentarySince=${saved.commCursor}`,
        saved.subPred,
        saved.subChat,
        true,
        ballCommitTs,
        chatCommitTs,
        commCommitTs,
        ballLatencies,
        chatLatencies,
        commWsLatencies,
        recoveryTarget,
        { balls: saved.ballsBefore, chats: saved.chatsBefore, comms: saved.commsBefore },
      );
      c.ws.on('close', () => { unexpectedSocketClosures += 1; });
      reconnected.push(c);
    }

    await waitUntil(() => reconnected.every((c) =>
      c.balls.length >= recoveryTarget.balls && c.chats.length >= recoveryTarget.chats &&
      c.comms.length >= recoveryTarget.comms), 5000, 'ordered reconnect');
    const catchupMs = Number((performance.now() - catchupStart).toFixed(2));
    await waitUntil(() => committedBallSeqs.length >= 20, 25_000, '20 balls committed');
    await simulatorScheduler.stop();

    // Wait for all 20 commentary jobs to finish & publish.
    await waitUntil(() => committedCommSeqs.length >= 20, 15_000, '20 commentary publications');
    const active = [...clients.filter((c) => !reconnectGroup.includes(c)), ...reconnected];
    await waitUntil(() => active.every((c) => c.balls.length === 20 &&
      (!c.subComm || c.comms.length === 20)), 5000, 'final fan-out');
    for (const c of active) {
      assert.deepEqual(c.balls, committedBallSeqs);
      assert.deepEqual(c.comms, c.subComm ? committedCommSeqs : []);
      assert.deepEqual(c.chats, c.subChat ? committedChatSeqs : []);
      assert.equal(c.dupesBall + c.dupesChat + c.dupesComm, 0);
      assert.equal(c.unexpectedChat + c.unexpectedComm + c.unexpectedPred, 0);
    }
    assert.equal(active.filter((c) => c.subPred && c.preds.length > 0).length, 25);

    peakRssBytes = Math.max(peakRssBytes, process.memoryUsage().rss);

    const continuousClients = clients.filter((c) => !reconnectGroup.includes(c));
    const totalExpectedBalls = committedBallSeqs.length;
    const totalExpectedChats = committedChatSeqs.length;
    const totalExpectedComms = committedCommSeqs.length;

    let missingBalls = 0;
    let dupeBalls = 0;
    let oooBalls = 0;
    let missingChats = 0;
    let dupeChats = 0;
    let oooChats = 0;
    let missingComms = 0;
    let dupeComms = 0;
    let oooComms = 0;
    let unexpectedFrames = 0;

    for (const c of continuousClients) {
      if (c.balls.length !== totalExpectedBalls) missingBalls += totalExpectedBalls - c.balls.length;
      dupeBalls += c.dupesBall;
      oooBalls += c.oooBall;
      unexpectedFrames += c.unexpectedPred + c.unexpectedChat + c.unexpectedComm;

      if (c.subChat) {
        if (c.chats.length !== totalExpectedChats) missingChats += totalExpectedChats - c.chats.length;
        dupeChats += c.dupesChat;
        oooChats += c.oooChat;
      }
      if (c.subComm) {
        if (c.comms.length !== totalExpectedComms) missingComms += totalExpectedComms - c.comms.length;
        dupeComms += c.dupesComm;
        oooComms += c.oooComm;
      }
    }

    // Verify reconnected clients also recovered all 20 balls and all 20 commentary publications.
    let reconnectMissingBalls = 0;
    let reconnectMissingComms = 0;
    for (const rc of reconnected) {
      for (const seq of committedBallSeqs) {
        if (!rc.balls.includes(seq)) reconnectMissingBalls += 1;
      }
      for (const cseq of committedCommSeqs) {
        if (!rc.comms.includes(cseq)) reconnectMissingComms += 1;
      }
    }

    const lbRes = await fetch(`${baseHttp}/api/matches/demo/leaderboard`);
    assert.equal(lbRes.status, 200);
    const lbJson = (await lbRes.json()) as {
      entries?: Array<{ totalPoints: number }>;
      leaderboard?: Array<{ totalPoints: number }>;
      rankings?: Array<{ totalPoints: number }>;
    };
    const workerStatus = await commentaryWorker.getStatus('demo');

    assert.equal(lbJson.leaderboard?.length, 1);
    assert.equal(workerStatus.completedAiCount, 20);
    assert.equal(workerStatus.pendingJobs, 0);
    assert.equal(missingChats + dupeChats + oooChats, 0);
    const ballStats = summarizeLatencies(ballLatencies);
    const chatStats = summarizeLatencies(chatLatencies);
    const genStats = summarizeLatencies(providerGenLatencies);
    const delivToCommStats = summarizeLatencies(deliveryToCommLatencies);
    const commWsStats = summarizeLatencies(commWsLatencies);

    assert.equal(ballStats.samples, 50 * totalExpectedBalls -
      savedCursors.reduce((n, c) => n + recoveryTarget.balls - c.ballCursor, 0));
    const report = {
      verifiedFrames: {
        balls: active.reduce((n,c) => n+c.balls.length,0),
        chats: active.reduce((n,c) => n+c.chats.length,0),
        commentary: active.reduce((n,c) => n+c.comms.length,0),
      },
      clients: { total: 50, continuous: continuousClients.length, reconnected: reconnected.length },
      ballStream: {
        expectedPerClient: totalExpectedBalls,
        missing: missingBalls,
        duplicates: dupeBalls,
        outOfOrder: oooBalls,
        latencyMs: ballStats,
      },
      chatStream: {
        expectedPerSubscriber: totalExpectedChats,
        missing: missingChats,
        duplicates: dupeChats,
        outOfOrder: oooChats,
        latencyMs: chatStats,
      },
      commentaryStream: {
        eligibleDeliveries: totalExpectedBalls,
        completedAiCount: workerStatus.completedAiCount,
        terminalFallbackCount: workerStatus.terminalFallbackCount,
        pendingJobs: workerStatus.pendingJobs,
        providerRequests,
        avgBatchSize: Number((totalItemsRequested / Math.max(1, providerRequests)).toFixed(2)),
        expectedPerSubscriber: totalExpectedComms,
        missing: missingComms,
        duplicates: dupeComms,
        outOfOrder: oooComms,
        generationLatencyMs: genStats,
        deliveryToPublicationMs: delivToCommStats,
        wsDeliveryLatencyMs: commWsStats,
      },
      reconnect: {
        reconnectedClients: reconnected.length,
        missingBalls: reconnectMissingBalls,
        missingComms: reconnectMissingComms,
        catchupWindowMs: catchupMs,
        recoveredPerClient: {
          balls: recoveryTarget.balls - savedCursors[0]!.ballCursor,
          commentary: recoveryTarget.comms - savedCursors[0]!.commCursor,
          chat: recoveryTarget.chats - savedCursors[0]!.chatCursor,
        },
      },
      system: {
        unexpectedFrames,
        unexpectedHttpErrors,
        unexpectedSocketClosures,
        eventLoopDelayP99Ms: Number((loopMonitor.percentile(99) / 1e6).toFixed(2)),
        peakRssMb: Number((peakRssBytes / (1024 * 1024)).toFixed(1)),
        leaderboardEntries: (lbJson.entries ?? lbJson.leaderboard ?? lbJson.rankings ?? []).length,
      },
    };

    console.log(JSON.stringify(report, null, 2));

    assert.equal(missingBalls, 0);
    assert.equal(dupeBalls, 0);
    assert.equal(oooBalls, 0);
    assert.equal(ballStats.over1000ms, 0);
    assert.equal(missingComms, 0);
    assert.equal(dupeComms, 0);
    assert.equal(oooComms, 0);
    assert.equal(reconnectMissingBalls, 0);
    assert.equal(reconnectMissingComms, 0);
    assert.equal(unexpectedFrames, 0);
    assert.equal(unexpectedHttpErrors, 0);
    assert.equal(unexpectedSocketClosures, 0);

    for (const c of [...continuousClients, ...reconnected]) {
      c.ws.close();
    }
  } finally {
    clearInterval(sampler);
    loopMonitor.disable();
    await simulatorScheduler.stop();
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
