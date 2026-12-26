import { once } from 'node:events';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import pino from 'pino';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import { createApp } from '../../src/app.js';
import { createCloudflareNeuronBudget } from '../../src/modules/ai/cloudflare.budget.js';
import { createCloudflareGraniteCommentaryService } from '../../src/modules/ai/cloudflare.commentary.js';
import {
  CloudflareProviderError,
  type CloudflareInferenceRequest,
  type CloudflareInferenceResult,
} from '../../src/modules/ai/cloudflare.provider.js';
import { createCommentaryWorker } from '../../src/modules/commentary/index.js';
import { createSimulatorService } from '../../src/modules/simulator/index.js';
import { createWsHub } from '../../src/modules/ws/index.js';
import { createTestConfig, createTestPool, prepareTestDatabase } from '../helpers.js';

async function waitUntil(ready: () => boolean, timeoutMs: number, label: string): Promise<void> {
  const end = Date.now() + timeoutMs;
  while (!ready()) {
    if (Date.now() >= end) {
      throw new Error(`Timed out waiting for: ${label}`);
    }
    await new Promise((r) => setTimeout(r, 20));
  }
}

interface ClientLog {
  ws: WebSocket;
  balls: Array<{ seq: number; receivedAtMs: number; commentaryStatus: string }>;
  commentary: Array<{ commentarySeq: number; ballSeq: number; source: string; commentaryStatus: string; commentary: string }>;
}

describe('Cloudflare Granite Commentary + 50-Client WS Load & Fallback (isolated DB)', () => {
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

  it('fans out live balls & Granite AI commentary to 50 WS clients, recovers on reconnect, and falls back honestly on 503 & quota exhaustion', async () => {
    const config = createTestConfig({
      aiCommentaryEnabled: true,
      aiCommentaryProvider: 'cloudflare',
      aiCommentaryBatchSize: 2,
      aiCommentaryMaxBatchWaitMs: 60,
      aiCommentaryMaxAttempts: 1,
      aiCommentaryPollMs: 100,
      aiCommentaryMaxConcurrency: 2,
      cloudflareDailyNeuronLimit: 8000,
    });

    const budget = createCloudflareNeuronBudget(pool, 8000);
    let inferMode: 'ok' | 'fail503' | 'timeout' | 'rate429' = 'ok';
    let inferCalls = 0;

    const infer = async (req: CloudflareInferenceRequest): Promise<CloudflareInferenceResult> => {
      inferCalls += 1;
      if (inferMode === 'fail503') {
        throw new CloudflareProviderError('PROVIDER_UNAVAILABLE', 'Simulated 503', 503);
      }
      if (inferMode === 'timeout') {
        throw new CloudflareProviderError('REQUEST_TIMEOUT', 'Simulated timeout', 504);
      }
      if (inferMode === 'rate429') {
        throw new CloudflareProviderError('QUOTA_EXCEEDED', 'Simulated 429', 429, 60_000);
      }
      const isPair = req.prompt.includes('{"a":N,"b":N}');
      return {
        text: isPair ? JSON.stringify({ a: 0, b: 1 }) : JSON.stringify({ id: 0 }),
        promptTokens: isPair ? 280 : 185,
        completionTokens: isPair ? 12 : 7,
        finishReason: 'stop',
        truncated: false,
        latencyMs: 5,
      };
    };

    const commentaryService = createCloudflareGraniteCommentaryService({
      enabled: true,
      infer,
      budget,
      timeoutMs: 4000,
      maxConcurrency: 2,
      maxBatchSize: 2,
      logger,
    });

    const simulatorService = createSimulatorService({
      pool,
      logger,
      defaultSeed: config.simulatorSeed,
      intervalMs: 2500,
      recoveryPolicy: 'fail',
      commentaryEnabled: true,
    });

    const commentaryWorker = createCommentaryWorker({
      pool,
      logger,
      commentaryService,
      enabled: true,
      batchSize: 2,
      maxBatchWaitMs: 60,
      pollMs: 100,
      maxAttempts: 1,
      maxConcurrency: 2,
    });

    simulatorService.onDeliveryCommitted(() => {
      commentaryWorker.wake();
    });

    const app = createApp({
      config,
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
    const baseWs = `ws://127.0.0.1:${port}/ws`;

    const clients: ClientLog[] = [];
    let reconnectClient: ClientLog | null = null;

    try {
      commentaryWorker.start();

      // Connect 49 steady-state clients + 1 client that will disconnect mid-stream (50 total)
      for (let i = 0; i < 50; i += 1) {
        const ws = new WebSocket(`${baseWs}?matchId=demo&since=0&updates=commentary&commentarySince=0`);
        const log: ClientLog = { ws, balls: [], commentary: [] };
        ws.on('message', (raw) => {
          const frame = JSON.parse(raw.toString()) as Record<string, unknown>;
          if (frame.type === 'ball') {
            log.balls.push({
              seq: frame.seq as number,
              receivedAtMs: Date.now(),
              commentaryStatus: frame.commentaryStatus as string,
            });
          } else if (frame.type === 'commentary_updated') {
            log.commentary.push({
              commentarySeq: frame.commentarySeq as number,
              ballSeq: frame.ballSeq as number,
              source: frame.source as string,
              commentaryStatus: frame.commentaryStatus as string,
              commentary: frame.commentary as string,
            });
          }
        });
        await once(ws, 'open');
        clients.push(log);
      }

      const disconnectedTarget = clients.pop()!;
      const commitTimes = new Map<number, number>();

      // Commit 12 balls; disconnect the 50th client after ball 4
      for (let seq = 1; seq <= 12; seq += 1) {
        commitTimes.set(seq, Date.now());
        const committed = await simulatorService.advanceMatch('demo', { mode: 'manual' });
        expect(committed.status).toBe('committed');
        if (seq === 4) {
          await waitUntil(() => disconnectedTarget.balls.length >= 4, 3000, 'client 50 reaches seq 4');
          disconnectedTarget.ws.close();
        }
        await new Promise((r) => setTimeout(r, 25));
      }

      // All 49 steady clients must receive all 12 balls and all 12 AI commentary updates
      await waitUntil(
        () => clients.every((c) => c.balls.length === 12 && c.commentary.length === 12),
        10_000,
        '49 clients receive 12 balls + 12 commentary updates',
      );

      let maxFanoutDelayMs = 0;
      for (const c of clients) {
        const seqs = c.balls.map((b) => b.seq);
        expect(seqs).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
        for (const b of c.balls) {
          const delay = b.receivedAtMs - commitTimes.get(b.seq)!;
          if (delay > maxFanoutDelayMs) maxFanoutDelayMs = delay;
        }
        const commBallSeqs = c.commentary.map((u) => u.ballSeq);
        expect(commBallSeqs).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
        expect(c.commentary.every((u) => u.source === 'ai' && u.commentaryStatus === 'ready')).toBe(true);
      }
      expect(maxFanoutDelayMs).toBeLessThan(1000);

      // Reconnect the 50th client with since=4 and commentarySince=4
      const wsRec = new WebSocket(`${baseWs}?matchId=demo&since=4&updates=commentary&commentarySince=4`);
      reconnectClient = { ws: wsRec, balls: [], commentary: [] };
      wsRec.on('message', (raw) => {
        const frame = JSON.parse(raw.toString()) as Record<string, unknown>;
        if (frame.type === 'ball') {
          reconnectClient!.balls.push({
            seq: frame.seq as number,
            receivedAtMs: Date.now(),
            commentaryStatus: frame.commentaryStatus as string,
          });
        } else if (frame.type === 'commentary_updated') {
          reconnectClient!.commentary.push({
            commentarySeq: frame.commentarySeq as number,
            ballSeq: frame.ballSeq as number,
            source: frame.source as string,
            commentaryStatus: frame.commentaryStatus as string,
            commentary: frame.commentary as string,
          });
        }
      });
      await once(wsRec, 'open');

      await waitUntil(
        () => reconnectClient!.balls.length === 8 && reconnectClient!.commentary.length === 8,
        5000,
        'reconnected client recovers 5..12 balls and commentary',
      );
      expect(reconnectClient.balls.map((b) => b.seq)).toEqual([5, 6, 7, 8, 9, 10, 11, 12]);
      expect(reconnectClient.commentary.map((u) => u.ballSeq)).toEqual([5, 6, 7, 8, 9, 10, 11, 12]);

      // Phase B1: Provider 503 failure -> balls 13..14 still publish & settle with honest 'fallback'
      inferMode = 'fail503';
      await simulatorService.advanceMatch('demo', { mode: 'manual' });
      await simulatorService.advanceMatch('demo', { mode: 'manual' });

      await waitUntil(
        () => clients[0]!.commentary.filter((u) => u.ballSeq >= 13).length === 2,
        5000,
        '503 fallback commentary for seq 13..14',
      );
      const seq13to14 = clients[0]!.commentary.filter((u) => u.ballSeq >= 13 && u.ballSeq <= 14);
      expect(seq13to14.every((u) => u.source === 'fallback' && u.commentary.length > 0)).toBe(true);

      // Phase B1b: Provider timeout (504) -> balls 15..16 publish & settle with honest 'fallback'
      inferMode = 'timeout';
      await simulatorService.advanceMatch('demo', { mode: 'manual' });
      await simulatorService.advanceMatch('demo', { mode: 'manual' });
      await waitUntil(
        () => clients[0]!.commentary.filter((u) => u.ballSeq >= 15 && u.ballSeq <= 16).length === 2,
        5000,
        'timeout fallback commentary for seq 15..16',
      );
      const seq15to16Timeout = clients[0]!.commentary.filter((u) => u.ballSeq >= 15 && u.ballSeq <= 16);
      expect(seq15to16Timeout.every((u) => u.source === 'fallback' && u.commentary.length > 0)).toBe(true);

      // Phase B1c: Provider HTTP 429 -> triggers cooldown & settles balls 17..18 with honest 'fallback'
      inferMode = 'rate429';
      await simulatorService.advanceMatch('demo', { mode: 'manual' });
      await simulatorService.advanceMatch('demo', { mode: 'manual' });
      await waitUntil(
        () => clients[0]!.commentary.filter((u) => u.ballSeq >= 17 && u.ballSeq <= 18).length === 2,
        5000,
        '429 fallback commentary for seq 17..18',
      );
      const seq17to18Rate429 = clients[0]!.commentary.filter((u) => u.ballSeq >= 17 && u.ballSeq <= 18);
      expect(seq17to18Rate429.every((u) => u.source === 'fallback' && u.commentary.length > 0)).toBe(true);

      // Phase B2: Exhaust 8,000-neuron daily budget -> infer is NOT called, honest 'fallback'
      inferMode = 'ok';
      const callsBeforeExhaustion = inferCalls;
      await pool.query(
        `UPDATE cloudflare_neuron_budget
         SET quota_day = (NOW() AT TIME ZONE 'UTC')::date,
             reserved_neurons = 8000,
             used_neurons = 8000
         WHERE singleton = true`,
      );

      await simulatorService.advanceMatch('demo', { mode: 'manual' });
      await simulatorService.advanceMatch('demo', { mode: 'manual' });

      await waitUntil(
        () => clients[0]!.commentary.filter((u) => u.ballSeq >= 19).length === 2,
        5000,
        'quota-exhausted fallback commentary for seq 19..20',
      );
      expect(inferCalls).toBe(callsBeforeExhaustion);
      const seq19to20 = clients[0]!.commentary.filter((u) => u.ballSeq >= 19);
      expect(seq19to20.every((u) => u.source === 'fallback' && u.commentary.length > 0)).toBe(true);
    } finally {
      for (const c of clients) {
        if (c.ws.readyState === WebSocket.OPEN || c.ws.readyState === WebSocket.CONNECTING) {
          c.ws.close();
        }
      }
      if (
        reconnectClient &&
        (reconnectClient.ws.readyState === WebSocket.OPEN || reconnectClient.ws.readyState === WebSocket.CONNECTING)
      ) {
        reconnectClient.ws.close();
      }
      await commentaryWorker.stop();
      await wsHub.stop();
      await new Promise<void>((resolve, reject) => server.close((e) => (e ? reject(e) : resolve())));
    }
  }, 30_000);
});
