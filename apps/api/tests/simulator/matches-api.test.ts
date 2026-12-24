import crypto from 'node:crypto';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Pool } from 'pg';
import { createApp } from '../../src/app.js';
import { createLogger } from '../../src/config/logger.js';
import { runAdminSeed } from '../../src/db/seed-admin.js';
import { createSimulatorService } from '../../src/modules/simulator/index.js';
import { createTestApp, createTestConfig, createTestPool, prepareTestDatabase } from '../helpers.js';

describe('Match ball replay, scorecard, and admin simulate REST contract', () => {
  let pool: Pool;
  const logger = createLogger('silent');

  beforeAll(async () => {
    pool = createTestPool();
    await prepareTestDatabase(pool);
  });

  beforeEach(async () => {
    await prepareTestDatabase(pool);
  });

  afterAll(async () => {
    await pool.end();
  });

  async function getTokens() {
    const app = createTestApp(pool);
    const fanRes = await request(app).post('/api/auth/signup').send({
      name: 'Match Fan',
      email: 'matchfan@example.com',
      password: 'FanPassword123!',
    });

    const adminPassword = `Admin!${crypto.randomBytes(10).toString('hex')}`;
    await runAdminSeed(pool, {
      ADMIN_EMAIL: 'sim.admin@example.com',
      ADMIN_PASSWORD: adminPassword,
    });
    const adminLogin = await request(app).post('/api/auth/login').send({
      email: 'sim.admin@example.com',
      password: adminPassword,
    });

    return {
      fanToken: fanRes.body.token as string,
      adminToken: adminLogin.body.token as string,
    };
  }

  it('enforces auth, role, body validation, and 404 on POST /api/matches/:id/simulate', async () => {
    const app = createTestApp(pool);
    const { fanToken, adminToken } = await getTokens();

    await request(app).post('/api/matches/demo/simulate').expect(401);
    await request(app)
      .post('/api/matches/demo/simulate')
      .set('Authorization', `Bearer ${fanToken}`)
      .expect(403);

    await request(app)
      .post('/api/matches/nonexistent/simulate')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(404);

    // Reject fabricated fields
    await request(app)
      .post('/api/matches/demo/simulate')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ seq: 999, runs: 6 })
      .expect(400);

    const simRes = await request(app)
      .post('/api/matches/demo/simulate')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);

    expect(simRes.body.latestSeq).toBe(1);
    expect(simRes.body.ball.seq).toBe(1);
    expect(simRes.body.ball.matchId).toBe('demo');
    expect(JSON.stringify(simRes.body)).not.toContain('rng_state');
    expect(JSON.stringify(simRes.body)).not.toContain('rngState');

    // Admin status exposes non-sensitive simulator info
    const adminStatus = await request(app)
      .get('/api/admin/status')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    expect(adminStatus.body.simulator).toMatchObject({
      enabled: false,
      running: false,
      matchId: 'demo',
      latestSeq: 1,
    });
  });

  it('validates since query parameter strictly and returns 404 for unknown matches', async () => {
    const app = createTestApp(pool);

    for (const badQuery of ['since=-1', 'since=1.5', 'since=abc', 'since=1e2', 'since=', 'since=1&since=2']) {
      const res = await request(app).get(`/api/matches/demo/balls?${badQuery}`);
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('VALIDATION_ERROR');
    }

    await request(app).get('/api/matches/unknown/balls').expect(404);
    await request(app).get('/api/matches/unknown/scorecard').expect(404);
  });

  it('returns consistent scheduled and live scorecards plus live summary on GET /api/matches', async () => {
    const app = createTestApp(pool);
    const { adminToken } = await getTokens();

    // Scheduled empty scorecard
    const emptyScorecard = await request(app).get('/api/matches/demo/scorecard').expect(200);
    expect(emptyScorecard.body.match.status).toBe('scheduled');
    expect(emptyScorecard.body.match.latestSeq).toBe(0);
    expect(emptyScorecard.body.currentInnings).toBeNull();
    expect(emptyScorecard.body.recentDeliveries).toEqual([]);

    // Simulate 3 deliveries
    for (let i = 0; i < 3; i += 1) {
      await request(app)
        .post('/api/matches/demo/simulate')
        .set('Authorization', `Bearer ${adminToken}`)
        .expect(200);
    }

    const liveScorecard = await request(app).get('/api/matches/demo/scorecard').expect(200);
    expect(liveScorecard.body.match.status).toBe('live');
    expect(liveScorecard.body.match.latestSeq).toBe(3);
    expect(liveScorecard.body.recentDeliveries.map((b: { seq: number }) => b.seq)).toEqual([1, 2, 3]);
    expect(liveScorecard.body.currentInnings.runs).toBe(
      liveScorecard.body.recentDeliveries[2].scoreAfter.runs,
    );
    expect(JSON.stringify(liveScorecard.body)).not.toContain('rng_state');

    const matchesRes = await request(app).get('/api/matches').expect(200);
    expect(matchesRes.body.matches[0]).toMatchObject({
      id: 'demo',
      status: 'live',
      latestSeq: 3,
      cycleNumber: 1,
    });
  });

  it('streams multi-batch ball replay from a fixed high-water mark while new deliveries commit mid-stream', async () => {
    const service = createSimulatorService({
      pool,
      logger,
      defaultSeed: 20261221,
      intervalMs: 2500,
      recoveryPolicy: 'fail',
    });

    for (let i = 0; i < 5; i += 1) {
      await service.advanceMatch('demo', { mode: 'manual' });
    }

    let injected = false;
    const app = createApp({
      config: createTestConfig(),
      pool,
      simulatorService: service,
      replayBatchSize: 2,
      onReplayBatchSent: async (batchIndex) => {
        // Commit seq 6 between batch 1 and batch 2 of the streaming response
        if (batchIndex === 1 && !injected) {
          injected = true;
          await service.advanceMatch('demo', { mode: 'manual' });
        }
      },
    });

    const fullRes = await request(app).get('/api/matches/demo/balls').expect(200);
    expect(fullRes.body.balls.map((b: { seq: number }) => b.seq)).toEqual([1, 2, 3, 4, 5]);

    const since3 = await request(app).get('/api/matches/demo/balls?since=3').expect(200);
    expect(since3.body.balls.map((b: { seq: number }) => b.seq)).toEqual([4, 5, 6]);

    const futureSince = await request(app).get('/api/matches/demo/balls?since=99').expect(200);
    expect(futureSince.body).toEqual({ balls: [] });
  });

  it('pages a bounded cycle history beyond the live-feed limit across both innings', async () => {
    const cycleId = crypto.randomUUID();
    await pool.query(
      `INSERT INTO match_cycles (id, match_id, cycle_number, status, ended_at)
       VALUES ($1, 'demo', 1, 'completed', now())`,
      [cycleId],
    );
    await pool.query(
      `INSERT INTO balls (
         match_id, cycle_id, seq, innings, over_number, ball_number,
         batter, non_striker, bowler, runs_off_bat, total_runs,
         penalty_runs, runs_run, is_free_hit, score_after_runs,
         score_after_wickets, score_after_legal_balls, shot_angle, distance,
         pitch_x, pitch_y, speed_kmh, length, shot_type
       )
       SELECT
         'demo',
         $1::uuid,
         n::bigint,
         CASE WHEN n <= 105 THEN 1 ELSE 2 END,
         ((CASE WHEN n <= 105 THEN n ELSE n - 105 END) - 1) / 6,
         ((CASE WHEN n <= 105 THEN n ELSE n - 105 END) - 1) % 6 + 1,
         'IND-01',
         'IND-02',
         'AUS-08',
         1,
         1,
         0,
         1,
         false,
         CASE WHEN n <= 105 THEN n ELSE n - 105 END,
         0,
         CASE WHEN n <= 105 THEN n ELSE n - 105 END,
         90,
         25,
         0,
         3.5,
         138,
         'good',
         'straight_drive'
       FROM generate_series(1, 161) AS n`,
      [cycleId],
    );

    const app = createTestApp(pool);
    const collected: Array<{ seq: number; cycleId: string; innings: number }> = [];
    let since = 0;
    let through: number | undefined;
    let firstSeq: number | null = null;
    let hasMore = true;
    while (hasMore) {
      const params = new URLSearchParams({ since: String(since), limit: '50' });
      if (through !== undefined) params.set('through', String(through));
      const response = await request(app)
        .get(`/api/matches/demo/cycles/${cycleId}/balls?${params.toString()}`)
        .expect(200);
      through ??= response.body.highWaterSeq as number;
      firstSeq ??= response.body.firstSeq as number;
      expect(response.body.highWaterSeq).toBe(161);
      expect(response.body.firstSeq).toBe(1);
      collected.push(...response.body.balls);
      since = response.body.pagination.nextSince;
      hasMore = response.body.pagination.hasMore;
    }

    expect(firstSeq).toBe(1);
    expect(collected).toHaveLength(161);
    expect(collected.map((ball) => ball.seq)).toEqual(
      Array.from({ length: 161 }, (_, index) => index + 1),
    );
    expect(collected.every((ball) => ball.cycleId === cycleId)).toBe(true);
    expect(new Set(collected.map((ball) => ball.innings))).toEqual(new Set([1, 2]));
    expect(collected[105]?.innings).toBe(2);

    await request(app)
      .get(`/api/matches/demo/cycles/not-a-uuid/balls`)
      .expect(404);
    await request(app)
      .get(`/api/matches/demo/cycles/${cycleId}/balls?limit=501`)
      .expect(400);
    await request(app)
      .get(`/api/matches/demo/cycles/${cycleId}/balls?through=162`)
      .expect(400);
    await request(app)
      .get(`/api/matches/unknown/cycles/${cycleId}/balls`)
      .expect(404);
    await pool.query('DELETE FROM balls WHERE cycle_id = $1', [cycleId]);
    await pool.query('DELETE FROM match_cycles WHERE id = $1', [cycleId]);
  });
});
