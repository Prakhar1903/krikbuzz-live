import http from 'node:http';
import type { AddressInfo } from 'node:net';
import pino from 'pino';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { WebSocket } from 'ws';
import { createApp } from '../../src/app.js';
import * as matchQueries from '../../src/modules/matches/matches.queries.js';
import { createSimulatorService, type SimulatorService } from '../../src/modules/simulator/index.js';
import { createWsHub, type WsBallFrame, type WsErrorFrame, type WsHub } from '../../src/modules/ws/index.js';
import { createTestConfig, createTestPool, prepareTestDatabase } from '../helpers.js';

interface TestWsClient {
  readonly ws: WebSocket;
  readonly frames: unknown[];
  readonly waitForFrames: <T = WsBallFrame>(count: number, timeoutMs?: number) => Promise<T[]>;
  readonly waitForClose: (timeoutMs?: number) => Promise<{ code: number; reason: string }>;
}

function connectWs(url: string): Promise<TestWsClient> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url);
    const frames: unknown[] = [];
    let closedInfo: { code: number; reason: string } | null = null;
    const frameWaiters: Array<{ count: number; resolve: () => void }> = [];
    const closeWaiters: Array<(info: { code: number; reason: string }) => void> = [];

    ws.on('message', (data) => {
      frames.push(JSON.parse(data.toString('utf8')));
      for (let i = frameWaiters.length - 1; i >= 0; i -= 1) {
        const w = frameWaiters[i]!;
        if (frames.length >= w.count) {
          frameWaiters.splice(i, 1);
          w.resolve();
        }
      }
    });

    ws.once('close', (code, reason) => {
      closedInfo = { code, reason: reason.toString('utf8') };
      while (closeWaiters.length > 0) {
        closeWaiters.shift()!(closedInfo);
      }
    });

    const client: TestWsClient = {
      ws,
      frames,
      waitForFrames: <T = WsBallFrame>(count: number, timeoutMs = 5_000): Promise<T[]> => {
        if (frames.length >= count) {
          return Promise.resolve(frames.slice(0, count) as T[]);
        }
        return new Promise<T[]>((res, rej) => {
          const waiter = {
            count,
            resolve: () => {
              clearTimeout(timer);
              res(frames.slice(0, count) as T[]);
            },
          };
          const timer = setTimeout(() => {
            const idx = frameWaiters.indexOf(waiter);
            if (idx >= 0) frameWaiters.splice(idx, 1);
            rej(new Error(`Timed out waiting for ${count} frames (received ${frames.length})`));
          }, timeoutMs);
          frameWaiters.push(waiter);
        });
      },
      waitForClose: (timeoutMs = 5_000) => {
        if (closedInfo) return Promise.resolve(closedInfo);
        return new Promise((res, rej) => {
          const timer = setTimeout(() => {
            rej(new Error('Timed out waiting for WebSocket close'));
          }, timeoutMs);
          closeWaiters.push((info) => {
            clearTimeout(timer);
            res(info);
          });
        });
      },
    };

    ws.once('open', () => resolve(client));
    ws.once('error', (err) => reject(err));
  });
}

function expectUpgradeRejection(url: string): Promise<{ statusCode: number; body: string }> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url);
    ws.once('unexpected-response', (_req, res) => {
      let body = '';
      res.setEncoding('utf8');
      res.on('data', (chunk) => {
        body += chunk;
      });
      res.on('end', () => {
        resolve({ statusCode: res.statusCode ?? 0, body });
      });
    });
    ws.once('open', () => {
      ws.close();
      reject(new Error('Expected WebSocket upgrade to be rejected'));
    });
    ws.once('error', () => {
      // unexpected-response already handles rejection
    });
  });
}

describe('WebSocket hub (/ws)', () => {
  const pool = createTestPool();
  const logger = pino({ level: 'silent' });
  let simulatorService: SimulatorService;
  let server: http.Server;
  let wsHub: WsHub;
  let wsBaseUrl: string;
  let openSockets: WebSocket[] = [];

  beforeAll(async () => {
    await prepareTestDatabase(pool);
  });

  beforeEach(async () => {
    await prepareTestDatabase(pool);
    openSockets = [];
    simulatorService = createSimulatorService({
      pool,
      logger,
      defaultSeed: 20261221,
      intervalMs: 2500,
      recoveryPolicy: 'fail',
    });
  });

  afterEach(async () => {
    for (const s of openSockets) {
      if (s.readyState === WebSocket.OPEN || s.readyState === WebSocket.CONNECTING) {
        s.terminate();
      }
    }
    openSockets = [];

    if (wsHub) {
      await wsHub.stop();
    }
    if (server && server.listening) {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  afterAll(async () => {
    await pool.end();
  });

  async function startServer(hubOptions?: Parameters<typeof createWsHub>[0]['options']) {
    const config = createTestConfig({ simulatorEnabled: false });
    const app = createApp({ config, pool, logger, simulatorService });
    server = http.createServer(app);
    wsHub = createWsHub({
      pool,
      logger,
      server,
      simulatorService,
      options: hubOptions,
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    const addr = server.address() as AddressInfo;
    wsBaseUrl = `ws://127.0.0.1:${addr.port}/ws`;
  }

  it('broadcasts the committed row without rereading it and recovers a missed notification', async () => {
    await startServer({ reconcileIntervalMs: 60_000 });
    const client = await connectWs(`${wsBaseUrl}?matchId=demo`);
    openSockets.push(client.ws);
    const read = vi.spyOn(matchQueries, 'fetchBallBatch');
    try {
      const first = await simulatorService.advanceMatch('demo', { mode: 'manual' });
      if (first.status !== 'committed') throw new Error('Expected committed delivery');
      expect(await client.waitForFrames(1)).toEqual([{ type: 'ball', ...first.ball }]);
      expect(read).not.toHaveBeenCalled();

      const other = createSimulatorService({
        pool, logger, defaultSeed: 20261221, intervalMs: 2500, recoveryPolicy: 'fail',
      });
      await other.advanceMatch('demo', { mode: 'manual' });
      await simulatorService.advanceMatch('demo', { mode: 'manual' });
      expect((await client.waitForFrames(3)).map(f => f.seq)).toEqual([1, 2, 3]);
      expect(read).toHaveBeenCalled();
    } finally {
      read.mockRestore();
    }
  });

  it('delivers identical ordered live balls to multiple clients and starts omitted since at live edge', async () => {
    await startServer();

    // Commit seq 1 and 2 before clients connect.
    await simulatorService.advanceMatch('demo', { mode: 'manual' });
    await simulatorService.advanceMatch('demo', { mode: 'manual' });

    const clientA = await connectWs(`${wsBaseUrl}?matchId=demo`);
    const clientB = await connectWs(`${wsBaseUrl}?matchId=demo`);
    openSockets.push(clientA.ws, clientB.ws);

    await simulatorService.advanceMatch('demo', { mode: 'manual' });
    await simulatorService.advanceMatch('demo', { mode: 'manual' });
    await simulatorService.advanceMatch('demo', { mode: 'manual' });

    const [framesA, framesB] = await Promise.all([
      clientA.waitForFrames(3),
      clientB.waitForFrames(3),
    ]);

    expect(framesA.map((f) => f.seq)).toEqual([3, 4, 5]);
    expect(framesB).toEqual(framesA);
    expect(framesA[0]).toMatchObject({
      type: 'ball',
      matchId: 'demo',
      seq: 3,
    });
  });

  it('replays missed balls on reconnect and supports explicit since=0 without duplicates', async () => {
    await startServer();

    for (let i = 0; i < 5; i += 1) {
      await simulatorService.advanceMatch('demo', { mode: 'manual' });
    }

    const reconnectClient = await connectWs(`${wsBaseUrl}?matchId=demo&since=2`);
    const fullHistoryClient = await connectWs(`${wsBaseUrl}?matchId=demo&since=0`);
    openSockets.push(reconnectClient.ws, fullHistoryClient.ws);

    await reconnectClient.waitForFrames(3);
    await fullHistoryClient.waitForFrames(5);

    // Now commit seq 6 live after replay finishes.
    await simulatorService.advanceMatch('demo', { mode: 'manual' });

    const [reconnectFrames, fullFrames] = await Promise.all([
      reconnectClient.waitForFrames(4),
      fullHistoryClient.waitForFrames(6),
    ]);
    expect(reconnectFrames.map((f) => f.seq)).toEqual([3, 4, 5, 6]);
    expect(fullFrames.map((f) => f.seq)).toEqual([1, 2, 3, 4, 5, 6]);
  });

  it('handles commits between replay batches and at the replay-to-live handoff without gaps or duplicates', async () => {
    let injectedBetweenBatches = false;
    await startServer({
      replayBatchSize: 2,
      onReplayBatchSent: async (_matchId, batchIndex) => {
        // Inject seq 6 and 7 during replay (between batch 1 and batch 2).
        if (batchIndex === 1 && !injectedBetweenBatches) {
          injectedBetweenBatches = true;
          await simulatorService.advanceMatch('demo', { mode: 'manual' });
          await simulatorService.advanceMatch('demo', { mode: 'manual' });
        }
      },
    });

    for (let i = 0; i < 5; i += 1) {
      await simulatorService.advanceMatch('demo', { mode: 'manual' });
    }

    const client = await connectWs(`${wsBaseUrl}?matchId=demo&since=0`);
    openSockets.push(client.ws);

    // Wait for seq 1..7 (initial 5 + 2 committed mid-replay), then commit seq 8 live.
    await client.waitForFrames(7);
    await simulatorService.advanceMatch('demo', { mode: 'manual' });

    const frames = await client.waitForFrames(8);
    expect(frames.map((f) => f.seq)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
  });

  it('recovers missed wake-up signals via shared reconciliation', async () => {
    await startServer({ reconcileIntervalMs: 100 });

    const client = await connectWs(`${wsBaseUrl}?matchId=demo&since=0`);
    openSockets.push(client.ws);

    // Use a separate SimulatorService NOT wired to wsHub to simulate a missed callback.
    const isolatedWriter = createSimulatorService({
      pool,
      logger,
      defaultSeed: 20261221,
      intervalMs: 2500,
      recoveryPolicy: 'fail',
    });
    await isolatedWriter.advanceMatch('demo', { mode: 'manual' });

    const frames = await client.waitForFrames(1);
    expect(frames.map((f) => f.seq)).toEqual([1]);
  });

  it('bounds a slow client while healthy clients continue receiving live balls', async () => {
    let firstSocket: WebSocket | null = null;
    await startServer({
      maxBufferedBytes: 512,
      backpressureTimeoutMs: 60,
      replayBatchSize: 10,
      getBufferedAmount: (ws) => {
        if (!firstSocket) firstSocket = ws;
        return ws === firstSocket ? 10_000 : ws.bufferedAmount;
      },
    });

    for (let i = 0; i < 5; i += 1) {
      await simulatorService.advanceMatch('demo', { mode: 'manual' });
    }

    const slowClient = await connectWs(`${wsBaseUrl}?matchId=demo&since=0`);
    const slowClosePromise = slowClient.waitForClose();
    const healthyClient = await connectWs(`${wsBaseUrl}?matchId=demo&since=4`);
    openSockets.push(slowClient.ws, healthyClient.ws);

    const slowClose = await slowClosePromise;
    expect(slowClose.code).toBe(4008);

    await simulatorService.advanceMatch('demo', { mode: 'manual' });
    await simulatorService.advanceMatch('demo', { mode: 'manual' });

    const healthyFrames = await healthyClient.waitForFrames(3);
    expect(healthyFrames.map((f) => f.seq)).toEqual([5, 6, 7]);
    expect(wsHub.getStats()).toEqual({ activeMatches: 1, totalConnections: 1 });
  });

  it('delivers a ball committed between the live-edge lookup and socket registration', async () => {
    await startServer({ reconcileIntervalMs: 10_000 });
    const readLiveEdge = matchQueries.getMatchHighWaterSeq;
    const lookup = vi.spyOn(matchQueries, 'getMatchHighWaterSeq').mockImplementationOnce(
      async (queryable, matchId) => {
        const liveEdge = await readLiveEdge(queryable, matchId);
        await simulatorService.advanceMatch(matchId, { mode: 'manual' });
        return liveEdge;
      },
    );

    try {
      const client = await connectWs(`${wsBaseUrl}?matchId=demo`);
      openSockets.push(client.ws);
      expect((await client.waitForFrames(1, 900)).map((ball) => ball.seq)).toEqual([1]);
    } finally {
      lookup.mockRestore();
    }
  });

  it('shuts down a slow socket that was removed from the dispatcher', async () => {
    await startServer({ getBufferedAmount: () => 10_000, maxBufferedBytes: 512 });
    const client = await connectWs(`${wsBaseUrl}?matchId=demo`);
    openSockets.push(client.ws);
    client.ws.pause();

    await simulatorService.advanceMatch('demo', { mode: 'manual' });
    await vi.waitFor(() => expect(wsHub.getStats().totalConnections).toBe(0));

    const started = performance.now();
    await wsHub.stop();
    expect(performance.now() - started).toBeLessThan(2_500);
    client.ws.resume();
  });

  it('closes a client that sends a message to the delivery-only endpoint', async () => {
    await startServer();
    const client = await connectWs(`${wsBaseUrl}?matchId=demo`);
    openSockets.push(client.ws);
    client.ws.send('hello');
    expect(await client.waitForClose()).toMatchObject({ code: 1008 });
  });

  it('rejects malformed cursors, duplicate params, unknown matches, handles future cursors, and cleans up on shutdown', async () => {
    await startServer();
    await simulatorService.advanceMatch('demo', { mode: 'manual' });

    const missingMatch = await expectUpgradeRejection(`${wsBaseUrl}`);
    expect(missingMatch.statusCode).toBe(400);

    const dupMatch = await expectUpgradeRejection(`${wsBaseUrl}?matchId=demo&matchId=demo`);
    expect(dupMatch.statusCode).toBe(400);

    const badSince = await expectUpgradeRejection(`${wsBaseUrl}?matchId=demo&since=-1`);
    expect(badSince.statusCode).toBe(400);

    const dupSince = await expectUpgradeRejection(`${wsBaseUrl}?matchId=demo&since=0&since=1`);
    expect(dupSince.statusCode).toBe(400);

    const unknownMatch = await expectUpgradeRejection(`${wsBaseUrl}?matchId=unknown`);
    expect(unknownMatch.statusCode).toBe(404);

    // Future cursor receives structured error frame and closes with 4009.
    const futureClient = await connectWs(`${wsBaseUrl}?matchId=demo&since=99`);
    openSockets.push(futureClient.ws);
    const [errFrames, closeInfo] = await Promise.all([
      futureClient.waitForFrames<WsErrorFrame>(1),
      futureClient.waitForClose(),
    ]);

    expect(errFrames[0]).toMatchObject({
      type: 'error',
      code: 'CURSOR_AHEAD_OF_MATCH',
      latestSeq: 1,
    });
    expect(closeInfo.code).toBe(4009);

    // Healthy client receives 1001 on graceful shutdown and stats reset to zero.
    const activeClient = await connectWs(`${wsBaseUrl}?matchId=demo`);
    openSockets.push(activeClient.ws);
    expect(wsHub.getStats()).toEqual({ activeMatches: 1, totalConnections: 1 });

    const pShutdownClose = activeClient.waitForClose();
    await wsHub.stop();
    const shutdownClose = await pShutdownClose;
    expect(shutdownClose.code).toBe(1001);
    expect(wsHub.getStats()).toEqual({ activeMatches: 0, totalConnections: 0 });
  });
});
