// Run only with a disposable, local TEST_DATABASE_URL. This resets the test database.
import assert from 'node:assert/strict';
import { once } from 'node:events';
import http from 'node:http';
import { setTimeout as sleep } from 'node:timers/promises';
import pino from 'pino';
import WebSocket from 'ws';
import { createApp } from '../../src/app.js';
import { createInningsSummaryService, createInningsSummaryWorker } from '../../src/modules/innings-summary/index.js';
import { createSimulatorService } from '../../src/modules/simulator/index.js';
import { createWsHub } from '../../src/modules/ws/index.js';
import { createTestConfig, createTestPool, getLocalTestDatabaseUrl, prepareTestDatabase } from '../helpers.js';

async function run() {
  getLocalTestDatabaseUrl();
  const pool = createTestPool();
  const config = createTestConfig({ aiCommentaryEnabled: false });
  const logger = pino({ level: 'silent' });
  const simulator = createSimulatorService({
    pool, logger, defaultSeed: 20261221, intervalMs: 2500, recoveryPolicy: 'fail', commentaryEnabled: false,
  });
  let calls = 0;
  let generating = false;
  const summaryService = createInningsSummaryService({
    logger, enabled: true, model: 'mock', timeoutMs: 6000,
    provider: {
      name: 'gemini',
      async generateStructuredJson() {
        calls++;
        generating = true;
        await sleep(3500);
        generating = false;
        return {
          ok: true, durationMs: 3500,
          rawJsonText: JSON.stringify({
            headline: 'story', narrative: ['batting', 'bowling', 'partnership'],
            titles: ['specific', 'specific', 'specific'],
          }),
        };
      },
    },
  });
  const worker = createInningsSummaryWorker({ pool, logger, summaryService });
  const server = http.createServer(createApp({ config, pool, logger, simulatorService: simulator }));
  const hub = createWsHub({ server, pool, logger, simulatorService: simulator, inningsSummaryWorker: worker });
  const clients: WebSocket[] = [];
  const advance = () => simulator.advanceMatch('demo', { mode: 'manual' });
  try {
    await prepareTestDatabase(pool);
    // Seed 20261221 finishes the first innings at seq 120.
    for (let i = 0; i < 119; i++) await advance();
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const address = server.address();
    assert(address && typeof address !== 'string');
    const host = '127.0.0.1:' + address.port;
    const timings = new Map<number, number>();
    const latency: number[] = [];
    simulator.onDeliveryCommitted(({ ball }) => { timings.set(ball.seq, performance.now()); });
    const subscriber = '&updates=predictions,chat,commentary,summaries';
    const connect = async (since: number, subscribed: boolean, live: boolean) => {
      const ws = new WebSocket('ws://' + host + '/ws?matchId=demo&since=' + since + (subscribed ? subscriber : ''));
      clients.push(ws);
      const balls: number[] = [];
      const notices: number[] = [];
      const unexpected: string[] = [];
      ws.on('message', data => {
        const frame = JSON.parse(data.toString()) as { type: string; seq: number; endSeq: number };
        if (frame.type === 'ball') {
          balls.push(frame.seq);
          if (live) latency.push(performance.now() - (timings.get(frame.seq) ?? NaN));
        } else if (!subscribed) unexpected.push(frame.type);
        else if (frame.type === 'innings_summary_updated') {
          notices.push(frame.endSeq);
          if (!balls.includes(frame.endSeq)) unexpected.push('notice before final delivery');
        }
      });
      await once(ws, 'open');
      return { balls, notices, unexpected };
    };
    const streams = await Promise.all(Array.from({ length: 50 }, (_, i) => connect(119, i >= 25, true)));
    await advance();
    const processing = worker.processOneJob();
    for (let i = 0; i < 100 && !generating; i++) await sleep(10);
    assert(generating);
    for (let i = 0; i < 10; i++) { await advance(); await sleep(50); }
    assert(generating, 'deliveries stalled behind provider');
    assert(await processing);
    const replay = await connect(124, true, false);
    for (let i = 0; i < 100 && (replay.balls.length < 6 || streams[49]?.notices.length === 0); i++) await sleep(10);
    const expected = [...timings.keys()];
    assert.equal(expected.length, 11);
    streams.forEach((client, i) => {
      assert.deepEqual(client.balls, expected);
      assert.deepEqual(client.notices, i >= 25 ? [120] : []);
      assert.deepEqual(client.unexpected, []);
    });
    assert.deepEqual(replay.balls, expected.slice(5));
    const start = performance.now();
    const res = await fetch('http://' + host + '/api/matches/demo/innings-summaries');
    assert.equal(res.status, 200);
    const body = await res.json() as { summaries: { status: string; highlights: unknown[] }[] };
    assert.equal(body.summaries[0]?.status, 'ready');
    assert.equal(body.summaries[0]?.highlights.length, 3);
    assert.equal(calls, 1);
    latency.sort((a, b) => a - b);
    console.log({ clients: streams.length, frames: latency.length, p50: latency[275], p95: latency[522],
      maxMs: latency.at(-1), notices: streams.flatMap(c => c.notices).length, calls,
      replayed: replay.balls.length, restMs: performance.now() - start });
    assert(latency.every(ms => ms >= 0 && ms < 1000));
  } finally {
    clients.forEach(client => client.terminate());
    await worker.stop();
    await hub.stop();
    server.close();
    await pool.end();
  }
}
await run();
