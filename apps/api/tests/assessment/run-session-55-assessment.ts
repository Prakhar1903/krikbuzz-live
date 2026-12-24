import { setTimeout as sleep } from 'node:timers/promises';
import type { PublicBall } from '../../src/modules/simulator/simulator.types.js';
import http from 'node:http';
import assert from 'node:assert/strict';
import pino from 'pino';
import WebSocket from 'ws';
import { createApp } from '../../src/app.js';
import type { AiTextProvider, StructuredGenerationRequest } from '../../src/modules/ai/index.js';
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

interface CheckRecord {
  readonly requirement: string;
  readonly testName: string;
  readonly expected: string;
  readonly actual: string;
  readonly durationMs: number;
  readonly status: 'PASS' | 'FAIL';
}

function makeCommentaryJson(userText: string): string {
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

async function run() {
  getLocalTestDatabaseUrl();
  const pool = createTestPool();
  const logger = pino({ level: 'silent' });
  await prepareTestDatabase(pool);

  const config = createTestConfig({
    aiCommentaryEnabled: true,
    askAiEnabled: true,
    inningsSummaryEnabled: true,
  });

  const mockModProvider: AiTextProvider = {
    name: 'gemini',
    async generateStructuredJson(req: StructuredGenerationRequest) {
      const abuse = /idiot|stupid|loser|moron/i.test(req.userText);
      return {
        ok: true,
        rawJsonText: JSON.stringify({ classification: abuse ? 'harassment' : 'safe' }),
        durationMs: 5,
      };
    },
  };

  const mockCommProvider: AiTextProvider = {
    name: 'gemini',
    async generateStructuredJson(req: StructuredGenerationRequest) {
      return { ok: true, rawJsonText: makeCommentaryJson(req.userText), durationMs: 5 };
    },
  };

  const mockAskProvider: AiTextProvider = {
    name: 'gemini',
    async generateStructuredJson() {
      return {
        ok: true,
        rawJsonText: JSON.stringify({
          intent: 'TOP_SCORER',
          scope: 'MATCH',
          innings: null,
          player: null,
          secondPlayer: null,
          team: null,
          window: null,
          over: null,
        }),
        durationMs: 5,
      };
    },
  };

  const mockSummaryProvider: AiTextProvider = {
    name: 'gemini',
    async generateStructuredJson() {
      return {
        ok: true,
        rawJsonText: JSON.stringify({
          headline: 'story',
          narrative: ['batting', 'bowling', 'partnership'],
          titles: ['specific', 'specific', 'category'],
        }),
        durationMs: 5,
      };
    },
  };

  const simulator = createSimulatorService({
    pool,
    logger,
    defaultSeed: 20261221,
    intervalMs: 2500,
    recoveryPolicy: 'fail',
    commentaryEnabled: true,
  });

  const chatService = createChatService({
    pool,
    logger,
    moderator: createAiChatModerator({
      provider: mockModProvider,
      model: 'gemini-3.5-flash-lite',
      timeoutMs: 3000,
      maxConcurrency: 5,
      logger,
    }),
  });

  const commentaryWorker = createCommentaryWorker({
    pool,
    logger,
    commentaryService: createCommentaryService({
      provider: mockCommProvider,
      enabled: true,
      model: 'gemini-3.5-flash-lite',
      timeoutMs: 3000,
      maxConcurrency: 2,
      maxBatchSize: 2,
      logger,
    }),
    enabled: true,
    batchSize: 2,
    maxBatchWaitMs: 100,
    pollMs: 200,
  });

  const askService = createAskService({
    pool,
    logger,
    aiEnabled: true,
    interpreter: createAskGeminiInterpreter({
      provider: mockAskProvider,
      model: 'gemini-3.5-flash-lite',
      timeoutMs: 3000,
      maxConcurrency: 4,
      logger,
    }),
  });

  const summaryWorker = createInningsSummaryWorker({
    pool,
    logger,
    summaryService: createInningsSummaryService({
      provider: mockSummaryProvider,
      logger,
      enabled: true,
      model: 'gemini-3.5-flash-lite',
      timeoutMs: 3000,
    }),
    pollMs: 200,
  });

  simulator.onDeliveryCommitted((ev) => {
    commentaryWorker.wake();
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
  const baseUrl = `http://127.0.0.1:${addr.port}`;
  const wsUrl = `ws://127.0.0.1:${addr.port}`;

  commentaryWorker.start();
  summaryWorker.start();

  const records: CheckRecord[] = [];
  const check = async (
    requirement: string,
    testName: string,
    expected: string,
    fn: () => Promise<string>,
  ) => {
    const t0 = Date.now();
    try {
      const actual = await fn();
      records.push({
        requirement,
        testName,
        expected,
        actual,
        durationMs: Date.now() - t0,
        status: 'PASS',
      });
    } catch (err) {
      records.push({
        requirement,
        testName,
        expected,
        actual: err instanceof Error ? err.message : String(err),
        durationMs: Date.now() - t0,
        status: 'FAIL',
      });
    }
  };

  let fanToken = '';
  let adminToken = '';

  await check('M1', 'Health endpoint', '200 { status: "ok" }', async () => {
    const res = await fetch(`${baseUrl}/api/health`);
    assert.equal(res.status, 200);
    const body = (await res.json()) as { status: string };
    assert.deepEqual(body, { status: 'ok' });
    return `200 status=${body.status}`;
  });

  await check(
    'M1',
    'Signup, login, duplicate, and role protection',
    'fan=403, guest=401, admin=200',
    async () => {
      const s1 = await fetch(`${baseUrl}/api/auth/signup`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: 'fan@example.com',
          password: 'ExamplePassword123!',
          name: 'Cricket Fan',
          role: 'admin',
        }),
      });
      assert.equal(s1.status, 201);
      const b1 = (await s1.json()) as {
        token: string;
        user: { role: string; passwordHash?: unknown };
      };
      assert.equal(b1.user.role, 'fan');
      assert.equal(b1.user.passwordHash, undefined);
      fanToken = b1.token;

      const dup = await fetch(`${baseUrl}/api/auth/signup`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: 'fan@example.com',
          password: 'ExamplePassword123!',
          name: 'Cricket Fan',
        }),
      });
      assert.equal(dup.status, 409);

      const login = await fetch(`${baseUrl}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: 'fan@example.com', password: 'ExamplePassword123!' }),
      });
      assert.equal(login.status, 200);
      const signedIn = (await login.json()) as typeof b1;
      assert.ok(signedIn.token && b1.token);
      assert.equal(signedIn.user.role, 'fan');

      // Seed an admin directly in DB for admin simulate check
      await pool.query(`UPDATE users SET role = 'admin' WHERE email = 'fan@example.com'`);
      const adminLogin = await fetch(`${baseUrl}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: 'fan@example.com', password: 'ExamplePassword123!' }),
      });
      adminToken = ((await adminLogin.json()) as { token: string }).token;

      // Create a second genuine fan
      const s2 = await fetch(`${baseUrl}/api/auth/signup`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: 'fan2@example.com',
          password: 'ExamplePassword123!',
          name: 'Cricket Fan 2',
        }),
      });
      fanToken = ((await s2.json()) as { token: string }).token;

      const gSim = await fetch(`${baseUrl}/api/matches/demo/simulate`, { method: 'POST' });
      assert.equal(gSim.status, 401);
      const fSim = await fetch(`${baseUrl}/api/matches/demo/simulate`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${fanToken}` },
      });
      assert.equal(fSim.status, 403);
      const aSim = await fetch(`${baseUrl}/api/matches/demo/simulate`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${adminToken}` },
      });
      assert.equal(aSim.status, 200);
      return 'guest=401, fan=403, admin=200';
    },
  );

  await check(
    'M2',
    'Matches list and persistent ball history',
    '200 matches + strictly increasing seq',
    async () => {
      const mRes = await fetch(`${baseUrl}/api/matches`);
      assert.equal(mRes.status, 200);
      const { matches } = (await mRes.json()) as {
        matches: Array<{ id: string; latestSeq: number }>;
      };
      assert.equal(matches.find((m) => m.id === 'demo')?.latestSeq, 1);
      const bRes = await fetch(`${baseUrl}/api/matches/demo/balls?since=0`);
      assert.equal(bRes.status, 200);
      const bJson = (await bRes.json()) as { balls: Array<{ seq: number }> };
      assert.deepEqual(
        bJson.balls.map((b) => b.seq),
        [1],
      );
      return `balls=${bJson.balls.length}, latestSeq=${bJson.balls.at(-1)!.seq}`;
    },
  );

  await check(
    'M3',
    'Contract-only WS live delivery and ordered reconnect',
    'ball frames with seq, zero AI leakage',
    async () => {
      async function receive(since: number, expected: number[], advance: boolean) {
        const socket = new WebSocket(`${wsUrl}/ws?matchId=demo&since=${since}`);
        const frames: Array<{ type: string; seq: number }> = [];
        const done = new Promise<void>((resolve, reject) => {
          socket.on('error', reject);
          socket.on('message', (data) => {
            frames.push(JSON.parse(data.toString()));
            if (frames.length >= expected.length) resolve();
          });
        });
        let timer: NodeJS.Timeout | undefined;
        try {
          await Promise.race([
            done,
            new Promise<never>((_, reject) => {
              timer = setTimeout(() => reject(new Error('Delivery timeout')), 1500);
              if (advance)
                socket.once('open', () => {
                  void simulator.advanceMatch('demo', { mode: 'manual' }).catch(reject);
                });
            }),
          ]);
          assert.deepEqual(
            frames.map((f) => [f.type, f.seq]),
            expected.map((n) => ['ball', n]),
          );
        } finally {
          clearTimeout(timer);
          socket.terminate();
        }
      }
      await receive(1, [2], true);
      for (let n = 0; n < 2; n++) await simulator.advanceMatch('demo', { mode: 'manual' });
      await receive(2, [3, 4], false);
      return 'live=2, reconnect since=2 received 3 and 4';
    },
  );

  await check(
    'M4',
    'Prediction submission, settlement, and leaderboard',
    '201 predict -> settled -> ranked',
    async () => {
      // Current over is 0 (0.x), so over=1 (2nd over) is eligible!
      const predRes = await fetch(`${baseUrl}/api/matches/demo/predictions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${fanToken}` },
        body: JSON.stringify({ innings: 1, over: 1, bucket: '6-10' }),
      });
      assert.equal(predRes.status, 201);

      const duplicate = await fetch(`${baseUrl}/api/matches/demo/predictions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${fanToken}` },
        body: JSON.stringify({ innings: 1, over: 1, bucket: '11+' }),
      });
      assert.equal(duplicate.status, 409);
      // Advance until over 1 (balls 1.x) completes
      for (let i = 0; i < 20; i += 1) {
        const r = await simulator.advanceMatch('demo', { mode: 'manual' });
        if (r.status === 'committed' && r.ball.over === 1 && r.ball.isLegal && r.ball.ball === 6) {
          break;
        }
      }

      const lbRes = await fetch(`${baseUrl}/api/matches/demo/leaderboard`, {
        headers: { Authorization: `Bearer ${fanToken}` },
      });
      assert.equal(lbRes.status, 200);
      const lbJson = (await lbRes.json()) as {
        leaderboard: Array<{ userId: string }>;
        me: unknown;
      };
      assert.equal(lbJson.leaderboard.length, 1);
      assert.ok(lbJson.me !== null);
      const history = await fetch(`${baseUrl}/api/matches/demo/balls?since=4`);
      const { balls } = (await history.json()) as { balls: PublicBall[] };
      assert.deepEqual(
        balls.map((b) => b.seq),
        Array.from({ length: balls.length }, (_, i) => i + 5),
      );
      const over = balls.filter((b) => b.over === 1);
      assert.equal(over.filter((b) => b.isLegal).length, 6);
      const runs = over.reduce((n, b) => n + b.totalRuns, 0);
      const me = lbJson.me as { rank: number; points: number; settledPredictions: number };
      assert.deepEqual(
        [me.rank, me.points, me.settledPredictions],
        [1, runs >= 6 && runs <= 10 ? 10 : 3, 1],
      );
      const locked = await fetch(`${baseUrl}/api/matches/demo/predictions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${fanToken}` },
        body: JSON.stringify({ innings: 1, over: 1, bucket: '6-10' }),
      });
      assert.equal(locked.status, 409);
      assert.equal(
        ((await locked.json()) as { error: { code: string } }).error.code,
        'PREDICTION_LOCKED',
      );
      return 'prediction settled & leaderboard updated';
    },
  );

  await check(
    'M5',
    'Fan chat moderation (422) and rolling rate limit (429)',
    'abuse=422, 6th attempt=429',
    async () => {
      const ok1 = await fetch(`${baseUrl}/api/matches/demo/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${fanToken}` },
        body: JSON.stringify({ text: 'What a brilliant six!' }),
      });
      assert.equal(ok1.status, 201);

      const abuse = await fetch(`${baseUrl}/api/matches/demo/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${fanToken}` },
        body: JSON.stringify({ text: 'You are an idiot' }),
      });
      assert.equal(abuse.status, 422);

      // 3 more to hit 5 attempts in 10s, then 6th returns 429
      for (let i = 0; i < 3; i += 1) {
        const accepted = await fetch(`${baseUrl}/api/matches/demo/chat`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${fanToken}` },
          body: JSON.stringify({ text: `Nice shot ${i}!` }),
        });
        assert.equal(accepted.status, 201);
      }
      const rateLimited = await fetch(`${baseUrl}/api/matches/demo/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${fanToken}` },
        body: JSON.stringify({ text: 'Attempt 6' }),
      });
      assert.equal(rateLimited.status, 429);
      return 'ok=201, abuse=422, 6th=429';
    },
  );

  await check(
    'M6',
    'Ask the Match grounded answer & unsupported refusal',
    '200 answer + unsupported refusal',
    async () => {
      const askOk = await fetch(`${baseUrl}/api/matches/demo/ask`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ question: 'Who is the top scorer?' }),
      });
      assert.equal(askOk.status, 200);
      const bodyOk = (await askOk.json()) as { answer: string; status: string };
      assert.ok(bodyOk.answer.length > 0);
      assert.equal(bodyOk.status, 'answered');

      const interpreted = await fetch(`${baseUrl}/api/matches/demo/ask`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          question: 'Which batter has contributed the most runs in this match so far?',
        }),
      });
      assert.equal(interpreted.status, 200);
      const plan = (await interpreted.json()) as { answer: string; interpretation: string };
      assert.equal(plan.interpretation, 'gemini');
      assert.equal(plan.answer, bodyOk.answer);
      const { balls } = (await (
        await fetch(`${baseUrl}/api/matches/demo/balls?since=0`)
      ).json()) as { balls: PublicBall[] };
      const totals = new Map<string, number>();
      for (const b of balls) totals.set(b.batterId, (totals.get(b.batterId) ?? 0) + b.runsOffBat);
      const top = Math.max(...totals.values());
      assert.ok(bodyOk.answer.includes('with ' + top + ' run'));
      const askRefuse = await fetch(`${baseUrl}/api/matches/demo/ask`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ question: 'Who won the 2023 World Cup?' }),
      });
      assert.equal(askRefuse.status, 200);
      const bodyRefuse = (await askRefuse.json()) as { status: string };
      assert.equal(bodyRefuse.status, 'unsupported');
      return 'grounded=answered, outOfScope=unsupported';
    },
  );

  await check(
    'G2',
    'AI innings summary with 3 verified highlights',
    'ready summary with 3 highlights',
    async () => {
      for (let i = 0; i < 150; i += 1) {
        const r = await simulator.advanceMatch('demo', { mode: 'manual' });
        if (r.status === 'committed' && r.events.some((e) => e.type === 'innings_completed')) {
          break;
        }
      }
      const deadline = Date.now() + 4000;
      let readyCount = 0;
      let lastStatus = 'none';
      while (Date.now() < deadline) {
        const sRes = await fetch(`${baseUrl}/api/matches/demo/innings-summaries`);
        const sJson = (await sRes.json()) as {
          summaries: Array<{ status: string; source?: string; highlights: unknown[] }>;
        };
        lastStatus = `${sJson.summaries[0]?.status ?? 'missing'}:${sJson.summaries[0]?.source ?? 'null'}`;
        if (sJson.summaries[0]?.status === 'ready' && sJson.summaries[0].highlights.length === 3) {
          readyCount = 1;
          break;
        }
        await new Promise((r) => setTimeout(r, 100));
      }
      const errRow = await pool.query('SELECT last_error_code FROM innings_summaries LIMIT 1');
      assert.equal(
        readyCount,
        1,
        `Expected ready summary, got ${lastStatus} (${errRow.rows[0]?.last_error_code ?? 'null'})`,
      );
      return 'innings 1 summary ready (3 highlights)';
    },
  );

  await check(
    'M2/M6',
    'Score and commentary coverage',
    'Each committed ball has correct totals and a published line',
    async () => {
      const until = Date.now() + 6000;
      let balls: PublicBall[] = [];
      do {
        const res = await fetch(`${baseUrl}/api/matches/demo/balls?since=0`);
        balls = ((await res.json()) as { balls: PublicBall[] }).balls;
        if (balls.every((b) => b.commentaryStatus === 'ready')) break;
        await sleep(100);
      } while (Date.now() < until);
      assert.equal(balls.length, 120);
      let runs = 0,
        wickets = 0,
        legal = 0;
      for (const [index, ball] of balls.entries()) {
        runs += ball.runsOffBat + ball.extras;
        wickets += Number(ball.isWicket);
        legal += Number(ball.isLegal);
        assert.equal(ball.seq, index + 1);
        assert.deepEqual(ball.scoreAfter, {
          runs,
          wickets,
          legalBalls: legal,
          overs: Math.floor(legal / 6) + '.' + (legal % 6),
        });
        assert.equal(ball.commentaryStatus, 'ready');
        assert.ok(ball.commentary?.trim());
      }
      assert.deepEqual([runs, wickets, legal], [173, 4, 120]);
      return '120/120 commentary lines and cumulative scores verified';
    },
  );

  await commentaryWorker.stop();
  await summaryWorker.stop();
  await wsHub.stop();
  await new Promise<void>((resolve) => server.close(() => resolve()));
  await pool.end();

  console.log(JSON.stringify(records, null, 2));
  const failed = records.filter((r) => r.status === 'FAIL');
  if (failed.length > 0) {
    process.exit(1);
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
