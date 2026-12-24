import crypto from 'node:crypto';
import pino from 'pino';
import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../../src/app.js';
import { createGeminiProvider, type FetchLike } from '../../src/modules/ai/gemini.provider.js';
import {
  createAiChatModerator,
  createChatService,
  type CommittedChatEvent,
} from '../../src/modules/chat/index.js';
import { createSimulatorService } from '../../src/modules/simulator/index.js';
import { createTestConfig, createTestPool, prepareTestDatabase } from '../helpers.js';

describe('Chat AI Moderation End-to-End Integration (Express + PostgreSQL + Mocked Gemini Fetch)', () => {
  const pool = createTestPool();
  const logger = pino({ level: 'silent' });

  beforeEach(async () => {
    await prepareTestDatabase(pool);
  });

  afterAll(async () => {
    await pool.end();
  });

  function buildWiredApp(fetchImpl: FetchLike, maxConcurrency = 2) {
    const provider = createGeminiProvider({ apiKey: 'test-gemini-key', fetchImpl });
    const moderator = createAiChatModerator({
      provider,
      model: 'gemini-2.5-flash-lite',
      timeoutMs: 3000,
      maxConcurrency,
      logger,
    });
    const chatService = createChatService({ pool, moderator, logger });
    const simulatorService = createSimulatorService({
      pool,
      logger,
      defaultSeed: 20261221,
      intervalMs: 2500,
      recoveryPolicy: 'fail',
    });
    const app = createApp({
      config: createTestConfig(),
      pool,
      logger,
      chatService,
      simulatorService,
    });
    return { app, chatService, simulatorService };
  }

  async function signup(app: ReturnType<typeof createApp>, email: string, name: string) {
    const res = await request(app).post('/api/auth/signup').send({
      email,
      password: 'Password123!',
      name,
    });
    expect(res.status).toBe(201);
    return { token: res.body.token as string, userId: res.body.user.id as string };
  }

  it('uses the configured runtime moderator and never inserts an incomplete Gemini answer', async () => {
    const reply = (finishReason?: string) => Response.json({
      candidates: [{ finishReason, content: { parts: [{ text: '{"classification":"safe"}' }] } }],
    });
    const fetchStub = vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(reply())
      .mockResolvedValueOnce(reply('STOP'))
      .mockResolvedValue(reply('STOP'));
    try {
      const config = createTestConfig({ geminiApiKey: 'synthetic-key' });
      const app = createApp({ config, pool, logger });
      const fan = await signup(app, 'configured@example.com', 'Configured Fan');
      const send = (target: typeof app) => request(target)
        .post('/api/matches/demo/chat')
        .set('Authorization', `Bearer ${fan.token}`)
        .send({ text: 'Very good bowling!' });
      await send(app).expect(503);
      const accepted = await send(app).expect(201);
      expect(accepted.body.message.chatSeq).toBe(1);
      const disabled = createApp({ config: { ...config, aiProvider: 'disabled' }, pool, logger });
      await send(disabled).expect(503);
      expect(fetchStub).toHaveBeenCalledTimes(2);
      const history = await request(app).get('/api/matches/demo/chat').expect(200);
      expect(history.body.messages).toHaveLength(1);
    } finally {
      fetchStub.mockRestore();
    }
  });

  it('handles allowed (201), blocked (422), unavailable (503) + recovery, idempotency, and rate-limit short-circuiting', async () => {
    let providerCalls = 0;
    let mode: 'allowed' | 'blocked' | 'unavailable' = 'allowed';

    const { app, chatService } = buildWiredApp(async () => {
      providerCalls += 1;
      if (mode === 'unavailable') {
        return new Response('', { status: 503 });
      }
      const label = mode === 'blocked' ? 'harassment' : 'safe';
      return Response.json({
        candidates: [{ finishReason: 'STOP', content: { parts: [{ text: `{"classification":"${label}"}` }] } }],
      });
    });

    const events: CommittedChatEvent[] = [];
    chatService.onMessageCommitted((e) => {
      events.push(e);
    });

    const fan = await signup(app, 'intfan@example.com', 'Integration Fan');

    // 1. Unauthenticated / invalid / unknown match never reach provider
    await request(app).post('/api/matches/demo/chat').send({ text: 'Hi' }).expect(401);
    await request(app)
      .post('/api/matches/demo/chat')
      .set('Authorization', `Bearer ${fan.token}`)
      .send({ text: '' })
      .expect(400);
    await request(app)
      .post('/api/matches/unknown/chat')
      .set('Authorization', `Bearer ${fan.token}`)
      .send({ text: 'Hi' })
      .expect(404);
    expect(providerCalls).toBe(0);

    // 2. Allowed message -> 201 + DB row + event + idempotent retry (no 2nd provider call)
    const cid = crypto.randomUUID();
    const okRes = await request(app)
      .post('/api/matches/demo/chat')
      .set('Authorization', `Bearer ${fan.token}`)
      .send({ text: 'Come on India!', clientMessageId: cid })
      .expect(201);
    expect(okRes.body.message.chatSeq).toBe(1);
    expect(providerCalls).toBe(1);
    expect(events).toHaveLength(1);

    await request(app)
      .post('/api/matches/demo/chat')
      .set('Authorization', `Bearer ${fan.token}`)
      .send({ text: 'Come on India!', clientMessageId: cid })
      .expect(200);
    expect(providerCalls).toBe(1);
    expect(events).toHaveLength(1);

    // 3. Blocked message -> 422, no DB row, no event, no seq bump
    mode = 'blocked';
    const blockedRes = await request(app)
      .post('/api/matches/demo/chat')
      .set('Authorization', `Bearer ${fan.token}`)
      .send({ text: 'Targeted harassment message' })
      .expect(422);
    expect(blockedRes.body.error.code).toBe('CHAT_MESSAGE_BLOCKED');
    expect(providerCalls).toBe(2);
    expect(events).toHaveLength(1);

    // 4. Provider outage -> 503, then transient recovery -> 201 without restart
    mode = 'unavailable';
    const downRes = await request(app)
      .post('/api/matches/demo/chat')
      .set('Authorization', `Bearer ${fan.token}`)
      .send({ text: 'Temporary outage test' })
      .expect(503);
    expect(downRes.body.error.code).toBe('CHAT_MODERATION_UNAVAILABLE');
    expect(providerCalls).toBe(3);

    mode = 'allowed';
    const recoveredRes = await request(app)
      .post('/api/matches/demo/chat')
      .set('Authorization', `Bearer ${fan.token}`)
      .send({ text: 'Recovered!' })
      .expect(201);
    expect(recoveredRes.body.message.chatSeq).toBe(2);
    expect(providerCalls).toBe(4);
  });

  it('isolates concurrency-saturated AI requests from health, simulator deliveries, predictions, and leaderboard', async () => {
    let activeModeration = 0;
    const gates: Array<() => void> = [];

    const { app, simulatorService } = buildWiredApp(async () => {
      activeModeration += 1;
      await new Promise<void>((resolve) => {
        gates.push(resolve);
      });
      activeModeration -= 1;
      return Response.json({
        candidates: [{ finishReason: 'STOP', content: { parts: [{ text: '{"classification":"safe"}' }] } }],
      });
    }, 2);

    const fan1 = await signup(app, 'conc1@example.com', 'Conc 1');
    const fan2 = await signup(app, 'conc2@example.com', 'Conc 2');
    const fan3 = await signup(app, 'conc3@example.com', 'Conc 3');

    const p1 = (async () =>
      request(app)
        .post('/api/matches/demo/chat')
        .set('Authorization', `Bearer ${fan1.token}`)
        .send({ text: 'Fan 1 msg' }))();
    const p2 = (async () =>
      request(app)
        .post('/api/matches/demo/chat')
        .set('Authorization', `Bearer ${fan2.token}`)
        .send({ text: 'Fan 2 msg' }))();

    await vi.waitFor(() => expect(gates).toHaveLength(2), { timeout: 3000 });
    expect(activeModeration).toBe(2);
    expect(pool.idleCount).toBe(pool.totalCount);
    const transactions = await pool.query(
      "SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname = current_database() AND state = 'idle in transaction'",
    );
    expect(transactions.rows[0].n).toBe(0);

    // 3rd chat request immediately gets 503 due to concurrency saturation
    const saturated = await request(app)
      .post('/api/matches/demo/chat')
      .set('Authorization', `Bearer ${fan3.token}`)
      .send({ text: 'Fan 3 saturated' })
      .expect(503);
    expect(saturated.body.error.code).toBe('CHAT_MODERATION_UNAVAILABLE');

    // Health, simulator, predictions, and leaderboard remain completely unblocked
    await request(app).get('/api/health').expect(200);
    await request(app)
      .post('/api/matches/demo/predictions')
      .set('Authorization', `Bearer ${fan3.token}`)
      .send({ innings: 1, over: 0, bucket: '6-10' })
      .expect(201);
    const step = await simulatorService.advanceMatch('demo', { mode: 'manual' });
    expect(step.status).toBe('committed');
    await request(app).get('/api/matches/demo/leaderboard').expect(200);

    // Release pending AI slots -> messages commit cleanly
    for (const release of gates) release();
    const [r1, r2] = await Promise.all([p1, p2]);
    expect(r1.status).toBe(201);
    expect(r2.status).toBe(201);
  });
});
