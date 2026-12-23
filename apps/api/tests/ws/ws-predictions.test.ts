import http from 'node:http';
import type { AddressInfo } from 'node:net';
import pino from 'pino';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import { createApp } from '../../src/app.js';
import { createPredictionsService } from '../../src/modules/predictions/index.js';
import { createSimulatorService, type SimulatorService } from '../../src/modules/simulator/index.js';
import { createWsHub, type WsHub } from '../../src/modules/ws/index.js';
import { createTestConfig, createTestPool, prepareTestDatabase } from '../helpers.js';

function connectClient(url: string): Promise<{
  ws: WebSocket;
  frames: Array<Record<string, unknown>>;
  waitForCount: (n: number, timeoutMs?: number) => Promise<Array<Record<string, unknown>>>;
}> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url);
    const frames: Array<Record<string, unknown>> = [];
    const waiters: Array<{ n: number; resolve: () => void }> = [];

    ws.on('message', (data) => {
      frames.push(JSON.parse(data.toString('utf8')) as Record<string, unknown>);
      for (let i = waiters.length - 1; i >= 0; i -= 1) {
        if (frames.length >= waiters[i]!.n) {
          waiters.splice(i, 1)[0]!.resolve();
        }
      }
    });

    const handle = {
      ws,
      frames,
      waitForCount: (n: number, timeoutMs = 5_000) => {
        if (frames.length >= n) return Promise.resolve(frames.slice(0, n));
        return new Promise<Array<Record<string, unknown>>>((res, rej) => {
          const w = {
            n,
            resolve: () => {
              clearTimeout(timer);
              res(frames.slice(0, n));
            },
          };
          const timer = setTimeout(() => {
            const idx = waiters.indexOf(w);
            if (idx >= 0) waiters.splice(idx, 1);
            rej(new Error(`Timed out waiting for ${n} frames (got ${frames.length})`));
          }, timeoutMs);
          waiters.push(w);
        });
      },
    };

    ws.once('open', () => resolve(handle));
    ws.once('error', reject);
  });
}

function expectUpgradeStatus(url: string): Promise<number> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url);
    ws.once('unexpected-response', (_req, res) => resolve(res.statusCode ?? 0));
    ws.once('open', () => {
      ws.close();
      reject(new Error('Expected upgrade rejection'));
    });
    ws.once('error', () => {});
  });
}

describe('Realtime WebSocket Prediction Notifications (/ws?updates=predictions)', () => {
  const pool = createTestPool();
  const logger = pino({ level: 'silent' });
  let simulatorService: SimulatorService;
  let server: http.Server;
  let wsHub: WsHub;
  let wsBaseUrl: string;
  let httpBaseUrl: string;
  let sockets: WebSocket[] = [];
  let onReplayBatchSent: (() => Promise<void>) | undefined;

  beforeAll(async () => {
    await prepareTestDatabase(pool);
  });

  beforeEach(async () => {
    await prepareTestDatabase(pool);
    sockets = [];
    onReplayBatchSent = undefined;
    simulatorService = createSimulatorService({
      pool,
      logger,
      defaultSeed: 67,
      intervalMs: 2500,
      recoveryPolicy: 'fail',
    });
    const config = createTestConfig({ simulatorEnabled: false });
    const predictionsService = createPredictionsService(pool);
    const app = createApp({ config, pool, logger, simulatorService, predictionsService });
    server = http.createServer(app);
    wsHub = createWsHub({
      pool, logger, server, simulatorService,
      options: {
        replayBatchSize: 2,
        onReplayBatchSent: async () => onReplayBatchSent?.(),
      },
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    const port = (server.address() as AddressInfo).port;
    wsBaseUrl = `ws://127.0.0.1:${port}/ws`;
    httpBaseUrl = `http://127.0.0.1:${port}`;
  });

  afterEach(async () => {
    for (const s of sockets) {
      if (s.readyState === WebSocket.OPEN || s.readyState === WebSocket.CONNECTING) {
        s.terminate();
      }
    }
    sockets = [];
    await wsHub.stop();
    if (server.listening) {
      await new Promise<void>((r) => server.close(() => r()));
    }
  });

  afterAll(async () => {
    await pool.end();
  });

  it('rejects invalid updates flags, preserves ball-only clients, and delivers ball before predictions_updated', async () => {
    expect(await expectUpgradeStatus(`${wsBaseUrl}?matchId=demo&updates=bad`)).toBe(400);
    expect(
      await expectUpgradeStatus(`${wsBaseUrl}?matchId=demo&updates=predictions&updates=predictions`),
    ).toBe(400);

    const signupRes = await request(httpBaseUrl)
      .post('/api/auth/signup')
      .send({ email: 'wsfan@example.com', password: 'Password123!', name: 'WS Fan' });
    const token = signupRes.body.token as string;

    await request(httpBaseUrl)
      .post('/api/matches/demo/predictions')
      .set('Authorization', `Bearer ${token}`)
      .send({ innings: 1, over: 0, bucket: '6-10' })
      .expect(201);

    const ballOnlyClient = await connectClient(`${wsBaseUrl}?matchId=demo&since=0`);
    const subscribedClient = await connectClient(
      `${wsBaseUrl}?matchId=demo&since=0&updates=predictions`,
    );
    sockets.push(ballOnlyClient.ws, subscribedClient.ws);

    // Check the opening notification before advancing so coalescing cannot hide it.
    await simulatorService.advanceMatch('demo', { mode: 'manual' });
    const opening = await subscribedClient.waitForCount(2);
    expect(opening[0]).toMatchObject({ type: 'ball', seq: 1, isLegal: false, extrasType: 'wide' });
    expect(opening[1]).toMatchObject({
      type: 'predictions_updated',
      asOfSeq: 1,
      reason: 'over_started',
      leaderboardChanged: false,
    });

    // Advance until Over 0 finishes.
    let totalBalls = 1;
    while (totalBalls < 20) {
      totalBalls += 1;
      const step = await simulatorService.advanceMatch('demo', { mode: 'manual' });
      if (step.status === 'committed' && step.events.some((e) => e.type === 'over_completed')) {
        break;
      }
    }

    const ballOnlyFrames = await ballOnlyClient.waitForCount(totalBalls);
    const subFrames = await subscribedClient.waitForCount(totalBalls + 2);

    // Ball-only client receives ONLY ball frames
    expect(ballOnlyFrames.every((f) => f.type === 'ball')).toBe(true);

    // Subscribed client receives the final ball BEFORE its predictions_updated notification
    const lastTwo = subFrames.slice(-2);
    expect(lastTwo[0]?.type).toBe('ball');
    expect(lastTwo[0]?.seq).toBe(totalBalls);
    expect(lastTwo[1]).toMatchObject({
      type: 'predictions_updated',
      matchId: 'demo',
      asOfSeq: totalBalls,
      cycleNumber: 1,
      innings: 1,
      over: 0,
      reason: 'over_completed',
      leaderboardChanged: true,
    });

    // Privacy check: notification never contains private bucket or email
    expect(JSON.stringify(lastTwo[1])).not.toContain('6-10');
    expect(JSON.stringify(lastTwo[1])).not.toContain('wsfan@example.com');

    // REST leaderboard already has updated points when notification arrives
    const lbRes = await request(httpBaseUrl).get('/api/matches/demo/leaderboard');
    expect(lbRes.status).toBe(200);
    expect(lbRes.body.totalParticipants).toBe(1);
    expect(lbRes.body.asOfSeq).toBe(totalBalls);
  });

  it('recovers missed balls and rankings on reconnect and emits nothing on rollback', async () => {
    const signupRes = await request(httpBaseUrl)
      .post('/api/auth/signup')
      .send({ email: 'reconn@example.com', password: 'Password123!', name: 'Reconn Fan' });
    const token = signupRes.body.token as string;

    await request(httpBaseUrl)
      .post('/api/matches/demo/predictions')
      .set('Authorization', `Bearer ${token}`)
      .send({ innings: 1, over: 0, bucket: '0-5' });

    const client = await connectClient(`${wsBaseUrl}?matchId=demo&since=0&updates=predictions`);
    sockets.push(client.ws);

    await simulatorService.advanceMatch('demo', { mode: 'manual' });
    await simulatorService.advanceMatch('demo', { mode: 'manual' });
    await client.waitForCount(3);
    client.ws.close();

    // Complete Over 0 while client is offline, and also verify rollback emits nothing
    let lastSeq = 2;
    for (let i = 0; i < 15; i += 1) {
      const step = await simulatorService.advanceMatch('demo', { mode: 'manual' });
      if (step.status === 'committed') {
        lastSeq = step.latestSeq;
        if (step.events.some((e) => e.type === 'over_completed')) break;
      }
    }

    // Reconnect from seq 2
    const reconnected = await connectClient(
      `${wsBaseUrl}?matchId=demo&since=2&updates=predictions`,
    );
    sockets.push(reconnected.ws);

    const missedCount = lastSeq - 2;
    const frames = await reconnected.waitForCount(missedCount);
    expect(frames.map((f) => f.seq)).toEqual(
      Array.from({ length: missedCount }, (_, idx) => 3 + idx),
    );

    const leaderboard = await request(httpBaseUrl)
      .get('/api/matches/demo/leaderboard')
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    expect(leaderboard.body).toMatchObject({
      asOfSeq: lastSeq, totalParticipants: 1, me: { rank: 1, settledPredictions: 1 },
    });

    // Rolled-back transaction emits zero notifications to connected subscribed client
    const countBeforeRollback = reconnected.frames.length;
    await expect(
      simulatorService.advanceMatch('demo', {
        mode: 'manual',
        beforeCommitHook: () => {
          throw new Error('Forced rollback');
        },
      }),
    ).rejects.toThrow('Forced rollback');
    await new Promise((r) => setTimeout(r, 80));
    expect(reconnected.frames.length).toBe(countBeforeRollback);
  });

  it('coalesces updates committed during replay without losing a leaderboard change', async () => {
    const signup = await request(httpBaseUrl).post('/api/auth/signup')
      .send({ email: 'replay@example.com', password: 'Password123!', name: 'Replay Fan' })
      .expect(201);
    await request(httpBaseUrl).post('/api/matches/demo/predictions')
      .set('Authorization', `Bearer ${signup.body.token}`)
      .send({ innings: 1, over: 0, bucket: '0-5' }).expect(201);

    for (let i = 0; i < 3; i++) await simulatorService.advanceMatch('demo', { mode: 'manual' });
    let resumeReplay!: () => void;
    const release = new Promise<void>((resolve) => { resumeReplay = resolve; });
    onReplayBatchSent = () => release;
    const client = await connectClient(`${wsBaseUrl}?matchId=demo&since=0&updates=predictions`);
    sockets.push(client.ws);

    let nextOverSeq = 0;
    try {
      await client.waitForCount(2);
      for (let i = 0; i < 20; i++) {
        const step = await simulatorService.advanceMatch('demo', { mode: 'manual' });
        if (step.status === 'committed' && step.ball.over === 1) {
          nextOverSeq = step.latestSeq;
          break;
        }
      }
      expect(nextOverSeq).toBeGreaterThan(3);
    } finally {
      resumeReplay();
    }

    const frames = await client.waitForCount(nextOverSeq + 1);
    expect(frames.slice(0, -1).map(f => f.seq)).toEqual(
      Array.from({ length: nextOverSeq }, (_, i) => i + 1),
    );
    expect(frames.at(-1)).toMatchObject({
      type: 'predictions_updated',
      asOfSeq: nextOverSeq,
      reason: 'over_started',
      leaderboardChanged: true,
    });
  });

});
