import pino from 'pino';
import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../src/app.js';
import {
  buildWicketPushPayload,
  createPushWorker,
  enqueueWicketPushJobsInTx,
  hashPushEndpoint,
  isSupportedPushEndpoint,
  type PushSender,
} from '../../src/modules/push/index.js';
import { createSimulatorService } from '../../src/modules/simulator/index.js';
import { createTestConfig, createTestPool, prepareTestDatabase } from '../helpers.js';

const VALID_VAPID_PUBLIC = 'BEl62iUYgUivxIkv69yViEuiBIa-Ib9-SkvMeAtA3LFgDzkrxZJjSgSnfckjBJuBkr3qBUYIHBQFLXYp5Nksh8';
const VALID_P256DH = 'BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8QcYP7Dk';
const VALID_AUTH = 'tBHItJI5svbpez7KI4CCXg';

function makeEndpoint(suffix: string): string {
  return `https://fcm.googleapis.com/fcm/send/${suffix}`;
}

describe('Opt-in Wicket Push Notifications (Session 6.6)', () => {
  const pool = createTestPool();
  const logger = pino({ level: 'silent' });

  beforeEach(async () => {
    await prepareTestDatabase(pool);
  });

  afterAll(async () => {
    await pool.end();
  });

  function buildApp(overrides: Partial<ReturnType<typeof createTestConfig>> = {}) {
    return createApp({
      config: createTestConfig({
        pushNotificationsEnabled: true,
        pushVapidPublicKey: VALID_VAPID_PUBLIC,
        pushMaxSubscriptionsPerUser: 3,
        ...overrides,
      }),
      pool,
      logger,
    });
  }

  async function signup(app: ReturnType<typeof createApp>, email: string, name: string) {
    const res = await request(app).post('/api/auth/signup').send({
      email,
      password: 'Password123!',
      name,
    });
    expect(res.status).toBe(201);
    return res.body as { token: string; user: { id: string; email: string; name: string } };
  }

  it('enforces HTTPS and supported Web Push provider endpoints (SSRF protection)', () => {
    expect(isSupportedPushEndpoint('https://fcm.googleapis.com/fcm/send/abc')).toBe(true);
    expect(isSupportedPushEndpoint('https://updates.push.services.mozilla.com/wpush/v2/xyz')).toBe(true);
    expect(isSupportedPushEndpoint('https://web.push.apple.com/QAbc')).toBe(true);

    expect(isSupportedPushEndpoint('http://fcm.googleapis.com/fcm/send/abc')).toBe(false);
    expect(isSupportedPushEndpoint('https://localhost/push')).toBe(false);
    expect(isSupportedPushEndpoint('https://127.0.0.1/push')).toBe(false);
    expect(isSupportedPushEndpoint('https://169.254.169.254/latest/meta-data')).toBe(false);
    expect(isSupportedPushEndpoint('https://10.0.0.1/push')).toBe(false);
    expect(isSupportedPushEndpoint('https://evil.example.com/steal')).toBe(false);
    expect(isSupportedPushEndpoint('https://user:pass@fcm.googleapis.com/fcm/send/abc')).toBe(false);
  });

  it('enforces authentication, server-disabled status, ownership, idempotency, and device limits', async () => {
    const disabledApp = buildApp({ pushNotificationsEnabled: false, pushVapidPublicKey: undefined });
    const guestStatus = await request(disabledApp).get('/api/matches/demo/push-subscriptions');
    expect(guestStatus.status).toBe(200);
    expect(guestStatus.body).toEqual({
      serverEnabled: false,
      vapidPublicKey: null,
      authenticated: false,
      subscribed: false,
      subscriptionCount: 0,
    });

    const app = buildApp();
    const unauthPost = await request(app).post('/api/matches/demo/push-subscriptions').send({
      endpoint: makeEndpoint('device-1'),
      keys: { p256dh: VALID_P256DH, auth: VALID_AUTH },
    });
    expect(unauthPost.status).toBe(401);

    const fanA = await signup(app, 'fana@example.com', 'Fan A');
    const fanB = await signup(app, 'fanb@example.com', 'Fan B');

    // Disabled server rejects registration with 503
    const disabledPost = await request(disabledApp)
      .post('/api/matches/demo/push-subscriptions')
      .set('Authorization', `Bearer ${fanA.token}`)
      .send({
        endpoint: makeEndpoint('device-1'),
        keys: { p256dh: VALID_P256DH, auth: VALID_AUTH },
      });
    expect(disabledPost.status).toBe(503);

    // Register & idempotent duplicate registration for Fan A
    for (let i = 0; i < 2; i += 1) {
      const reg = await request(app)
        .post('/api/matches/demo/push-subscriptions')
        .set('Authorization', `Bearer ${fanA.token}`)
        .send({
          endpoint: makeEndpoint('device-1'),
          keys: { p256dh: VALID_P256DH, auth: VALID_AUTH },
        });
      expect(reg.status).toBe(200);
      expect(reg.body).toEqual({ subscribed: true, subscriptionCount: 1 });
    }

    // Status with endpointHash matches only Fan A, not Fan B
    const hash1 = hashPushEndpoint(makeEndpoint('device-1'));
    const statusA = await request(app)
      .get(`/api/matches/demo/push-subscriptions?endpointHash=${hash1}`)
      .set('Authorization', `Bearer ${fanA.token}`);
    expect(statusA.status).toBe(200);
    expect(statusA.body.subscribed).toBe(true);
    expect(JSON.stringify(statusA.body)).not.toContain('fcm.googleapis.com');

    const statusB = await request(app)
      .get(`/api/matches/demo/push-subscriptions?endpointHash=${hash1}`)
      .set('Authorization', `Bearer ${fanB.token}`);
    expect(statusB.status).toBe(200);
    expect(statusB.body.subscribed).toBe(false);

    // Fan B cannot revoke Fan A's subscription
    const revokeB = await request(app)
      .delete('/api/matches/demo/push-subscriptions')
      .set('Authorization', `Bearer ${fanB.token}`)
      .send({ endpoint: makeEndpoint('device-1') });
    expect(revokeB.status).toBe(200);
    expect(revokeB.body.removed).toBe(false);

    // Bounded device quota (max 3)
    for (const suffix of ['device-2', 'device-3']) {
      const r = await request(app)
        .post('/api/matches/demo/push-subscriptions')
        .set('Authorization', `Bearer ${fanA.token}`)
        .send({
          endpoint: makeEndpoint(suffix),
          keys: { p256dh: VALID_P256DH, auth: VALID_AUTH },
        });
      expect(r.status).toBe(200);
    }
    const overLimit = await request(app)
      .post('/api/matches/demo/push-subscriptions')
      .set('Authorization', `Bearer ${fanA.token}`)
      .send({
        endpoint: makeEndpoint('device-4'),
        keys: { p256dh: VALID_P256DH, auth: VALID_AUTH },
      });
    expect(overLimit.status).toBe(422);

    // Revoking device-1 leaves device-2 and device-3 intact
    const revokeA = await request(app)
      .delete('/api/matches/demo/push-subscriptions')
      .set('Authorization', `Bearer ${fanA.token}`)
      .send({ endpoint: makeEndpoint('device-1') });
    expect(revokeA.status).toBe(200);
    expect(revokeA.body).toEqual({ removed: true, subscribed: false, subscriptionCount: 2 });
  });

  it('enqueues outbox jobs only on committed wickets (never on rollback) and keeps simulator latency independent of a delayed sender', async () => {
    const app = buildApp();
    const fan = await signup(app, 'fan-sim@example.com', 'Fan Sim');
    await request(app)
      .post('/api/matches/demo/push-subscriptions')
      .set('Authorization', `Bearer ${fan.token}`)
      .send({
        endpoint: makeEndpoint('sim-device'),
        keys: { p256dh: VALID_P256DH, auth: VALID_AUTH },
      });

    const simulator = createSimulatorService({
      pool,
      logger,
      defaultSeed: 20261221,
      intervalMs: 2500,
      recoveryPolicy: 'fail',
      pushNotificationsEnabled: true,
    });

    // Advance until a wicket occurs, and also test a forced rollback
    let wicketSeq: number | null = null;
    for (let i = 0; i < 60; i += 1) {
      const res = await simulator.advanceMatch('demo', { mode: 'manual' });
      if (res.status === 'committed' && res.ball.isWicket) {
        wicketSeq = res.ball.seq;
        break;
      }
    }
    expect(wicketSeq).not.toBeNull();

    // Verify rolled-back delivery produces 0 outbox rows
    await expect(
      simulator.advanceMatch('demo', {
        mode: 'manual',
        beforeCommitHook: async () => {
          throw new Error('simulated rollback');
        },
      }),
    ).rejects.toThrow('simulated rollback');

    const jobsRes = await pool.query<{ ball_seq: string | number; status: string }>(
      `SELECT ball_seq, status FROM push_outbox_jobs ORDER BY ball_seq ASC`,
    );
    expect(jobsRes.rows.map((r) => Number(r.ball_seq))).toEqual([wicketSeq]);

    // Verify delayed sender does not block advanceMatch
    const slowSender: PushSender = {
      isConfigured: true,
      async send() {
        await new Promise((r) => setTimeout(r, 400));
        return { ok: true };
      },
    };
    const worker = createPushWorker({
      pool,
      logger,
      sender: slowSender,
      enabled: true,
      pollMs: 500,
    });
    worker.start();
    const startMs = performance.now();
    const nextBall = await simulator.advanceMatch('demo', { mode: 'manual' });
    const simElapsedMs = performance.now() - startMs;
    expect(nextBall.status).toBe('committed');
    expect(simElapsedMs).toBeLessThan(250);

    // Wait for worker to deliver the queued wicket
    await new Promise((r) => setTimeout(r, 600));
    const status = await worker.getStatus();
    expect(status.sentCount).toBe(1);
    expect(status.pendingCount).toBe(0);
    await worker.stop();
  });

  it('prevents duplicate delivery across two competing workers, cleans up 410 expired subscriptions, and retries transient errors', async () => {
    const app = buildApp();
    const fan1 = await signup(app, 'w1@example.com', 'Worker Fan 1');
    const fan2 = await signup(app, 'w2@example.com', 'Worker Fan 2');

    await request(app)
      .post('/api/matches/demo/push-subscriptions')
      .set('Authorization', `Bearer ${fan1.token}`)
      .send({
        endpoint: makeEndpoint('healthy-device'),
        keys: { p256dh: VALID_P256DH, auth: VALID_AUTH },
      });
    await request(app)
      .post('/api/matches/demo/push-subscriptions')
      .set('Authorization', `Bearer ${fan2.token}`)
      .send({
        endpoint: makeEndpoint('expired-device'),
        keys: { p256dh: VALID_P256DH, auth: VALID_AUTH },
      });

    const payload = buildWicketPushPayload({
      matchId: 'demo',
      cycleNumber: 1,
      seq: 99,
      battingTeam: 'India',
      batterName: 'Aarav Kulkarni',
      bowlerName: 'Mitchell Starc',
      wicketType: 'bowled',
      overLabel: '16.2',
      runs: 142,
      wickets: 4,
    });

    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await enqueueWicketPushJobsInTx(client, {
        matchId: 'demo',
        cycleNumber: 1,
        seq: 99,
        payload,
      });
      // Unique constraint prevents duplicate job on same (subscription, match, seq)
      const secondInsert = await enqueueWicketPushJobsInTx(client, {
        matchId: 'demo',
        cycleNumber: 1,
        seq: 99,
        payload,
      });
      expect(secondInsert).toBe(0);
      await client.query('COMMIT');
    } finally {
      client.release();
    }

    const deliveredEndpoints: string[] = [];
    let healthyAttempts = 0;
    const sender: PushSender = {
      isConfigured: true,
      async send(target) {
        if (target.endpoint.endsWith('expired-device')) {
          return { ok: false, kind: 'expired', errorCode: 'HTTP_410' };
        }
        healthyAttempts += 1;
        if (healthyAttempts === 1) {
          return { ok: false, kind: 'transient', retryAfterMs: 60, errorCode: 'HTTP_503' };
        }
        deliveredEndpoints.push(target.endpoint);
        return { ok: true };
      },
    };

    const workerA = createPushWorker({
      pool,
      logger,
      sender,
      enabled: true,
      pollMs: 500,
      retryBaseMs: 50,
    });
    const workerB = createPushWorker({
      pool,
      logger,
      sender,
      enabled: true,
      pollMs: 500,
      retryBaseMs: 50,
    });

    workerA.start();
    workerB.start();
    await new Promise((r) => setTimeout(r, 750));
    await workerA.stop();
    await workerB.stop();

    expect(deliveredEndpoints).toEqual([makeEndpoint('healthy-device')]);
    const remainingSubs = await pool.query<{ endpoint: string }>(
      `SELECT endpoint FROM push_subscriptions ORDER BY endpoint ASC`,
    );
    expect(remainingSubs.rows.map((r) => r.endpoint)).toEqual([makeEndpoint('healthy-device')]);
  });
});
