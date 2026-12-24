import crypto from 'node:crypto';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import pino from 'pino';
import request from 'supertest';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { WebSocket } from 'ws';
import * as chatQueries from '../../src/modules/chat/chat.repository.js';
import { createApp } from '../../src/app.js';
import { createChatService, type ChatModerator } from '../../src/modules/chat/index.js';
import { createPredictionsService } from '../../src/modules/predictions/index.js';
import { createSimulatorService, type SimulatorService } from '../../src/modules/simulator/index.js';
import { createWsHub, type WsHub } from '../../src/modules/ws/index.js';
import { createTestConfig, createTestPool, prepareTestDatabase } from '../helpers.js';

interface ClientHandle {
  readonly ws: WebSocket;
  readonly frames: Array<Record<string, unknown>>;
  readonly waitForPredicate: (
    pred: (frames: Array<Record<string, unknown>>) => boolean,
    timeoutMs?: number,
  ) => Promise<Array<Record<string, unknown>>>;
}

function connectClient(url: string): Promise<ClientHandle> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url);
    const frames: Array<Record<string, unknown>> = [];
    const waiters: Array<{
      pred: (f: Array<Record<string, unknown>>) => boolean;
      resolve: () => void;
    }> = [];

    ws.on('message', (data) => {
      frames.push(JSON.parse(data.toString('utf8')) as Record<string, unknown>);
      for (let i = waiters.length - 1; i >= 0; i -= 1) {
        if (waiters[i]!.pred(frames)) {
          waiters.splice(i, 1)[0]!.resolve();
        }
      }
    });

    const handle: ClientHandle = {
      ws,
      frames,
      waitForPredicate: (pred, timeoutMs = 5_000) => {
        if (pred(frames)) return Promise.resolve([...frames]);
        return new Promise<Array<Record<string, unknown>>>((res, rej) => {
          const w = {
            pred,
            resolve: () => {
              clearTimeout(timer);
              res([...frames]);
            },
          };
          const timer = setTimeout(() => {
            const idx = waiters.indexOf(w);
            if (idx >= 0) waiters.splice(idx, 1);
            rej(new Error(`Timed out waiting for predicate (got ${frames.length} frames)`));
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

describe('Realtime WebSocket Fan Chat & Ordered Reconnect Recovery', () => {
  const pool = createTestPool();
  const logger = pino({ level: 'silent' });
  let simulatorService: SimulatorService;
  let server: http.Server;
  let wsHub: WsHub;
  let wsBaseUrl: string;
  let httpBaseUrl: string;
  let sockets: WebSocket[] = [];

  beforeEach(async () => {
    await prepareTestDatabase(pool);
    sockets = [];
  });

  afterEach(async () => {
    for (const s of sockets) {
      if (s.readyState === WebSocket.OPEN || s.readyState === WebSocket.CONNECTING) {
        s.terminate();
      }
    }
    sockets = [];
    if (wsHub) {
      await wsHub.stop();
    }
    if (server?.listening) {
      await new Promise<void>((r) => server.close(() => r()));
    }
  });

  afterAll(async () => {
    await pool.end();
  });

  async function startHarness(options?: {
    readonly moderator?: ChatModerator;
    readonly getBufferedAmount?: (ws: WebSocket) => number;
    readonly maxBufferedBytes?: number;
    readonly chatReplayBatchSize?: number;
    readonly reconcileIntervalMs?: number;
    readonly onChatReplayBatchSent?: (matchId: string, batchIndex: number) => void | Promise<void>;
    readonly beforeInsertCommitHook?: () => void | Promise<void>;
  }) {
    simulatorService = createSimulatorService({
      pool,
      logger,
      defaultSeed: 20261221,
      intervalMs: 2500,
      recoveryPolicy: 'fail',
    });
    const predictionsService = createPredictionsService(pool);
    const chatService = createChatService({
      pool,
      logger,
      moderator: options?.moderator ?? {
        async moderate(text) {
          if (text.toLowerCase().includes('abusive')) {
            return { status: 'blocked', category: 'harassment' };
          }
          return { status: 'allowed' };
        },
      },
      beforeInsertCommitHook: options?.beforeInsertCommitHook,
    });
    const app = createApp({
      config: createTestConfig({ simulatorEnabled: false }),
      pool,
      logger,
      simulatorService,
      predictionsService,
      chatService,
    });
    server = http.createServer(app);
    wsHub = createWsHub({
      pool,
      logger,
      server,
      simulatorService,
      chatService,
      options: {
        getBufferedAmount: options?.getBufferedAmount,
        maxBufferedBytes: options?.maxBufferedBytes,
        chatReplayBatchSize: options?.chatReplayBatchSize,
        reconcileIntervalMs: options?.reconcileIntervalMs ?? 5_000,
        onChatReplayBatchSent: options?.onChatReplayBatchSent,
      },
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    const port = (server.address() as AddressInfo).port;
    wsBaseUrl = `ws://127.0.0.1:${port}/ws`;
    httpBaseUrl = `http://127.0.0.1:${port}`;
    return { app, chatService };
  }

  async function signup(email: string, name: string) {
    const res = await request(httpBaseUrl).post('/api/auth/signup').send({
      email,
      password: 'Password123!',
      name,
    });
    expect(res.status).toBe(201);
    return { token: res.body.token as string, userId: res.body.user.id as string };
  }

  it('A. validates updates=chat, combined orders, URL-encoded commas, and chatSince strictly', async () => {
    await startHarness();

    for (const badQuery of [
      '?matchId=demo&updates=',
      '?matchId=demo&updates=unknown',
      '?matchId=demo&updates=chat,unknown',
      '?matchId=demo&updates=chat,chat',
      '?matchId=demo&updates=predictions,predictions',
      '?matchId=demo&updates=predictions,,chat',
      '?matchId=demo&updates=chat,',
      '?matchId=demo&updates=,chat',
      '?matchId=demo&updates=chat&updates=predictions',
      '?matchId=demo&chatSince=0',
      '?matchId=demo&updates=predictions&chatSince=0',
      '?matchId=demo&updates=chat&chatSince=-1',
      '?matchId=demo&updates=chat&chatSince=1.5',
      '?matchId=demo&updates=chat&chatSince=abc',
      '?matchId=demo&updates=chat&chatSince=0&chatSince=1',
    ]) {
      expect(await expectUpgradeStatus(`${wsBaseUrl}${badQuery}`)).toBe(400);
    }
    expect(await expectUpgradeStatus(`${wsBaseUrl}?matchId=unknown&updates=chat`)).toBe(404);

    for (const validQuery of [
      '?matchId=demo&updates=chat',
      '?matchId=demo&updates=predictions,chat',
      '?matchId=demo&updates=chat,predictions',
      '?matchId=demo&updates=predictions%2Cchat&chatSince=0',
    ]) {
      const c = await connectClient(`${wsBaseUrl}${validQuery}`);
      sockets.push(c.ws);
    }
  });

  it('B & C. delivers accepted chat post-commit across matches, isolates unsubscribed clients, and never emits blocked/429/retry', async () => {
    await startHarness();
    await pool.query(
      `INSERT INTO matches (id, team_a, team_b, match_format, venue, status)
       VALUES ('second', 'England', 'New Zealand', 'T20', 'Lords', 'scheduled')`,
    );

    const fan = await signup('wschat1@example.com', 'WS Chat Fan');

    const ballOnly = await connectClient(`${wsBaseUrl}?matchId=demo&since=0`);
    const predOnly = await connectClient(`${wsBaseUrl}?matchId=demo&since=0&updates=predictions`);
    const chatSub1 = await connectClient(`${wsBaseUrl}?matchId=demo&updates=chat`);
    const chatSub2 = await connectClient(`${wsBaseUrl}?matchId=demo&updates=chat`);
    const otherMatch = await connectClient(`${wsBaseUrl}?matchId=second&updates=chat`);
    sockets.push(ballOnly.ws, predOnly.ws, chatSub1.ws, chatSub2.ws, otherMatch.ws);

    const cid = crypto.randomUUID();
    const okRes = await request(httpBaseUrl)
      .post('/api/matches/demo/chat')
      .set('Authorization', `Bearer ${fan.token}`)
      .send({ text: '  What a shot!  ', clientMessageId: cid })
      .expect(201);

    // Blocked message (422) and completed idempotent retry (200) must emit ZERO new WS frames
    await request(httpBaseUrl)
      .post('/api/matches/demo/chat')
      .set('Authorization', `Bearer ${fan.token}`)
      .send({ text: 'This is abusive text' })
      .expect(422);
    await request(httpBaseUrl)
      .post('/api/matches/demo/chat')
      .set('Authorization', `Bearer ${fan.token}`)
      .send({ text: 'What a shot!', clientMessageId: cid })
      .expect(200);

    const f1 = await chatSub1.waitForPredicate((f) => f.length >= 1);
    const f2 = await chatSub2.waitForPredicate((f) => f.length >= 1);

    expect(f1).toHaveLength(1);
    expect(f2).toHaveLength(1);
    expect(f1[0]).toEqual({
      type: 'chat_message',
      matchId: 'demo',
      chatSeq: 1,
      message: okRes.body.message,
    });
    expect(f1[0]).toEqual(f2[0]);

    // Give unsubscribed/other-match sockets a brief moment to verify silence
    await new Promise((r) => setTimeout(r, 120));
    expect(ballOnly.frames).toHaveLength(0);
    expect(predOnly.frames).toHaveLength(0);
    expect(otherMatch.frames).toHaveLength(0);
  });

  it('D. isolates uncommitted transactions and rolls back cleanly without emitting chat frames', async () => {
    let pauseCommit = true;
    let shouldThrow = false;
    let enteredCommit!: () => void;
    let releaseCommit!: () => void;
    const commitEntered = new Promise<void>((r) => {
      enteredCommit = r;
    });
    const commitGate = new Promise<void>((r) => {
      releaseCommit = r;
    });

    await startHarness({
      beforeInsertCommitHook: async () => {
        if (shouldThrow) {
          throw new Error('Simulated DB failure before commit');
        }
        if (pauseCommit) {
          enteredCommit();
          await commitGate;
        }
      },
    });

    const fan = await signup('txchat@example.com', 'TX Chat');
    const sub = await connectClient(`${wsBaseUrl}?matchId=demo&updates=chat`);
    sockets.push(sub.ws);

    const postPromise = (async () =>
      request(httpBaseUrl)
        .post('/api/matches/demo/chat')
        .set('Authorization', `Bearer ${fan.token}`)
        .send({ text: 'Paused before commit' }))();

    await commitEntered;

    try {
      // While paused before COMMIT: REST GET does not expose it and WS emits nothing.
      const midHist = await request(httpBaseUrl).get('/api/matches/demo/chat').expect(200);
      expect(midHist.body.messages).toHaveLength(0);
      expect(sub.frames.filter((f) => f.type === 'chat_message')).toHaveLength(0);
    } finally {
      pauseCommit = false;
      releaseCommit();
    }

    // Release commit -> chat frame arrives
    const res = await postPromise;
    expect(res.status).toBe(201);
    const afterFrames = await sub.waitForPredicate((f) => f.some((x) => x.type === 'chat_message'));
    const firstChat = afterFrames.find((f) => f.type === 'chat_message');
    expect(firstChat?.chatSeq).toBe(1);

    // Ball simulation continues normally on the same connection
    const ballStep = await simulatorService.advanceMatch('demo', { mode: 'manual' });
    expect(ballStep.status).toBe('committed');
    await sub.waitForPredicate((f) => f.some((x) => x.type === 'ball'));

    // Rollback before commit: emits no chat frame and does not advance sequence
    shouldThrow = true;
    const failedRes = await request(httpBaseUrl)
      .post('/api/matches/demo/chat')
      .set('Authorization', `Bearer ${fan.token}`)
      .send({ text: 'Rolled back message' });
    expect(failedRes.status).toBe(500);
    shouldThrow = false;

    await new Promise((r) => setTimeout(r, 100));
    expect(sub.frames.filter((f) => f.type === 'chat_message')).toHaveLength(1);

    const nextRes = await request(httpBaseUrl)
      .post('/api/matches/demo/chat')
      .set('Authorization', `Bearer ${fan.token}`)
      .send({ text: 'Committed after rollback' })
      .expect(201);
    expect(nextRes.body.message.chatSeq).toBe(2);

    const finalFrames = await sub.waitForPredicate(
      (f) => f.filter((x) => x.type === 'chat_message').length === 2,
    );
    expect(finalFrames.filter((f) => f.type === 'chat_message').map((f) => f.chatSeq)).toEqual([1, 2]);
  });

  it('E & F. handles chatSince=0 replay, deleted-message sequence gaps, and chat_reset without closing cricket connection', async () => {
    await startHarness({ chatReplayBatchSize: 2 });
    const fan1 = await signup('gap1@example.com', 'Gap Fan 1');
    const fan2 = await signup('gap2@example.com', 'Gap Fan 2');

    // Create messages 1, 2, 3, 4, 5 where 2 and 4 belong to fan2
    await request(httpBaseUrl).post('/api/matches/demo/chat').set('Authorization', `Bearer ${fan1.token}`).send({ text: 'M1' }).expect(201);
    await request(httpBaseUrl).post('/api/matches/demo/chat').set('Authorization', `Bearer ${fan2.token}`).send({ text: 'M2' }).expect(201);
    await request(httpBaseUrl).post('/api/matches/demo/chat').set('Authorization', `Bearer ${fan1.token}`).send({ text: 'M3' }).expect(201);
    await request(httpBaseUrl).post('/api/matches/demo/chat').set('Authorization', `Bearer ${fan2.token}`).send({ text: 'M4' }).expect(201);
    await request(httpBaseUrl).post('/api/matches/demo/chat').set('Authorization', `Bearer ${fan1.token}`).send({ text: 'M5' }).expect(201);

    // Deleting fan2 cascades and removes chat_seq 2 and 4 (leaving [1, 3, 5] with highWater=5)
    await pool.query('DELETE FROM users WHERE id = $1', [fan2.userId]);

    const gapClient = await connectClient(`${wsBaseUrl}?matchId=demo&updates=chat&chatSince=1`);
    sockets.push(gapClient.ws);

    const gapFrames = await gapClient.waitForPredicate((f) => f.length >= 2);
    expect(gapFrames.map((f) => f.chatSeq)).toEqual([3, 5]);

    // Subsequent live message 6 still arrives cleanly after gap replay
    await request(httpBaseUrl).post('/api/matches/demo/chat').set('Authorization', `Bearer ${fan1.token}`).send({ text: 'M6' }).expect(201);
    const withM6 = await gapClient.waitForPredicate((f) => f.length >= 3);
    expect(withM6.map((f) => f.chatSeq)).toEqual([3, 5, 6]);

    // Future chatSince=500 sends chat_reset WITHOUT closing the healthy cricket connection
    const resetClient = await connectClient(`${wsBaseUrl}?matchId=demo&since=0&updates=chat&chatSince=500`);
    sockets.push(resetClient.ws);
    const resetFrames = await resetClient.waitForPredicate((f) => f.some((x) => x.type === 'chat_reset'));
    expect(resetFrames[0]).toEqual({
      type: 'chat_reset',
      matchId: 'demo',
      reason: 'CURSOR_AHEAD',
      latestChatSeq: 6,
    });

    // Cricket ball and new chat message 7 still arrive on the same socket
    await simulatorService.advanceMatch('demo', { mode: 'manual' });
    await request(httpBaseUrl).post('/api/matches/demo/chat').set('Authorization', `Bearer ${fan1.token}`).send({ text: 'M7' }).expect(201);
    const combinedAfterReset = await resetClient.waitForPredicate(
      (f) => f.some((x) => x.type === 'ball') && f.some((x) => x.type === 'chat_message' && x.chatSeq === 7),
    );
    expect(combinedAfterReset.some((x) => x.type === 'ball')).toBe(true);
  });

  it('G. orders messages committed during chat replay and repairs missed notifications via reconciliation', async () => {
    let injectedDuringReplay = false;
    let fanToken = '';

    await startHarness({
      chatReplayBatchSize: 2,
      reconcileIntervalMs: 120,
      onChatReplayBatchSent: async (_matchId, batchIndex) => {
        if (batchIndex === 1 && !injectedDuringReplay) {
          injectedDuringReplay = true;
          await request(httpBaseUrl)
            .post('/api/matches/demo/chat')
            .set('Authorization', `Bearer ${fanToken}`)
            .send({ text: 'During replay M4' })
            .expect(201);
        }
      },
    });

    const fan = await signup('racechat@example.com', 'Race Chat');
    fanToken = fan.token;

    for (const t of ['M1', 'M2', 'M3']) {
      await request(httpBaseUrl).post('/api/matches/demo/chat').set('Authorization', `Bearer ${fan.token}`).send({ text: t }).expect(201);
    }

    const replayClient = await connectClient(`${wsBaseUrl}?matchId=demo&updates=chat&chatSince=0`);
    sockets.push(replayClient.ws);

    const replayFrames = await replayClient.waitForPredicate((f) => f.length >= 4);
    expect(replayFrames.map((f) => f.chatSeq)).toEqual([1, 2, 3, 4]);

    expect(replayFrames.map((f) => f.replay === true)).toEqual([true, true, true, false]);

    // Independent ChatService instance (not wired to wsHub) writes M5 -> repaired by reconciliation timer
    const isolatedChatService = createChatService({
      pool,
      logger,
      moderator: { async moderate() { return { status: 'allowed' }; } },
    });
    await isolatedChatService.sendMessage({ matchId: 'demo', userId: fan.userId, text: 'Missed notify M5' });

    const repaired = await replayClient.waitForPredicate((f) => f.length >= 5);
    expect(repaired.map((f) => f.chatSeq)).toEqual([1, 2, 3, 4, 5]);
  });

  it('recovers a message committed between live-edge lookup and subscriber registration', async () => {
    const { chatService } = await startHarness({ reconcileIntervalMs: 30_000 });
    const { userId } = await signup('edge@example.com', 'Edge Fan');
    const send = (text: string) => chatService.sendMessage({ matchId: 'demo', userId, text });
    await send('Before registration');
    const read = chatQueries.getChatHighWaterSeq;
    const lookup = vi.spyOn(chatQueries, 'getChatHighWaterSeq').mockImplementationOnce(async (db, id) => {
      const edge = await read(db, id);
      await send('During registration');
      return edge;
    });
    try {
      const client = await connectClient(`${wsBaseUrl}?matchId=demo&updates=chat`);
      sockets.push(client.ws);
      const frames = await client.waitForPredicate(f => f.length > 0, 1000);
      expect(frames.map(frame => frame.chatSeq)).toEqual([2]);
    } finally {
      lookup.mockRestore();
    }
  });

  it('waits for enough room for the next replay frame without disconnecting', async () => {
    let reads = 0;
    const { chatService } = await startHarness({
      maxBufferedBytes: 1024,
      getBufferedAmount: () => ++reads <= 3 ? 950 : 0,
    });
    const { userId } = await signup('drain@example.com', 'Drain Fan');
    await chatService.sendMessage({ matchId: 'demo', userId, text: 'What a catch!' });
    const client = await connectClient(`${wsBaseUrl}?matchId=demo&updates=chat&chatSince=0`);
    sockets.push(client.ws);
    await client.waitForPredicate(f => f.some(x => x.chatSeq === 1), 1500);
    expect(client.ws.readyState).toBe(WebSocket.OPEN);
  });

  it('keeps cricket live on the same socket during a 2,000-message replay', async () => {
    let resume!: () => void;
    const pause = new Promise<void>(resolve => { resume = resolve; });
    const { chatService } = await startHarness({
      chatReplayBatchSize: 100,
      onChatReplayBatchSent: async (_, batch) => { if (batch === 5) await pause; },
    });
    const { userId } = await signup('backlog@example.com', 'Backlog Fan');
    await pool.query("INSERT INTO match_chat_state VALUES ('demo', 2000)");
    await pool.query(`INSERT INTO chat_messages (match_id, chat_seq, user_id, text)
      SELECT 'demo', n, $1, 'Message ' || n FROM generate_series(1, 2000) AS n`, [userId]);
    const steady = await connectClient(`${wsBaseUrl}?matchId=demo&updates=chat`);
    sockets.push(steady.ws);
    const replay = await connectClient(`${wsBaseUrl}?matchId=demo&updates=chat&chatSince=0`);
    sockets.push(replay.ws);
    try {
      await replay.waitForPredicate(f => f.length >= 500);
      expect(pool.idleCount).toBe(pool.totalCount);
      await simulatorService.advanceMatch('demo', { mode: 'manual' });
      await Promise.all([steady, replay].map(c =>
        c.waitForPredicate(frames => frames.some(f => f.type === 'ball' && f.seq === 1), 1000)));
      await Promise.all(Array.from({ length: 5 }, (_, i) =>
        chatService.sendMessage({ matchId: 'demo', userId, text: 'New ' + i })));
      await steady.waitForPredicate(f => f.some(x => x.chatSeq === 2005));
      expect(steady.frames.filter(x => x.type === 'chat_message').map(x => x.chatSeq))
        .toEqual([2001, 2002, 2003, 2004, 2005]);
      expect(replay.frames).toHaveLength(501);
    } finally {
      resume();
    }
    await replay.waitForPredicate(f => f.at(-1)?.chatSeq === 2005);
    expect(replay.frames.filter(x => x.type === 'chat_message').map(x => x.chatSeq))
      .toEqual(Array.from({ length: 2005 }, (_, i) => i + 1));
  });

  it('keeps blocked, unavailable and rate-limited messages out of replay and live chat', async () => {
    await startHarness({ moderator: { async moderate(text) {
      if (text === 'outage') return { status: 'unavailable' };
      return { status: text === 'blocked' ? 'blocked' : 'allowed' };
    } } });
    const fan = await signup('privacy@example.com', 'Privacy Fan');
    const client = await connectClient(`${wsBaseUrl}?matchId=demo&updates=chat`);
    sockets.push(client.ws);
    const post = (text: string) => request(httpBaseUrl).post('/api/matches/demo/chat')
      .set('Authorization', `Bearer ${fan.token}`).send({ text });
    await post('outage').expect(503);
    await post('blocked').expect(422);
    for (const text of ['one', 'two', 'three']) await post(text).expect(201);
    await post('limited').expect(429);
    const replay = await connectClient(`${wsBaseUrl}?matchId=demo&updates=chat&chatSince=0`);
    sockets.push(replay.ws);
    for (const c of [client, replay]) {
      const frames = await c.waitForPredicate(f => f.length >= 3);
      expect(frames.map(f => f.chatSeq)).toEqual([1, 2, 3]);
      expect(frames.map(f => (f.message as { text: string }).text)).toEqual(['one', 'two', 'three']);
    }
  });

  it('Section 24: Combined Ball, Prediction, and Chat end-to-end reconnect integration', async () => {
    await startHarness();
    const fan = await signup('combined@example.com', 'Combined Fan');

    const clientA = await connectClient(`${wsBaseUrl}?matchId=demo&since=0`);
    const clientB = await connectClient(`${wsBaseUrl}?matchId=demo&since=0&updates=predictions`);
    const clientC = await connectClient(`${wsBaseUrl}?matchId=demo&since=0&updates=chat&chatSince=0`);
    let clientD = await connectClient(
      `${wsBaseUrl}?matchId=demo&since=0&updates=predictions,chat&chatSince=0`,
    );
    sockets.push(clientA.ws, clientB.ws, clientC.ws, clientD.ws);

    // 1. Advance 1 delivery & submit Over 1 prediction + chat (accepted & blocked)
    await simulatorService.advanceMatch('demo', { mode: 'manual' });
    await request(httpBaseUrl)
      .post('/api/matches/demo/predictions')
      .set('Authorization', `Bearer ${fan.token}`)
      .send({ innings: 1, over: 1, bucket: '6-10' })
      .expect(201);
    await request(httpBaseUrl)
      .post('/api/matches/demo/chat')
      .set('Authorization', `Bearer ${fan.token}`)
      .send({ text: 'Chat 1' })
      .expect(201);
    await request(httpBaseUrl)
      .post('/api/matches/demo/chat')
      .set('Authorization', `Bearer ${fan.token}`)
      .send({ text: 'Abusive blocked chat' })
      .expect(422);

    await clientD.waitForPredicate(
      (f) => f.some((x) => x.type === 'ball' && x.seq === 1) && f.some((x) => x.type === 'chat_message' && x.chatSeq === 1),
    );

    // 2. Disconnect Client D, advance rest of Over 0 + into Over 1, and send Chat 2 & Chat 3
    const lastBallD = 1;
    const lastChatD = 1;
    clientD.ws.close();

    let totalBalls = 1;
    for (let i = 0; i < 15; i++) {
      const step = await simulatorService.advanceMatch('demo', { mode: 'manual' });
      if (step.status === 'committed') {
        totalBalls = step.latestSeq;
        if (step.events.some((e) => e.type === 'over_completed' && e.overNumber === 1)) break;
      }
    }

    await request(httpBaseUrl)
      .post('/api/matches/demo/chat')
      .set('Authorization', `Bearer ${fan.token}`)
      .send({ text: 'Chat 2' })
      .expect(201);
    await request(httpBaseUrl)
      .post('/api/matches/demo/chat')
      .set('Authorization', `Bearer ${fan.token}`)
      .send({ text: 'Chat 3' })
      .expect(201);

    // 3. Reconnect Client D with both independent cursors
    clientD = await connectClient(
      `${wsBaseUrl}?matchId=demo&since=${lastBallD}&updates=predictions,chat&chatSince=${lastChatD}`,
    );
    sockets.push(clientD.ws);

    const dFrames = await clientD.waitForPredicate(
      (f) =>
        f.filter((x) => x.type === 'ball').length === totalBalls - lastBallD &&
        f.filter((x) => x.type === 'chat_message').length === 2,
    );

    expect(dFrames.filter((x) => x.type === 'ball').map((x) => x.seq)).toEqual(
      Array.from({ length: totalBalls - lastBallD }, (_, idx) => lastBallD + 1 + idx),
    );
    expect(dFrames.filter((x) => x.type === 'chat_message').map((x) => x.chatSeq)).toEqual([2, 3]);

    expect(dFrames.filter((x) => x.type === 'chat_message').map((x) => x.replay)).toEqual([true, true]);

    // Verify Client A (ball-only), Client B (ball+pred), Client C (ball+chat)
    const aFrames = await clientA.waitForPredicate((f) => f.length >= totalBalls);
    expect(aFrames.every((x) => x.type === 'ball')).toBe(true);

    const bFrames = await clientB.waitForPredicate(
      (f) =>
        f.filter((x) => x.type === 'ball').length >= totalBalls &&
        f.some((x) => x.type === 'predictions_updated'),
    );
    expect(bFrames.some((x) => x.type === 'chat_message')).toBe(false);

    const cFrames = await clientC.waitForPredicate(
      (f) =>
        f.filter((x) => x.type === 'ball').length >= totalBalls &&
        f.filter((x) => x.type === 'chat_message').length === 3,
    );
    expect(cFrames.some((x) => x.replay === true)).toBe(false);
    expect(cFrames.some((x) => x.type === 'predictions_updated')).toBe(false);
  });
});
