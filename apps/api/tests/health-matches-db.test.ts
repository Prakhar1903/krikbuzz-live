import crypto from 'node:crypto';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Pool } from 'pg';
import { runMigrations } from '../src/db/migrate.js';
import { runSeeds } from '../src/db/seed.js';
import { AdminSeedConflictError, runAdminSeed } from '../src/db/seed-admin.js';
import { createFanUser } from '../src/modules/auth/auth.queries.js';
import { hashPassword } from '../src/utils/password.js';
import {
  createTestApp,
  createTestPool,
  createUnavailablePool,
  prepareTestDatabase,
} from './helpers.js';

describe('Health, readiness, matches, error handling, and database constraints', () => {
  let pool: Pool;
  let unavailablePool: Pool;

  beforeAll(async () => {
    pool = createTestPool();
    unavailablePool = createUnavailablePool();
    await prepareTestDatabase(pool);
  });

  beforeEach(async () => {
    await prepareTestDatabase(pool);
  });

  afterAll(async () => {
    await unavailablePool.end();
    await pool.end();
  });

  it('1. Health returns HTTP 200', async () => {
    const app = createTestApp(pool);
    const res = await request(app).get('/api/health');
    expect(res.status).toBe(200);
  });

  it('2. Health response is exactly {"status":"ok"}', async () => {
    const app = createTestApp(pool);
    const res = await request(app).get('/api/health');
    expect(res.body).toEqual({ status: 'ok' });
    expect(Object.keys(res.body)).toEqual(['status']);
  });

  it('3. Health remains functional during database unavailability', async () => {
    const app = createTestApp(unavailablePool, { readinessTimeoutMs: 250 });
    const res = await request(app).get('/api/health');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ status: 'ok' });
  });

  it('4. Readiness succeeds with PostgreSQL available', async () => {
    const app = createTestApp(pool);
    const res = await request(app).get('/api/readiness');
    expect(res.status).toBe(200);
    expect(res.body.status).toBe('ready');
    expect(res.body.database).toBe('connected');
  });

  it('5. Readiness fails safely when PostgreSQL is unavailable', async () => {
    const app = createTestApp(unavailablePool, { readinessTimeoutMs: 250 });
    const res = await request(app).get('/api/readiness');
    expect(res.status).toBe(503);
    expect(res.body.error.code).toBe('SERVICE_UNAVAILABLE');
    const serialized = JSON.stringify(res.body);
    expect(serialized).not.toContain('postgresql://');
    expect(serialized).not.toContain('invalid');
  });

  it('32. Matches endpoint is public', async () => {
    const app = createTestApp(pool);
    const res = await request(app).get('/api/matches');
    expect(res.status).toBe(200);
    expect(res.headers['cache-control']).toBe('no-store');
    expect(Array.isArray(res.body.matches)).toBe(true);
  });

  it('33. Demo match exists', async () => {
    const app = createTestApp(pool);
    const res = await request(app).get('/api/matches');
    expect(res.status).toBe(200);
    expect(res.body.matches).toEqual([
      {
        id: 'demo',
        teamA: 'India',
        teamB: 'Australia',
        format: 'T20',
        venue: 'Wankhede Stadium, Mumbai',
        status: 'scheduled',
      },
    ]);
  });

  it('34. Repeated seeding does not duplicate matches', async () => {
    await runSeeds(pool);
    await runSeeds(pool);
    const countResult = await pool.query<{ count: string }>(
      "SELECT COUNT(*)::text AS count FROM matches WHERE id = 'demo'",
    );
    expect(countResult.rows[0]?.count).toBe('1');
  });

  it('36. Malformed JSON is handled safely', async () => {
    const app = createTestApp(pool);
    const res = await request(app)
      .post('/api/auth/login')
      .set('Content-Type', 'application/json')
      .send('{"email": "broken"');
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('INVALID_JSON');
  });

  it('37. Unknown API routes return JSON 404', async () => {
    const app = createTestApp(pool);
    const res = await request(app).get('/api/does-not-exist');
    expect(res.status).toBe(404);
    expect(res.headers['content-type']).toMatch(/application\/json/);
    expect(res.body.error.code).toBe('NOT_FOUND');
  });

  it('39. Migration reruns are safe', async () => {
    const secondRun = await runMigrations(pool);
    expect(secondRun.applied).toHaveLength(0);
    expect(secondRun.skipped).toContain('001_initial_schema.sql');
  });

  it('40. Duplicate delivery sequence is rejected', async () => {
    const cycleRes = await pool.query<{ id: string }>(
      `INSERT INTO match_cycles (match_id, cycle_number, status)
       VALUES ('demo', 1, 'active')
       RETURNING id`,
    );
    const cycleId = cycleRes.rows[0]?.id;

    await pool.query(
      `INSERT INTO balls (
         match_id, cycle_id, seq, innings, over_number, ball_number,
         batter, non_striker, bowler, runs_off_bat, penalty_runs, runs_run,
         extras, extras_type, total_runs, is_legal, is_wicket, is_free_hit,
         score_after_runs, score_after_wickets, score_after_legal_balls
       ) VALUES ($1, $2, $3, 1, 0, 1, 'Rohit Sharma', 'Virat Kohli', 'Mitchell Starc', 4, 0, 0, 0, NULL, 4, true, false, false, 4, 0, 1)`,
      ['demo', cycleId, 1],
    );

    await expect(
      pool.query(
        `INSERT INTO balls (
           match_id, cycle_id, seq, innings, over_number, ball_number,
           batter, non_striker, bowler, runs_off_bat, penalty_runs, runs_run,
           extras, extras_type, total_runs, is_legal, is_wicket, is_free_hit,
           score_after_runs, score_after_wickets, score_after_legal_balls
         ) VALUES ($1, $2, $3, 1, 0, 2, 'Rohit Sharma', 'Virat Kohli', 'Mitchell Starc', 1, 0, 1, 0, NULL, 1, true, false, false, 5, 0, 2)`,
        ['demo', cycleId, 1],
      ),
    ).rejects.toMatchObject({ code: '23505' });
  });

  it('41. A new cycle cannot reuse the same match sequence', async () => {
    const cycle1Res = await pool.query<{ id: string }>(
      `INSERT INTO match_cycles (match_id, cycle_number, status, ended_at)
       VALUES ('demo', 1, 'completed', now())
       RETURNING id`,
    );
    const cycle2Res = await pool.query<{ id: string }>(
      `INSERT INTO match_cycles (match_id, cycle_number, status)
       VALUES ('demo', 2, 'active')
       RETURNING id`,
    );

    const cycle1Id = cycle1Res.rows[0]?.id;
    const cycle2Id = cycle2Res.rows[0]?.id;

    await pool.query(
      `INSERT INTO balls (
         match_id, cycle_id, seq, innings, over_number, ball_number,
         batter, non_striker, bowler, runs_off_bat, penalty_runs, runs_run,
         extras, extras_type, total_runs, is_legal, is_wicket, is_free_hit,
         score_after_runs, score_after_wickets, score_after_legal_balls
       ) VALUES ('demo', $1, 10, 1, 0, 1, 'Batter A', 'Batter B', 'Bowler A', 0, 0, 0, 0, NULL, 0, true, false, false, 0, 0, 1)`,
      [cycle1Id],
    );

    await expect(
      pool.query(
        `INSERT INTO balls (
           match_id, cycle_id, seq, innings, over_number, ball_number,
           batter, non_striker, bowler, runs_off_bat, penalty_runs, runs_run,
           extras, extras_type, total_runs, is_legal, is_wicket, is_free_hit,
           score_after_runs, score_after_wickets, score_after_legal_balls
         ) VALUES ('demo', $1, 10, 1, 0, 1, 'Batter A', 'Batter B', 'Bowler A', 1, 0, 1, 0, NULL, 1, true, false, false, 1, 0, 1)`,
        [cycle2Id],
      ),
    ).rejects.toMatchObject({ code: '23505' });
  });

  it('42. Illegal deliveries can share a displayed ball number', async () => {
    const cycleRes = await pool.query<{ id: string }>(
      `INSERT INTO match_cycles (match_id, cycle_number, status)
       VALUES ('demo', 1, 'active')
       RETURNING id`,
    );
    const cycleId = cycleRes.rows[0]?.id;

    await pool.query(
      `INSERT INTO balls (
         match_id, cycle_id, seq, innings, over_number, ball_number,
         batter, non_striker, bowler, runs_off_bat, penalty_runs, runs_run,
         extras, extras_type, total_runs, is_legal, is_wicket, is_free_hit,
         score_after_runs, score_after_wickets, score_after_legal_balls
       ) VALUES ('demo', $1, 1, 1, 0, 1, 'Batter A', 'Batter B', 'Bowler A', 0, 1, 0, 1, 'wide', 1, false, false, false, 1, 0, 0)`,
      [cycleId],
    );

    await pool.query(
      `INSERT INTO balls (
         match_id, cycle_id, seq, innings, over_number, ball_number,
         batter, non_striker, bowler, runs_off_bat, penalty_runs, runs_run,
         extras, extras_type, total_runs, is_legal, is_wicket, is_free_hit,
         score_after_runs, score_after_wickets, score_after_legal_balls
       ) VALUES ('demo', $1, 2, 1, 0, 1, 'Batter A', 'Batter B', 'Bowler A', 0, 1, 0, 1, 'no_ball', 1, false, false, false, 2, 0, 0)`,
      [cycleId],
    );

    const rows = await pool.query<{ count: string }>(
      'SELECT COUNT(*)::text AS count FROM balls WHERE cycle_id = $1 AND innings = 1 AND over_number = 0 AND ball_number = 1',
      [cycleId],
    );
    expect(rows.rows[0]?.count).toBe('2');
  });

  it('43. Admin seed is idempotent', async () => {
    const env = {
      ADMIN_EMAIL: 'admin.test@example.com',
      ADMIN_PASSWORD: crypto.randomBytes(16).toString('hex'),
    };

    const first = await runAdminSeed(pool, env);
    expect(first.status).toBe('created');

    const second = await runAdminSeed(pool, env);
    expect(second.status).toBe('exists');

    const countRes = await pool.query<{ count: string }>(
      "SELECT COUNT(*)::text AS count FROM users WHERE email = 'admin.test@example.com' AND role = 'admin'",
    );
    expect(countRes.rows[0]?.count).toBe('1');
  });

  it('44. Admin seed cannot promote an existing fan', async () => {
    const password = crypto.randomBytes(16).toString('hex');
    const passwordHash = await hashPassword(password);
    await createFanUser(pool, {
      name: 'Existing Fan',
      email: 'fan.conflict@example.com',
      passwordHash,
    });

    await expect(
      runAdminSeed(pool, {
        ADMIN_EMAIL: 'fan.conflict@example.com',
        ADMIN_PASSWORD: password,
      }),
    ).rejects.toBeInstanceOf(AdminSeedConflictError);

    const userRes = await pool.query<{ role: string }>(
      "SELECT role FROM users WHERE email = 'fan.conflict@example.com'",
    );
    expect(userRes.rows[0]?.role).toBe('fan');
  });
});
