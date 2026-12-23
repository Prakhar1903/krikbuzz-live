import pino from 'pino';
import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../src/app.js';
import {
  createPredictionsService,
  type PredictionsService,
} from '../../src/modules/predictions/index.js';
import {
  createSimulatorService,
  type SimulatorService,
} from '../../src/modules/simulator/index.js';
import { createTestConfig, createTestPool, prepareTestDatabase } from '../helpers.js';

function createDeferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

describe('Predictions API & Concurrency', () => {
  const pool = createTestPool();
  const logger = pino({ level: 'silent' });
  let simulatorService: SimulatorService;
  let predictionsService: PredictionsService;

  async function waitForMatchLock() {
    const deadline = Date.now() + 5000;
    while (Date.now() < deadline) {
      const result = await pool.query(`
        SELECT 1 FROM pg_stat_activity
        WHERE datname = current_database() AND pid <> pg_backend_pid()
          AND query ILIKE '%FROM matches%FOR UPDATE%'
          AND cardinality(pg_blocking_pids(pid)) > 0
      `);
      if (result.rowCount) return;
    }
    throw new Error('Second transaction never waited on the match lock.');
  }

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

  async function signupUser(
    app: ReturnType<typeof createApp>,
    email: string,
    name: string,
  ): Promise<{ token: string; userId: string }> {
    const res = await request(app)
      .post('/api/auth/signup')
      .send({ email, password: 'Password123!', name });
    expect(res.status).toBe(201);
    return {
      token: res.body.token as string,
      userId: res.body.user.id as string,
    };
  }

  function buildApp() {
    return createApp({
      config: createTestConfig(),
      pool,
      logger,
      simulatorService,
      predictionsService,
    });
  }

  it('validates auth, payloads, protected fields, unknown match, and persists valid predictions', async () => {
    const app = buildApp();
    const fan1 = await signupUser(app, 'fan1@example.com', 'Fan One');

    // Unauthenticated -> 401
    const unauth = await request(app)
      .post('/api/matches/demo/predictions')
      .send({ innings: 1, over: 0, bucket: '6-10' });
    expect(unauth.status).toBe(401);

    // Invalid token -> 401 on POST and GET
    const badTokenPost = await request(app)
      .post('/api/matches/demo/predictions')
      .set('Authorization', 'Bearer invalid.jwt.token')
      .send({ innings: 1, over: 0, bucket: '6-10' });
    expect(badTokenPost.status).toBe(401);

    const badTokenGet = await request(app)
      .get('/api/matches/demo/predictions')
      .set('Authorization', 'Bearer invalid.jwt.token');
    expect(badTokenGet.status).toBe(401);

    // Invalid payloads -> 400
    for (const badBody of [
      { innings: 1, over: 0, bucket: '20+' },
      { innings: 3, over: 0, bucket: '6-10' },
      { innings: 1, over: -1, bucket: '6-10' },
      { innings: 1, over: 20, bucket: '6-10' },
      { innings: 1, over: 1.5, bucket: '6-10' },
      { innings: 1, over: 0, bucket: '6-10', userId: 'hijack', status: 'settled', points: 10 },
    ]) {
      const badRes = await request(app)
        .post('/api/matches/demo/predictions')
        .set('Authorization', `Bearer ${fan1.token}`)
        .send(badBody);
      expect(badRes.status).toBe(400);
    }

    // Unknown match -> 404
    const unknownMatch = await request(app)
      .post('/api/matches/nonexistent/predictions')
      .set('Authorization', `Bearer ${fan1.token}`)
      .send({ innings: 1, over: 0, bucket: '6-10' });
    expect(unknownMatch.status).toBe(404);

    // Valid submission on scheduled demo match (Over 1 -> over=0)
    const valid = await request(app)
      .post('/api/matches/demo/predictions')
      .set('Authorization', `Bearer ${fan1.token}`)
      .send({ innings: 1, over: 0, bucket: '6-10' });
    expect(valid.status).toBe(201);
    expect(valid.body.prediction).toMatchObject({
      matchId: 'demo',
      cycleNumber: 1,
      innings: 1,
      over: 0,
      displayOver: 1,
      bucket: '6-10',
      status: 'pending',
      pointsAwarded: null,
    });

    // Duplicate by same user -> 409 PREDICTION_ALREADY_EXISTS
    const dup = await request(app)
      .post('/api/matches/demo/predictions')
      .set('Authorization', `Bearer ${fan1.token}`)
      .send({ innings: 1, over: 0, bucket: '0-5' });
    expect(dup.status).toBe(409);
    expect(dup.body.error.code).toBe('PREDICTION_ALREADY_EXISTS');

    // Second user can predict the same over independently
    const fan2 = await signupUser(app, 'fan2@example.com', 'Fan Two');
    const fan2Res = await request(app)
      .post('/api/matches/demo/predictions')
      .set('Authorization', `Bearer ${fan2.token}`)
      .send({ innings: 1, over: 0, bucket: '11+' });
    expect(fan2Res.status).toBe(201);

    // GET returns user's own prediction; guest and other users never see private picks
    const getFan1 = await request(app)
      .get('/api/matches/demo/predictions')
      .set('Authorization', `Bearer ${fan1.token}`);
    expect(getFan1.status).toBe(200);
    expect(getFan1.body.myPrediction.bucket).toBe('6-10');

    const getGuest = await request(app).get('/api/matches/demo/predictions');
    expect(getGuest.status).toBe(200);
    expect(getGuest.body.window).toMatchObject({ status: 'open', over: 0, displayOver: 1 });
    expect(getGuest.body.myPrediction).toBeNull();
    expect(getGuest.body.activePrediction).toBeNull();
    expect(getGuest.body.recentResults).toEqual([]);
  });

  it('locks started overs, rejects future and stale picks, and separates active and upcoming picks', async () => {
    const app = buildApp();
    const fan = await signupUser(app, 'windowfan@example.com', 'Window Fan');

    // Simulate 1 delivery -> Over 0 is now started/locked, Over 1 (displayOver 2) is open
    await simulatorService.advanceMatch('demo', { mode: 'manual' });

    const lockedOver0 = await request(app)
      .post('/api/matches/demo/predictions')
      .set('Authorization', `Bearer ${fan.token}`)
      .send({ innings: 1, over: 0, bucket: '0-5' });
    expect(lockedOver0.status).toBe(409);
    expect(lockedOver0.body.error.code).toBe('PREDICTION_LOCKED');

    // Distant future over -> 409 INVALID_PREDICTION_TARGET
    const futureOver5 = await request(app)
      .post('/api/matches/demo/predictions')
      .set('Authorization', `Bearer ${fan.token}`)
      .send({ innings: 1, over: 5, bucket: '6-10' });
    expect(futureOver5.status).toBe(409);
    expect(futureOver5.body.error.code).toBe('INVALID_PREDICTION_TARGET');

    // Stale expectedCycleNumber -> 409 STALE_MATCH_CYCLE
    const staleCycle = await request(app)
      .post('/api/matches/demo/predictions')
      .set('Authorization', `Bearer ${fan.token}`)
      .send({ innings: 1, over: 1, bucket: '6-10', expectedCycleNumber: 99 });
    expect(staleCycle.status).toBe(409);
    expect(staleCycle.body.error.code).toBe('STALE_MATCH_CYCLE');

    // Valid prediction for Over 1 -> succeeds and appears as myPrediction; once Over 1 starts, moves to activePrediction
    const predOver1 = await request(app)
      .post('/api/matches/demo/predictions')
      .set('Authorization', `Bearer ${fan.token}`)
      .send({ innings: 1, over: 1, bucket: '6-10', expectedCycleNumber: 1 });
    expect(predOver1.status).toBe(201);

    // Advance to the first physical delivery of displayed Over 2.
    let safety = 0;
    while (safety < 30) {
      safety += 1;
      const step = await simulatorService.advanceMatch('demo', { mode: 'manual' });
      if (step.status === 'committed' && step.ball.over === 1) {
        break;
      }
    }

    const getDuringOver1 = await request(app)
      .get('/api/matches/demo/predictions')
      .set('Authorization', `Bearer ${fan.token}`);
    expect(getDuringOver1.status).toBe(200);
    expect(getDuringOver1.body.window.over).toBe(2);
    expect(getDuringOver1.body.myPrediction).toBeNull();
    expect(getDuringOver1.body.activePrediction).toMatchObject({ over: 1, bucket: '6-10' });

    const auth = `Bearer ${fan.token}`;
    const path = '/api/matches/demo/predictions';
    await request(app).post(path).set('Authorization', auth)
      .send({ innings: 1, over: 2, bucket: '11+' }).expect(201);
    const both = await request(app).get(path).set('Authorization', auth).expect(200);
    expect(both.body.activePrediction).toMatchObject({ over: 1, bucket: '6-10' });
    expect(both.body.myPrediction).toMatchObject({ over: 2, bucket: '11+' });
  });

  it.each([[67, 'wide'], [170, 'no_ball']] as const)(
    'locks on a real opening %s seed (%s) and never reopens from a stale snapshot',
    async (defaultSeed, extrasType) => {
      const app = buildApp();
      const fan = await signupUser(app, 'extras@example.com', 'Extras Fan');
      const simulator = createSimulatorService({
        pool, logger, defaultSeed, intervalMs: 2500, recoveryPolicy: 'fail',
      });
      const step = await simulator.advanceMatch('demo', { mode: 'manual' });
      expect(step).toMatchObject({ status: 'committed', ball: { extrasType, isLegal: false } });
      const path = '/api/matches/demo/predictions';
      const submit = () => request(app).post(path).set('Authorization', `Bearer ${fan.token}`)
        .send({ innings: 1, over: 0, bucket: '0-5' });
      expect((await submit().expect(409)).body.error.code).toBe('PREDICTION_LOCKED');
      await pool.query(`UPDATE match_runtime_state SET state_json =
        jsonb_set(state_json, '{match_state,currentInningsState,currentOverDeliveries}', '[]')
        WHERE match_id = 'demo'`);
      const state = await request(app).get(path).expect(200);
      expect(state.body.window.reason).toBe('INVALID_RUNTIME_STATE');
      expect((await submit().expect(409)).body.error.code).toBe('PREDICTION_WINDOW_UNAVAILABLE');
    },
  );

  it('accepts the same fan at both innings breaks and across a real cycle rollover', async () => {
    const app = buildApp();
    const fan = await signupUser(app, 'cycles@example.com', 'Cycles Fan');
    const auth = `Bearer ${fan.token}`;
    const path = '/api/matches/demo/predictions';
    const submit = (innings: number, expectedCycleNumber: number) =>
      request(app).post(path).set('Authorization', auth)
        .send({ innings, over: 0, bucket: '11+', expectedCycleNumber }).expect(201);
    await submit(1, 1);
    for (let i = 0; i < 400; i++) {
      const step = await simulatorService.advanceMatch('demo', { mode: 'manual' });
      if (step.status !== 'committed') throw new Error('Simulator failed to advance.');
      if (step.events.some(e => e.type === 'match_completed')) break;
      if (step.events.some(e => e.type === 'innings_completed')) await submit(2, 1);
    }
    await submit(1, 2);
    await simulatorService.advanceMatch('demo', { mode: 'manual' });
    const state = await request(app).get(path).set('Authorization', auth).expect(200);
    expect(state.body.activePrediction).toMatchObject({ cycleNumber: 2, over: 0 });
    expect((await pool.query('SELECT id FROM predictions')).rowCount).toBe(3);
  });

  it('rolls back a failed submission and releases the match lock for retry', async () => {
    const fan = await signupUser(buildApp(), 'retry@example.com', 'Retry Fan');
    const pick = { matchId: 'demo', userId: fan.userId, innings: 1, over: 0, bucket: '11+' } as const;
    await expect(predictionsService.submitPrediction({
      ...pick, beforeCommitHook: () => { throw new Error('forced rollback'); },
    })).rejects.toThrow('forced rollback');
    await expect(predictionsService.submitPrediction(pick)).resolves.toMatchObject({ over: 0 });
    expect(pool.idleCount).toBe(pool.totalCount);
  });

  it('Concurrency Test A: 20 simultaneous duplicate submissions with competing buckets create exactly 1 row', async () => {
    const app = buildApp();
    const fan = await signupUser(app, 'race@example.com', 'Race Fan');
    const buckets = ['0-5', '6-10', '11+'] as const;

    const responses = await Promise.all(
      Array.from({ length: 20 }, (_, idx) =>
        request(app)
          .post('/api/matches/demo/predictions')
          .set('Authorization', `Bearer ${fan.token}`)
          .send({
            innings: 1,
            over: 0,
            bucket: buckets[idx % 3],
          }),
      ),
    );

    const created = responses.filter((r) => r.status === 201);
    const conflicts = responses.filter((r) => r.status === 409);
    expect(created).toHaveLength(1);
    expect(conflicts).toHaveLength(19);
    for (const c of conflicts) {
      expect(c.body.error.code).toBe('PREDICTION_ALREADY_EXISTS');
    }

    const dbRows = await pool.query('SELECT bucket FROM predictions WHERE match_id = $1 AND user_id = $2', [
      'demo',
      fan.userId,
    ]);
    expect(dbRows.rowCount).toBe(1);
    expect(dbRows.rows[0]?.bucket).toBe(created[0]!.body.prediction.bucket);
  });

  it('Concurrency Test B: Simulator wins the match lock race -> prediction waits and is rejected as locked', async () => {
    const app = buildApp();
    const fan = await signupUser(app, 'simwins@example.com', 'Sim Wins Fan');

    const simAcquiredLock = createDeferred();
    const allowSimCommit = createDeferred();

    // Start simulator advancing Over 0 (seq 1), blocking right before COMMIT while holding FOR UPDATE lock.
    const simPromise = simulatorService.advanceMatch('demo', {
      mode: 'manual',
      beforeCommitHook: async () => {
        simAcquiredLock.resolve();
        await allowSimCommit.promise;
      },
    });

    await simAcquiredLock.promise;

    // Submit prediction for Over 0 while simulator holds the matches row lock.
    const predPromise = predictionsService.submitPrediction({
      matchId: 'demo',
      userId: fan.userId,
      innings: 1,
      over: 0,
      bucket: '6-10',
    });

    // Release simulator commit -> prediction sees Over 0 has started and rejects as PREDICTION_LOCKED.
    try {
      await waitForMatchLock();
    } finally {
      allowSimCommit.resolve();
    }
    const simRes = await simPromise;
    expect(simRes.status).toBe('committed');

    await expect(predPromise).rejects.toMatchObject({
      statusCode: 409,
      code: 'PREDICTION_LOCKED',
    });

    const countRes = await pool.query('SELECT COUNT(*)::int AS cnt FROM predictions');
    expect(countRes.rows[0]?.cnt).toBe(0);
  });

  it('Concurrency Test C: Prediction wins the match lock race -> prediction commits, then simulator advances normally', async () => {
    const app = buildApp();
    const fan = await signupUser(app, 'predwins@example.com', 'Pred Wins Fan');

    const predAcquiredLock = createDeferred();
    const allowPredCommit = createDeferred();

    const predPromise = predictionsService.submitPrediction({
      matchId: 'demo',
      userId: fan.userId,
      innings: 1,
      over: 0,
      bucket: '11+',
      beforeCommitHook: async () => {
        predAcquiredLock.resolve();
        await allowPredCommit.promise;
      },
    });

    await predAcquiredLock.promise;

    // Simulator tries to advance while prediction holds FOR UPDATE lock on matches.
    const simPromise = simulatorService.advanceMatch('demo', { mode: 'manual' });

    try {
      await waitForMatchLock();
    } finally {
      allowPredCommit.resolve();
    }

    const [predResult, simResult] = await Promise.all([predPromise, simPromise]);
    expect(predResult.status).toBe('pending');
    expect(predResult.over).toBe(0);
    expect(simResult.status).toBe('committed');

    const countRes = await pool.query('SELECT COUNT(*)::int AS cnt FROM predictions');
    expect(countRes.rows[0]?.cnt).toBe(1);
  });
});
