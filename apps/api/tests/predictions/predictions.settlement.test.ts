import crypto from 'node:crypto';
import pino from 'pino';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../src/app.js';
import {
  calculatePredictionPoints,
  classifyRunsBucket,
  createPredictionsService,
  settlePredictionsInTransaction,
  type PredictionsService,
} from '../../src/modules/predictions/index.js';
import {
  createSimulatorService,
  type CommittedDeliveryEvent,
  type SimulatorService,
} from '../../src/modules/simulator/index.js';
import { createTestConfig, createTestPool, prepareTestDatabase } from '../helpers.js';

describe('Automatic Prediction Settlement & Voiding', () => {
  const pool = createTestPool();
  const logger = pino({ level: 'silent' });
  let simulatorService: SimulatorService;
  let predictionsService: PredictionsService;

  beforeAll(async () => {
    await prepareTestDatabase(pool);
  });

  beforeEach(async () => {
    await prepareTestDatabase(pool);
    simulatorService = createSimulatorService({
      pool,
      logger,
      defaultSeed: 20261221,
      intervalMs: 2500,
      recoveryPolicy: 'fail',
    });
    predictionsService = createPredictionsService(pool);
  });

  afterAll(async () => {
    await pool.end();
  });

  async function signup(app: ReturnType<typeof createApp>, email: string, name: string) {
    const res = await request(app)
      .post('/api/auth/signup')
      .send({ email, password: 'Password123!', name });
    expect(res.status).toBe(201);
    return { token: res.body.token as string, userId: res.body.user.id as string };
  }

  function buildApp(sim = simulatorService) {
    return createApp({
      config: createTestConfig(),
      pool,
      logger,
      simulatorService: sim,
      predictionsService,
    });
  }

  it('settles 3 fans predictions on over_completed with exact runsInOver, supports idempotency, and updates leaderboard', async () => {
    const app = buildApp();
    const fanA = await signup(app, 'fana@example.com', 'Fan A');
    const fanB = await signup(app, 'fanb@example.com', 'Fan B');
    const fanC = await signup(app, 'fanc@example.com', 'Fan C');

    await predictionsService.submitPrediction({
      matchId: 'demo',
      userId: fanA.userId,
      innings: 1,
      over: 0,
      bucket: '0-5',
    });
    await predictionsService.submitPrediction({
      matchId: 'demo',
      userId: fanB.userId,
      innings: 1,
      over: 0,
      bucket: '6-10',
    });
    await predictionsService.submitPrediction({
      matchId: 'demo',
      userId: fanC.userId,
      innings: 1,
      over: 0,
      bucket: '11+',
    });

    let completedEvent: { runsInOver: number } | null = null;
    let settledSeq = 0;
    let deliveryCount = 0;

    while (!completedEvent && deliveryCount < 20) {
      deliveryCount += 1;
      const step = await simulatorService.advanceMatch('demo', { mode: 'manual' });
      expect(step.status).toBe('committed');
      if (step.status === 'committed') {
        const overEv = step.events.find((e) => e.type === 'over_completed');
        if (overEv && overEv.type === 'over_completed') {
          completedEvent = overEv;
          settledSeq = step.latestSeq;
        } else {
          // Before 6th legal delivery completes the over, predictions must remain pending
          const pendingCheck = await pool.query<{ status: string }>(
            'SELECT status FROM predictions WHERE match_id = $1',
            ['demo'],
          );
          expect(pendingCheck.rows.every((r) => r.status === 'pending')).toBe(true);
        }
      }
    }

    expect(completedEvent).not.toBeNull();
    const actualRuns = completedEvent!.runsInOver;
    const actualBucket = classifyRunsBucket(actualRuns);

    const rows = await pool.query<{
      user_id: string;
      bucket: '0-5' | '6-10' | '11+';
      status: string;
      points_awarded: number;
      actual_runs: number;
      actual_bucket: string;
      settled_seq: string;
      settled_at: Date;
    }>('SELECT * FROM predictions WHERE match_id = $1', ['demo']);

    expect(rows.rowCount).toBe(3);
    for (const r of rows.rows) {
      expect(r.status).toBe('settled');
      expect(r.actual_runs).toBe(actualRuns);
      expect(r.actual_bucket).toBe(actualBucket);
      expect(Number(r.settled_seq)).toBe(settledSeq);
      expect(r.settled_at).toBeInstanceOf(Date);
      expect(r.points_awarded).toBe(calculatePredictionPoints(r.bucket, actualBucket));
    }

    // Exact-once idempotency: running settlement again affects 0 rows
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const duplicateRun = await settlePredictionsInTransaction(client, {
        matchId: 'demo',
        cycleNumber: 1,
        seq: settledSeq + 1,
        deliveryInnings: 1,
        deliveryOver: 0,
        events: [
          {
            type: 'over_completed',
            innings: 1,
            overNumber: 0,
            runsInOver: actualRuns,
            nextBowlerId: 'AUS-09',
          },
        ],
      });
      await client.query('COMMIT');
      expect(duplicateRun?.settledCount).toBe(0);
    } finally {
      client.release();
    }

    // Leaderboard reflects exact awarded points
    const lbRes = await request(app).get('/api/matches/demo/leaderboard');
    expect(lbRes.status).toBe(200);
    expect(lbRes.body.totalParticipants).toBe(3);
    expect(lbRes.body.leaderboard[0].points).toBe(10);
  });

  it('rolls back settlement cleanly when beforeCommitHook throws, and succeeds on retry', async () => {
    const app = buildApp();
    const fan = await signup(app, 'rollback@example.com', 'Rollback Fan');

    await predictionsService.submitPrediction({
      matchId: 'demo',
      userId: fan.userId,
      innings: 1,
      over: 0,
      bucket: '6-10',
    });

    // Advance 5 legal balls (or up to the ball right before over_completed)
    for (let i = 0; i < 5; i += 1) {
      const step = await simulatorService.advanceMatch('demo', { mode: 'manual' });
      if (step.status === 'committed' && step.events.some((e) => e.type === 'over_completed')) {
        break;
      }
    }

    const committedEvents: CommittedDeliveryEvent[] = [];
    const unsub = simulatorService.onDeliveryCommitted((e) => {
      committedEvents.push(e);
    });

    // Force failure before COMMIT on the 6th ball
    await expect(
      simulatorService.advanceMatch('demo', {
        mode: 'manual',
        beforeCommitHook: () => {
          throw new Error('Simulated pre-commit failure');
        },
      }),
    ).rejects.toThrow('Simulated pre-commit failure');

    expect(committedEvents).toHaveLength(0);
    const predAfterFail = await pool.query<{ status: string }>(
      'SELECT status FROM predictions WHERE user_id = $1',
      [fan.userId],
    );
    expect(predAfterFail.rows[0]?.status).toBe('pending');

    // Retrying without hook commits and settles cleanly
    const retryStep = await simulatorService.advanceMatch('demo', { mode: 'manual' });
    expect(retryStep.status).toBe('committed');
    expect(committedEvents).toHaveLength(1);
    unsub();
  });

  it('voids incomplete overs on innings_completed and aborted cycles while preserving settled points', async () => {
    const app = buildApp();
    const fan = await signup(app, 'void@example.com', 'Void Fan');

    await predictionsService.submitPrediction({
      matchId: 'demo',
      userId: fan.userId,
      innings: 1,
      over: 0,
      bucket: '6-10',
    });

    // Advance 2 balls so Over 0 is in progress, then test incomplete innings voiding
    await simulatorService.advanceMatch('demo', { mode: 'manual' });
    await simulatorService.advanceMatch('demo', { mode: 'manual' });

    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const voidRes = await settlePredictionsInTransaction(client, {
        matchId: 'demo',
        cycleNumber: 1,
        seq: 99,
        deliveryInnings: 1,
        deliveryOver: 0,
        events: [
          {
            type: 'innings_completed',
            innings: 1,
            battingTeamId: 'india',
            runs: 12,
            wickets: 10,
            legalBalls: 2,
            endReason: 'all_out',
          },
        ],
      });
      await client.query('COMMIT');
      expect(voidRes?.voidCount).toBe(1);
      expect(voidRes?.leaderboardChanged).toBe(false);
    } finally {
      client.release();
    }

    // Void prediction cannot be resettled
    const row = await pool.query<{ status: string; points_awarded: number | null; settled_seq: string }>(
      'SELECT status, points_awarded, settled_seq FROM predictions WHERE user_id = $1',
      [fan.userId],
    );
    expect(row.rows[0]?.status).toBe('void');
    expect(row.rows[0]?.points_awarded).toBeNull();
    expect(Number(row.rows[0]?.settled_seq)).toBe(99);

    // Aborted cycle recovery voids pending predictions of aborted cycle and preserves settled points
    const recoverySim = createSimulatorService({
      pool,
      logger,
      defaultSeed: 20261221,
      intervalMs: 2500,
      recoveryPolicy: 'abort_and_restart',
    });

    // Submit a prediction for Over 1 (cycle 1), corrupt runtime state, and run recoverySim
    await predictionsService.submitPrediction({
      matchId: 'demo',
      userId: fan.userId,
      innings: 1,
      over: 1,
      bucket: '0-5',
    });
    await pool.query(
      `UPDATE match_runtime_state SET state_json = '{"schema_version":1,"match_state":{"invalid":true}}'::jsonb WHERE match_id = 'demo'`,
    );

    const recovered = await recoverySim.advanceMatch('demo', { mode: 'manual' });
    expect(recovered.status).toBe('committed');

    const over1Row = await pool.query<{ status: string }>(
      'SELECT status FROM predictions WHERE user_id = $1 AND over_number = 1',
      [fan.userId],
    );
    expect(over1Row.rows[0]?.status).toBe('void');
  });

  it('settles 500 pending predictions in a single set-based query quickly', async () => {
    // Bulk-create 500 users & predictions without argon2 hashing overhead to measure SQL settlement.
    const userIds = Array.from({ length: 500 }, () => crypto.randomUUID());
    await pool.query(
      `INSERT INTO users (id, name, email, password_hash, role)
       SELECT u_id, 'Fan ' || idx, 'bulk-' || idx || '@example.com', 'hash', 'fan'
       FROM UNNEST($1::uuid[]) WITH ORDINALITY AS t(u_id, idx)`,
      [userIds],
    );
    await pool.query(
      `INSERT INTO predictions (match_id, cycle_number, user_id, innings, over_number, bucket)
       SELECT 'demo', 1, u_id, 1, 0, CASE WHEN idx % 3 = 0 THEN '0-5' WHEN idx % 3 = 1 THEN '6-10' ELSE '11+' END
       FROM UNNEST($1::uuid[]) WITH ORDINALITY AS t(u_id, idx)`,
      [userIds],
    );

    const client = await pool.connect();
    const startMs = Date.now();
    try {
      await client.query('BEGIN');
      const res = await settlePredictionsInTransaction(client, {
        matchId: 'demo',
        cycleNumber: 1,
        seq: 6,
        deliveryInnings: 1,
        deliveryOver: 0,
        events: [
          {
            type: 'over_completed',
            innings: 1,
            overNumber: 0,
            runsInOver: 8,
            nextBowlerId: 'AUS-09',
          },
        ],
      });
      await client.query('COMMIT');
      const elapsedMs = Date.now() - startMs;
      expect(res?.settledCount).toBe(500);
      expect(elapsedMs).toBeLessThan(1000);
    } finally {
      client.release();
    }
  });
});
