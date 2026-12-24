import { once } from 'node:events';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import pino from 'pino';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import { createApp } from '../../src/app.js';
import type { AiTextProvider, StructuredGenerationRequest } from '../../src/modules/ai/ai.types.js';
import {
  claimDueCommentaryJobs,
  createCommentaryService,
  createCommentaryWorker,
  persistCommentaryPublication,
} from '../../src/modules/commentary/index.js';
import { createSimulatorService } from '../../src/modules/simulator/index.js';
import { createWsHub, parseWsUpgradeRequest, type WsHub } from '../../src/modules/ws/index.js';
import { createTestConfig, createTestPool, prepareTestDatabase } from '../helpers.js';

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

async function waitUntil(cond: () => boolean, timeoutMs = 4000): Promise<void> {
  const end = Date.now() + timeoutMs;
  while (!cond()) {
    if (Date.now() >= end) {
      throw new Error('Timed out waiting for condition');
    }
    await new Promise((r) => setTimeout(r, 15));
  }
}

describe('WebSocket Commentary Integration & Reconnect Recovery', () => {
  const pool = createTestPool();
  const logger = pino({ level: 'silent' });

  beforeAll(async () => {
    await prepareTestDatabase(pool);
  });

  beforeEach(async () => {
    await prepareTestDatabase(pool);
  });

  afterAll(async () => {
    await pool.end();
  });

  it('validates commentary subscription queries and commentarySince parameters strictly', () => {
    const ok1 = parseWsUpgradeRequest({ url: '/ws?matchId=demo&updates=commentary' } as http.IncomingMessage);
    expect(ok1.subscribeCommentary).toBe(true);
    expect(ok1.commentarySince).toBeNull();

    const ok2 = parseWsUpgradeRequest({
      url: '/ws?matchId=demo&since=10&updates=predictions%2Cchat%2Ccommentary&chatSince=5&commentarySince=3',
    } as http.IncomingMessage);
    expect(ok2.subscribePredictions).toBe(true);
    expect(ok2.subscribeChat).toBe(true);
    expect(ok2.subscribeCommentary).toBe(true);
    expect(ok2.commentarySince).toBe(3);

    expect(() =>
      parseWsUpgradeRequest({ url: '/ws?matchId=demo&updates=commentary,commentary' } as http.IncomingMessage),
    ).toThrow(/Duplicate subscription/);

    expect(() =>
      parseWsUpgradeRequest({ url: '/ws?matchId=demo&updates=unknown' } as http.IncomingMessage),
    ).toThrow(/must contain only/);

    expect(() =>
      parseWsUpgradeRequest({ url: '/ws?matchId=demo&commentarySince=1' } as http.IncomingMessage),
    ).toThrow(/requires "updates=commentary"/);

    expect(() =>
      parseWsUpgradeRequest({ url: '/ws?matchId=demo&updates=commentary&commentarySince=-1' } as http.IncomingMessage),
    ).toThrow();

    expect(() =>
      parseWsUpgradeRequest({ url: '/ws?matchId=demo&updates=commentary&commentarySince=1.5' } as http.IncomingMessage),
    ).toThrow();

    expect(() =>
      parseWsUpgradeRequest({
        url: '/ws?matchId=demo&updates=commentary&commentarySince=1&commentarySince=2',
      } as http.IncomingMessage),
    ).toThrow(/Duplicate query parameter "commentarySince"/);
  });

  it('isolates ball-only clients, recovers missed commentary for pending-before-disconnect balls, and handles future cursors', async () => {
    const provider: AiTextProvider = {
      name: 'gemini',
      async generateStructuredJson(req: StructuredGenerationRequest) {
        return {
          ok: true,
          rawJsonText: JSON.stringify({ items: makeAiLines(req.userText) }),
          durationMs: 10,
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

    const service = createCommentaryService({
      provider,
      logger,
      enabled: true,
      model: 'gemini-3.5-flash-lite',
      timeoutMs: 5000,
      maxConcurrency: 2,
      maxBatchSize: 1,
    });

    const worker = createCommentaryWorker({
      pool,
      logger,
      commentaryService: service,
      enabled: true,
      batchSize: 1,
      maxBatchWaitMs: 0,
      pollMs: 5000,
    });

    const app = createApp({
      config: createTestConfig({ aiCommentaryEnabled: true }),
      pool,
      logger,
      simulatorService: sim,
      commentaryWorker: worker,
    });

    const server = http.createServer(app);
    const wsHub: WsHub = createWsHub({
      pool,
      logger,
      server,
      simulatorService: sim,
      commentaryWorker: worker,
      options: { reconcileIntervalMs: 60_000 },
    });

    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const port = (server.address() as AddressInfo).port;
    const baseWs = `ws://127.0.0.1:${port}/ws`;

    try {
      const ballOnlyFrames: Array<Record<string, unknown>> = [];
      const wsBallOnly = new WebSocket(`${baseWs}?matchId=demo&since=0`);
      wsBallOnly.on('message', (d) => ballOnlyFrames.push(JSON.parse(d.toString())));
      await once(wsBallOnly, 'open');

      const commFrames1: Array<Record<string, unknown>> = [];
      const wsComm = new WebSocket(`${baseWs}?matchId=demo&since=0&updates=commentary&commentarySince=0`);
      wsComm.on('message', (d) => commFrames1.push(JSON.parse(d.toString())));
      await once(wsComm, 'open');

      // 1. Commit ball 1 (pending commentary) and verify both clients receive it.
      await sim.advanceMatch('demo', { mode: 'manual' });
      await waitUntil(() => commFrames1.some((f) => f.type === 'ball' && f.seq === 1));
      await waitUntil(() => ballOnlyFrames.some((f) => f.type === 'ball' && f.seq === 1));

      // 2. Disconnect commentary subscriber BEFORE ball 1 commentary completes.
      wsComm.close();
      await once(wsComm, 'close');

      // 3. Start worker -> ball 1 commentary commits while client is offline!
      worker.start();
      const statusDeadline = Date.now() + 3000;
      while (Date.now() < statusDeadline) {
        const st = await worker.getStatus('demo');
        if (st.latestCommentarySeq >= 1) break;
        await new Promise((r) => setTimeout(r, 20));
      }
      expect((await worker.getStatus('demo')).latestCommentarySeq).toBe(1);

      const snapshot = await request(app).get('/api/matches/demo/scorecard').expect(200);
      expect(snapshot.body.latestCommentarySeq).toBe(1);
      expect(snapshot.body.recentDeliveries[0]).toMatchObject({ seq: 1, commentaryStatus: 'ready' });

      // 4. Commit ball 2 while client is offline (stop worker temporarily so ball 2 stays pending initially).
      await worker.stop();
      await sim.advanceMatch('demo', { mode: 'manual' });

      // 5. Reconnect with since=1 & commentarySince=0 -> recovers ball 2 AND missed commentary for ball 1!
      const commFrames2: Array<Record<string, unknown>> = [];
      const wsReconnect = new WebSocket(`${baseWs}?matchId=demo&since=1&updates=commentary&commentarySince=0`);
      wsReconnect.on('message', (d) => commFrames2.push(JSON.parse(d.toString())));
      await once(wsReconnect, 'open');

      await waitUntil(
        () =>
          commFrames2.some((f) => f.type === 'ball' && f.seq === 2) &&
          commFrames2.some((f) => f.type === 'commentary_updated' && f.ballSeq === 1 && f.commentarySeq === 1),
      );

      // 6. Start worker again -> ball 2 commentary completes and arrives live!
      worker.start();
      await waitUntil(() =>
        commFrames2.some((f) => f.type === 'commentary_updated' && f.ballSeq === 2 && f.commentarySeq === 2),
      );

      // Ball-only client must have received balls 1 & 2, and ZERO commentary frames!
      await waitUntil(() => ballOnlyFrames.filter((f) => f.type === 'ball').length === 2);
      expect(ballOnlyFrames.some((f) => f.type === 'commentary_updated')).toBe(false);

      // 7. Future commentarySince triggers commentary_reset without closing the cricket connection.
      const futureFrames: Array<Record<string, unknown>> = [];
      const wsFuture = new WebSocket(`${baseWs}?matchId=demo&updates=commentary&commentarySince=999`);
      wsFuture.on('message', (d) => futureFrames.push(JSON.parse(d.toString())));
      await once(wsFuture, 'open');
      await waitUntil(() => futureFrames.some((f) => f.type === 'commentary_reset'));
      expect(futureFrames[0]).toMatchObject({
        type: 'commentary_reset',
        matchId: 'demo',
        reason: 'CURSOR_AHEAD',
        latestCommentarySeq: 2,
      });
      expect(wsFuture.readyState).toBe(WebSocket.OPEN);

      await request(app).get('/api/matches/demo/commentary?limit=1e2').expect(400);
      // 8. REST pagination check.
      const page1 = await request(app).get('/api/matches/demo/commentary?since=0&limit=1');
      expect(page1.status).toBe(200);
      expect(page1.body.updates).toHaveLength(1);
      expect(page1.body.pagination).toEqual({ hasMore: true, nextSince: 1 });

      const page2 = await request(app).get('/api/matches/demo/commentary?since=1&limit=1');
      expect(page2.status).toBe(200);
      expect(page2.body.updates).toHaveLength(1);
      expect(page2.body.pagination).toEqual({ hasMore: false, nextSince: 2 });

      wsBallOnly.close();
      wsReconnect.close();
      wsFuture.close();
    } finally {
      await worker.stop();
      await wsHub.stop();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it('handles out-of-order completion and commentary commits occurring mid-replay without gaps or duplicates', async () => {
    const sim = createSimulatorService({
      pool,
      logger,
      defaultSeed: 20261221,
      intervalMs: 2500,
      recoveryPolicy: 'fail',
      commentaryEnabled: true,
    });

    await sim.advanceMatch('demo', { mode: 'manual' });
    await sim.advanceMatch('demo', { mode: 'manual' });
    await sim.advanceMatch('demo', { mode: 'manual' });

    // Claim all 3 and persist ball 2 BEFORE ball 1 (out-of-order completion).
    const claimed = await claimDueCommentaryJobs(pool, { batchSize: 3, leaseMs: 10_000 });
    expect(claimed).toHaveLength(3);

    const p2 = await persistCommentaryPublication(pool, {
      ballId: claimed[1]!.ballId,
      matchId: 'demo',
      cycleId: claimed[1]!.cycleId,
      cycleNumber: claimed[1]!.cycleNumber,
      ballSeq: claimed[1]!.ballSeq,
      leaseToken: claimed[1]!.leaseToken,
      commentary: 'Ball 2 completed first.',
      status: 'ready',
      source: 'ai',
    });
    const p1 = await persistCommentaryPublication(pool, {
      ballId: claimed[0]!.ballId,
      matchId: 'demo',
      cycleId: claimed[0]!.cycleId,
      cycleNumber: claimed[0]!.cycleNumber,
      ballSeq: claimed[0]!.ballSeq,
      leaseToken: claimed[0]!.leaseToken,
      commentary: 'Ball 1 completed second.',
      status: 'ready',
      source: 'ai',
    });
    expect(p2.persisted && p1.persisted).toBe(true);

    let releaseBatch1!: () => void;
    const batch1Paused = new Promise<void>((resolve) => {
      releaseBatch1 = resolve;
    });
    let batch1Reached = false;

    const app = createApp({
      config: createTestConfig({ aiCommentaryEnabled: true }),
      pool,
      logger,
      simulatorService: sim,
    });
    const server = http.createServer(app);
    const wsHub = createWsHub({
      pool,
      logger,
      server,
      simulatorService: sim,
      options: {
        replayBatchSize: 1,
        commentaryReplayBatchSize: 1,
        onReplayBatchSent: async (_, index) => {
          if (index === 1) await new Promise((resolve) => setTimeout(resolve, 80));
        },
        reconcileIntervalMs: 60_000,
        onCommentaryReplayBatchSent: async (_matchId, batchIndex) => {
          if (batchIndex === 1) {
            batch1Reached = true;
            await batch1Paused;
          }
        },
      },
    });

    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const port = (server.address() as AddressInfo).port;

    try {
      const frames: Array<{ type: string; seq?: number; commentarySeq?: number; ballSeq?: number }> = [];
      const ws = new WebSocket(
        `ws://127.0.0.1:${port}/ws?matchId=demo&since=0&updates=commentary&commentarySince=0`,
      );
      ws.on('message', (d) => frames.push(JSON.parse(d.toString())));

      await waitUntil(() => batch1Reached);

      // Commit ball 3 commentary WHILE replay is paused after batch 1!
      const p3 = await persistCommentaryPublication(pool, {
        ballId: claimed[2]!.ballId,
        matchId: 'demo',
        cycleId: claimed[2]!.cycleId,
        cycleNumber: claimed[2]!.cycleNumber,
        ballSeq: claimed[2]!.ballSeq,
        leaseToken: claimed[2]!.leaseToken,
        commentary: 'Ball 3 committed mid-replay.',
        status: 'ready',
        source: 'ai',
      });
      expect(p3.persisted).toBe(true);
      wsHub.notifyCommentaryMatch('demo');

      releaseBatch1();

      await waitUntil(() => frames.filter((f) => f.type === 'commentary_updated').length === 3);
      const commUpdates = frames.filter((f) => f.type === 'commentary_updated');
      expect(commUpdates.map((u) => u.commentarySeq)).toEqual([1, 2, 3]);
      expect(commUpdates.map((u) => u.ballSeq)).toEqual([2, 1, 3]);
      for (const update of commUpdates) {
        const ballIndex = frames.findIndex((f) => f.type === 'ball' && f.seq === update.ballSeq);
        expect(ballIndex).toBeGreaterThanOrEqual(0);
        expect(ballIndex).toBeLessThan(frames.indexOf(update));
      }

      ws.close();
    } finally {
      await wsHub.stop();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});
