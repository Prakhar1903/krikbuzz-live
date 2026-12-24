import crypto from 'node:crypto';
import pino from 'pino';
import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../../src/app.js';
import {
  createChatService,
  type ChatModerator,
  type CommittedChatEvent,
} from '../../src/modules/chat/index.js';
import { createSimulatorService } from '../../src/modules/simulator/index.js';
import { createTestConfig, createTestPool, prepareTestDatabase } from '../helpers.js';

describe('Chat Database, REST API, Rate Limiting, Moderation & Idempotency', () => {
  const pool = createTestPool();
  const logger = pino({ level: 'silent' });

  beforeEach(async () => {
    await prepareTestDatabase(pool);
  });

  afterAll(async () => {
    await pool.end();
  });

  function buildTestHarness(moderator?: ChatModerator, beforeInsertCommitHook?: () => Promise<void>) {
    const chatService = createChatService({
      pool,
      logger,
      moderator: moderator ?? {
        async moderate() {
          return { status: 'allowed' };
        },
      },
      beforeInsertCommitHook,
    });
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

  it('omits private request data from HTTP access logs', async () => {
    const lines: string[] = [];
    const accessLogger = pino({}, { write(line) { lines.push(line); } });
    const { chatService, simulatorService } = buildTestHarness();
    const app = createApp({ config: createTestConfig(), pool, logger: accessLogger, chatService, simulatorService });
    await request(app).post('/api/matches/demo/chat?text=private-sentinel')
      .set('Authorization', 'Bearer private-sentinel')
      .set('x-goog-api-key', 'private-sentinel')
      .send({ text: 'private-sentinel' }).expect(401);
    expect(lines.join('')).toContain('/api/matches/demo/chat');
    expect(lines.join('')).not.toContain('private-sentinel');
  });

  it('enforces authentication, rejects invalid tokens/deleted users, and blocks protected fields', async () => {
    const { app } = buildTestHarness();
    const fan = await signup(app, 'chatauth@example.com', 'Chat Auth Fan');

    // Unauthenticated POST rejected
    await request(app).post('/api/matches/demo/chat').send({ text: 'Hello' }).expect(401);

    // Invalid bearer token rejected on both POST and GET
    await request(app)
      .post('/api/matches/demo/chat')
      .set('Authorization', 'Bearer bad.jwt.token')
      .send({ text: 'Hello' })
      .expect(401);
    await request(app)
      .get('/api/matches/demo/chat')
      .set('Authorization', 'Bearer bad.jwt.token')
      .expect(401);

    // Unknown/protected fields rejected strictly
    await request(app)
      .post('/api/matches/demo/chat')
      .set('Authorization', `Bearer ${fan.token}`)
      .send({ text: 'Hello', userId: crypto.randomUUID() })
      .expect(400);
    await request(app)
      .post('/api/matches/demo/chat')
      .set('Authorization', `Bearer ${fan.token}`)
      .send({ text: 'Hello', chatSeq: 999 })
      .expect(400);

    // Deleted user token rejected
    await pool.query('DELETE FROM users WHERE id = $1', [fan.userId]);
    await request(app)
      .post('/api/matches/demo/chat')
      .set('Authorization', `Bearer ${fan.token}`)
      .send({ text: 'After delete' })
      .expect(401);
  });

  it('validates multilingual text, emojis, invisible chars, control chars, and 300-code-point limit', async () => {
    const { app } = buildTestHarness();
    const fan = await signup(app, 'valfan@example.com', 'Validation Fan');

    // Invalid payloads
    for (const badBody of [
      {},
      { text: 123 },
      { text: '\uFE0F\u034F' }, // Invisible variation selector and grapheme joiner
      { text: 'A\u0081B' },
      { text: 'Unpaired surrogate \ud800' },
      { text: '' },
      { text: '    \n\t  ' },
      { text: '\u200B\uFEFF\u2060' }, // invisible-only
      { text: 'Hello\x00World' }, // control char
      { text: 'A'.repeat(301) },
      { text: '🏏'.repeat(301) },
      { text: 'Valid', clientMessageId: 'not-a-uuid' },
    ]) {
      await request(app)
        .post('/api/matches/demo/chat')
        .set('Authorization', `Bearer ${fan.token}`)
        .send(badBody)
        .expect(400);
    }

    // Valid: 300 multi-byte emojis (300 code points, >300 UTF-16 code units!)
    const maxEmojiText = '🏏'.repeat(300);
    const emojiRes = await request(app)
      .post('/api/matches/demo/chat')
      .set('Authorization', `Bearer ${fan.token}`)
      .send({ text: `  ${maxEmojiText}  ` })
      .expect(201);
    expect(emojiRes.body.message.text).toBe(maxEmojiText);

    // Valid Hindi + Hinglish + normalized blank lines
    const hindiRes = await request(app)
      .post('/api/matches/demo/chat')
      .set('Authorization', `Bearer ${fan.token}`)
      .send({ text: '  क्या छक्का था!\r\n\r\n\r\nKya shot hai bhai 🔥  ' })
      .expect(201);
    expect(hindiRes.body.message.text).toBe('क्या छक्का था!\n\nKya shot hai bhai 🔥');
  });

  it('persists independent chat_seq without touching matches.last_seq and paginates history safely', async () => {
    const { app } = buildTestHarness();
    const fan = await signup(app, 'histfan@example.com', 'History Fan');

    // Empty history for guest
    const emptyRes = await request(app).get('/api/matches/demo/chat').expect(200);
    expect(emptyRes.body).toEqual({
      matchId: 'demo',
      messages: [],
      latestChatSeq: 0,
      pagination: {
        hasOlder: false,
        hasNewer: false,
        oldestChatSeq: null,
        newestChatSeq: null,
      },
    });

    // Post 4 messages (leaves matches.last_seq at 0)
    for (let i = 1; i <= 4; i++) {
      await request(app)
        .post('/api/matches/demo/chat')
        .set('Authorization', `Bearer ${fan.token}`)
        .send({ text: `Msg ${i}` })
        .expect(201);
    }

    const matchSeqRes = await pool.query<{ last_seq: string }>(
      'SELECT last_seq FROM matches WHERE id = $1',
      ['demo'],
    );
    expect(Number(matchSeqRes.rows[0]?.last_seq)).toBe(0);

    // Latest 2 messages in ascending chatSeq order
    const latestRes = await request(app).get('/api/matches/demo/chat?limit=2').expect(200);
    expect(latestRes.body.latestChatSeq).toBe(4);
    expect(latestRes.body.messages.map((m: { chatSeq: number }) => m.chatSeq)).toEqual([3, 4]);
    expect(latestRes.body.pagination).toEqual({
      hasOlder: true,
      hasNewer: false,
      oldestChatSeq: 3,
      newestChatSeq: 4,
    });
    // No private fields exposed
    expect(latestRes.body.messages[0].author).toEqual({ id: fan.userId, name: 'History Fan' });

    // Older page using before=3
    const olderRes = await request(app).get('/api/matches/demo/chat?before=3&limit=2').expect(200);
    expect(olderRes.body.messages.map((m: { chatSeq: number }) => m.chatSeq)).toEqual([1, 2]);
    expect(olderRes.body.pagination).toEqual({
      hasOlder: false,
      hasNewer: true,
      oldestChatSeq: 1,
      newestChatSeq: 2,
    });

    // Catch-up pages using since=1&limit=2
    const since1 = await request(app).get('/api/matches/demo/chat?since=1&limit=2').expect(200);
    expect(since1.body.messages.map((m: { chatSeq: number }) => m.chatSeq)).toEqual([2, 3]);
    expect(since1.body.pagination).toEqual({
      hasOlder: true,
      hasNewer: true,
      oldestChatSeq: 2,
      newestChatSeq: 3,
    });

    // Invalid / conflicting / unknown match queries
    await request(app).get('/api/matches/demo/chat?before=3&since=1').expect(400);
    await request(app).get('/api/matches/demo/chat?limit=101').expect(400);
    await request(app).get('/api/matches/demo/chat?before=-1').expect(400);
    await request(app).get('/api/matches/unknown/chat').expect(404);
  });

  it('enforces rolling 5-per-10s rate limit across matches, concurrent bursts, and multiple instances without calling moderator on 429', async () => {
    // Seed a second match to verify cross-match rate-limit enforcement
    await pool.query(
      `INSERT INTO matches (id, team_a, team_b, match_format, venue, status)
       VALUES ('second', 'England', 'New Zealand', 'T20', 'Lords', 'scheduled')`,
    );

    const moderateSpy = vi.fn<ChatModerator['moderate']>(async () => ({ status: 'allowed' }));
    const { app: app1 } = buildTestHarness({ moderate: moderateSpy });
    const { app: app2 } = buildTestHarness({ moderate: moderateSpy });

    const fan1 = await signup(app1, 'rl1@example.com', 'Rate Limit Fan 1');
    const fan2 = await signup(app1, 'rl2@example.com', 'Rate Limit Fan 2');

    // Send 3 on demo via app1, 2 on second via app2 -> 5 total allowed
    for (let i = 1; i <= 3; i++) {
      await request(app1)
        .post('/api/matches/demo/chat')
        .set('Authorization', `Bearer ${fan1.token}`)
        .send({ text: `Demo ${i}` })
        .expect(201);
    }
    for (let i = 4; i <= 5; i++) {
      await request(app2)
        .post('/api/matches/second/chat')
        .set('Authorization', `Bearer ${fan1.token}`)
        .send({ text: `Second ${i}` })
        .expect(201);
    }

    // 6th attempt receives 429 with Retry-After and does NOT invoke moderator
    const blocked = await request(app1)
      .post('/api/matches/demo/chat')
      .set('Authorization', `Bearer ${fan1.token}`)
      .set('Origin', 'http://localhost:5173')
      .send({ text: 'Sixth!' })
      .expect(429);
    expect(blocked.body.error.code).toBe('CHAT_RATE_LIMITED');
    expect(Number(blocked.headers['retry-after'])).toBeGreaterThanOrEqual(1);
    expect(Number(blocked.headers['retry-after'])).toBeLessThanOrEqual(10);
    expect(blocked.headers['access-control-expose-headers']).toContain('Retry-After');
    expect(blocked.body.error.details.retryAfterSeconds).toBe(Number(blocked.headers['retry-after']));
    expect(moderateSpy).toHaveBeenCalledTimes(5);

    // Separate user remains unaffected
    await request(app1)
      .post('/api/matches/demo/chat')
      .set('Authorization', `Bearer ${fan2.token}`)
      .send({ text: 'Fan 2 independent' })
      .expect(201);

    // Backdate fan1's oldest attempt by 11 seconds -> capacity opens for 1 more attempt
    await pool.query(
      `UPDATE chat_rate_limit_state
       SET attempt_timestamps = ARRAY[
         attempt_timestamps[1] - INTERVAL '11 seconds',
         attempt_timestamps[2],
         attempt_timestamps[3],
         attempt_timestamps[4],
         attempt_timestamps[5]
       ]
       WHERE user_id = $1`,
      [fan1.userId],
    );
    await request(app1)
      .post('/api/matches/demo/chat')
      .set('Authorization', `Bearer ${fan1.token}`)
      .send({ text: 'Recovered slot' })
      .expect(201);

    // 20 concurrent requests from a fresh user admit at most 5 attempts
    const fan3 = await signup(app1, 'burst@example.com', 'Burst Fan');
    const burst = await Promise.all(
      Array.from({ length: 20 }, (_, idx) =>
        request(idx % 2 ? app1 : app2)
          .post('/api/matches/demo/chat')
          .set('Authorization', `Bearer ${fan3.token}`)
          .send({ text: `Burst ${idx}` }),
      ),
    );
    expect(burst.filter((r) => r.status === 201)).toHaveLength(5);
    expect(burst.filter((r) => r.status === 429)).toHaveLength(15);
  });

  it('handles blocked (422), default unavailable (503), and throwing moderators without storing rows or emitting events', async () => {
    // 1. Default runtime app without injected moderator fails safely with 503
    const defaultApp = createApp({ config: createTestConfig(), pool, logger });
    const fan = await signup(defaultApp, 'mod@example.com', 'Mod Fan');
    const unavailRes = await request(defaultApp)
      .post('/api/matches/demo/chat')
      .set('Authorization', `Bearer ${fan.token}`)
      .send({ text: 'Hello' })
      .expect(503);
    expect(unavailRes.body.error.code).toBe('CHAT_MODERATION_UNAVAILABLE');

    // 2. Blocked moderator returns 422 and emits nothing
    const { app: blockedApp, chatService: blockedSvc } = buildTestHarness({
      async moderate() {
        return { status: 'blocked', category: 'harassment' };
      },
    });
    const events: CommittedChatEvent[] = [];
    blockedSvc.onMessageCommitted((e) => {
      events.push(e);
    });

    const blockedRes = await request(blockedApp)
      .post('/api/matches/demo/chat')
      .set('Authorization', `Bearer ${fan.token}`)
      .send({ text: 'Abusive text' })
      .expect(422);
    expect(blockedRes.body.error.code).toBe('CHAT_MESSAGE_BLOCKED');

    // 3. Throwing moderator maps safely to 503
    const { app: throwApp } = buildTestHarness({
      async moderate() {
        throw new Error('upstream timeout');
      },
    });
    await request(throwApp)
      .post('/api/matches/demo/chat')
      .set('Authorization', `Bearer ${fan.token}`)
      .send({ text: 'Hello again' })
      .expect(503);

    expect(events).toHaveLength(0);
    const dbCount = await pool.query('SELECT COUNT(*)::int AS c FROM chat_messages');
    expect(dbCount.rows[0]?.c).toBe(0);
  });

  it('supports clientMessageId idempotency, conflict detection, user scoping, and rollback recovery', async () => {
    const { app, chatService } = buildTestHarness();
    const fanA = await signup(app, 'idema@example.com', 'Idem A');
    const fanB = await signup(app, 'idemb@example.com', 'Idem B');

    const committed: CommittedChatEvent[] = [];
    chatService.onMessageCommitted((e) => {
      committed.push(e);
    });

    const cid = crypto.randomUUID();
    const first = await request(app)
      .post('/api/matches/demo/chat')
      .set('Authorization', `Bearer ${fanA.token}`)
      .send({ text: 'What a yorker!', clientMessageId: cid })
      .expect(201);

    // Retry with same ID and same text -> 200 replay, same chatSeq, no second event
    const replay = await request(app)
      .post('/api/matches/demo/chat')
      .set('Authorization', `Bearer ${fanA.token}`)
      .send({ text: '  What a yorker!  ', clientMessageId: cid })
      .expect(200);
    expect(replay.body.message.id).toBe(first.body.message.id);
    expect(replay.body.message.chatSeq).toBe(first.body.message.chatSeq);
    expect(committed).toHaveLength(1);

    // Same ID with different text -> 409 conflict
    const conflict = await request(app)
      .post('/api/matches/demo/chat')
      .set('Authorization', `Bearer ${fanA.token}`)
      .send({ text: 'Different text', clientMessageId: cid })
      .expect(409);
    expect(conflict.body.error.code).toBe('CHAT_IDEMPOTENCY_CONFLICT');

    // Different user with same UUID -> allowed independently
    const otherUser = await request(app)
      .post('/api/matches/demo/chat')
      .set('Authorization', `Bearer ${fanB.token}`)
      .send({ text: 'Fan B message', clientMessageId: cid })
      .expect(201);
    expect(otherUser.body.message.id).not.toBe(first.body.message.id);
    expect(committed).toHaveLength(2);

    // Forced insert commit failure rolls back chat_seq cleanly and emits no event
    let shouldFail = true;
    const { app: failApp, chatService: failSvc } = buildTestHarness(undefined, async () => {
      if (shouldFail) {
        shouldFail = false;
        throw new Error('simulated commit failure');
      }
    });
    const failEvents: CommittedChatEvent[] = [];
    failSvc.onMessageCommitted((e) => {
      failEvents.push(e);
    });

    await request(failApp)
      .post('/api/matches/demo/chat')
      .set('Authorization', `Bearer ${fanA.token}`)
      .send({ text: 'Will fail before commit' })
      .expect(500);
    expect(failEvents).toHaveLength(0);

    // Next valid message recovers sequence 3 without gap
    const recovered = await request(failApp)
      .post('/api/matches/demo/chat')
      .set('Authorization', `Bearer ${fanA.token}`)
      .send({ text: 'Recovered message' })
      .expect(201);
    expect(recovered.body.message.chatSeq).toBe(3);
    expect(failEvents).toHaveLength(1);
  });

  it('fails closed on malformed moderator decisions without publishing', async () => {
    const moderate = vi.fn<ChatModerator['moderate']>();
    const { app, chatService } = buildTestHarness({ moderate });
    const fan = await signup(app, 'invalidmod@example.com', 'Moderator Test');
    const listener = vi.fn();
    chatService.onMessageCommitted(listener);
    for (const decision of [{ status: 'unknown' }, {}, null]) {
      // Simulate responses outside the TypeScript contract at the provider boundary.
      moderate.mockResolvedValueOnce(decision as never);
      const res = await request(app).post('/api/matches/demo/chat')
        .set('Authorization', `Bearer ${fan.token}`).send({ text: 'Test message' }).expect(503);
      expect(res.body.error.code).toBe('CHAT_MODERATION_UNAVAILABLE');
    }
    expect(listener).not.toHaveBeenCalled();
    expect((await chatService.getHistory({ matchId: 'demo', limit: 10 })).messages).toEqual([]);
  });

  it('publishes one message for simultaneous retries and preserves the next chat sequence', async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    let arrivals = 0;
    const { app, chatService } = buildTestHarness({
      async moderate() {
        if (++arrivals === 3) release();
        await gate;
        return { status: 'allowed' };
      },
    });
    const fan = await signup(app, 'repeat@example.com', 'Repeat Fan');
    chatService.onMessageCommitted(() => { throw new Error('Subscriber failed'); });
    chatService.onMessageCommitted(async () => { throw new Error('Async subscriber failed'); });
    const listener = vi.fn();
    chatService.onMessageCommitted(listener);
    const clientMessageId = crypto.randomUUID();
    const post = (text: string, id?: string) => request(app).post('/api/matches/demo/chat')
      .set('Authorization', `Bearer ${fan.token}`).send({ text, clientMessageId: id });
    const responses = await Promise.all(Array.from({ length: 3 }, () => post('Six!', clientMessageId)));
    expect(responses.map(r => r.status).sort()).toEqual([200, 200, 201]);
    expect(new Set(responses.map(r => r.body.message.id)).size).toBe(1);
    expect(listener).toHaveBeenCalledTimes(1);
    expect((await post('Four!').expect(201)).body.message.chatSeq).toBe(2);
    await post('Dot ball').expect(201);
    await post('Six!', clientMessageId).expect(200);
    await post('Another').expect(429);
    expect(listener).toHaveBeenCalledTimes(3);
    expect(arrivals).toBe(5);
  });

  it('does not advertise deleted messages as a newer page', async () => {
    const { app, chatService } = buildTestHarness();
    const a = await signup(app, 'first@example.com', 'First Fan');
    const b = await signup(app, 'last@example.com', 'Last Fan');
    for (const fan of [a, b]) {
      await chatService.sendMessage({ matchId: 'demo', userId: fan.userId, text: 'Great shot!' });
    }
    await pool.query('DELETE FROM users WHERE id = $1', [b.userId]);
    const page = await chatService.getHistory({ matchId: 'demo', limit: 1, before: 3 });
    expect(page.messages.map(m => m.chatSeq)).toEqual([1]);
    expect(page.latestChatSeq).toBe(2);
    expect(page.pagination.hasNewer).toBe(false);
  });

  it('does not block cricket delivery commits while moderation is waiting', async () => {
    let releaseModeration!: () => void;
    const moderationGate = new Promise<void>((resolve) => {
      releaseModeration = resolve;
    });
    let moderationStarted!: () => void;
    const moderationEntered = new Promise<void>((resolve) => {
      moderationStarted = resolve;
    });

    const { app, simulatorService } = buildTestHarness({
      async moderate() {
        moderationStarted();
        await moderationGate;
        return { status: 'allowed' };
      },
    });
    const fan = await signup(app, 'nonblock@example.com', 'NonBlock Fan');

    const chatPromise = (async () =>
      request(app)
        .post('/api/matches/demo/chat')
        .set('Authorization', `Bearer ${fan.token}`)
        .send({ text: 'Waiting on AI...' }))();

    await moderationEntered;

    expect(pool.idleCount).toBe(pool.totalCount);
    // While chat moderation is paused, cricket simulator must advance without blocking
    const step = await simulatorService.advanceMatch('demo', { mode: 'manual' });
    expect(step.status).toBe('committed');

    // Message is not public yet
    const midHistory = await request(app).get('/api/matches/demo/chat').expect(200);
    expect(midHistory.body.messages).toHaveLength(0);

    // Release moderation -> chat message commits
    releaseModeration();
    const chatRes = await chatPromise;
    expect(chatRes.status).toBe(201);
    expect(chatRes.body.message.chatSeq).toBe(1);
  });
});
