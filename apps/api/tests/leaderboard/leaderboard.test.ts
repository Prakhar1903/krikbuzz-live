import crypto from 'node:crypto';
import pino from 'pino';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../src/app.js';
import { createTestConfig, createTestPool, prepareTestDatabase } from '../helpers.js';

describe('GET /api/matches/:id/leaderboard', () => {
  const pool = createTestPool();
  const logger = pino({ level: 'silent' });

  beforeAll(async () => {
    await prepareTestDatabase(pool);
  });

  beforeEach(async () => {
    await prepareTestDatabase(pool);
  });

  afterAll(async () => {
    await pool.end();
  });

  function buildApp() {
    return createApp({
      config: createTestConfig(),
      pool,
      logger,
    });
  }

  async function signup(app: ReturnType<typeof createApp>, email: string, name: string) {
    const res = await request(app)
      .post('/api/auth/signup')
      .send({ email, password: 'Password123!', name });
    expect(res.status).toBe(201);
    return { token: res.body.token as string, userId: res.body.user.id as string };
  }

  it('handles empty leaderboard, unknown match, auth/guest responses, and invalid pagination', async () => {
    const app = buildApp();
    const fan = await signup(app, 'emptyfan@example.com', 'Empty Fan');

    const unknown = await request(app).get('/api/matches/unknown/leaderboard');
    expect(unknown.status).toBe(404);

    const badToken = await request(app)
      .get('/api/matches/demo/leaderboard')
      .set('Authorization', 'Bearer bad.jwt');
    expect(badToken.status).toBe(401);

    const guestEmpty = await request(app).get('/api/matches/demo/leaderboard');
    expect(guestEmpty.status).toBe(200);
    expect(guestEmpty.headers['cache-control']).toBe('no-store');
    expect(guestEmpty.body).toMatchObject({
      matchId: 'demo',
      asOfSeq: 0,
      scope: 'match',
      totalParticipants: 0,
      leaderboard: [],
      me: null,
      pagination: { limit: 50, offset: 0, hasMore: false },
    });

    const fanEmpty = await request(app)
      .get('/api/matches/demo/leaderboard')
      .set('Authorization', `Bearer ${fan.token}`);
    expect(fanEmpty.status).toBe(200);
    expect(fanEmpty.body.me).toEqual({
      rank: null,
      points: 0,
      settledPredictions: 0,
      exactPredictions: 0,
      adjacentPredictions: 0,
      incorrectPredictions: 0,
      accuracy: null,
    });

    for (const badQuery of [
      'limit=0',
      'limit=-1',
      'limit=101',
      'limit=1.5',
      'limit=abc',
      'offset=-1',
      'limit=10&limit=20',
      'offset=1&offset=2',
    ]) {
      const bad = await request(app).get(`/api/matches/demo/leaderboard?${badQuery}`);
      expect(bad.status).toBe(400);
    }
  });

  it('computes competitive RANK(), exact tie-breaking, cumulative cycles, match isolation, pagination, and privacy', async () => {
    const app = buildApp();
    const u1 = await signup(app, 'u1@example.com', 'Aarav');
    const u2 = await signup(app, 'u2@example.com', 'Rahul');
    const u3 = await signup(app, 'u3@example.com', 'Kabir');
    const u4 = await signup(app, 'u4@example.com', 'ZeroPts');
    const u5 = await signup(app, 'u5@example.com', 'VoidOnly');

    // Insert second match to prove match isolation
    await pool.query(
      `INSERT INTO matches (id, team_a, team_b, match_format, venue, status, last_seq)
       VALUES ('other', 'India', 'England', 'T20', 'Lord''s', 'live', 10)`,
    );

    const insertSettled = async (
      matchId: string,
      cycle: number,
      userId: string,
      over: number,
      pts: 0 | 3 | 10,
      delayMs = 0,
    ) => {
      await pool.query(
        `INSERT INTO predictions (
           id, match_id, cycle_number, user_id, innings, over_number, bucket,
           status, points_awarded, actual_runs, actual_bucket, settled_at, settled_seq
         )
         VALUES (
           $1, $2, $3, $4, 1, $5, '6-10',
           'settled', $6, 8, '6-10', clock_timestamp() + ($7 * interval '1 millisecond'), 6
         )`,
        [crypto.randomUUID(), matchId, cycle, userId, over, pts, delayMs],
      );
    };

    // u1: 30 pts, 3 exact (across cycle 1 & cycle 2)
    await insertSettled('demo', 1, u1.userId, 0, 10, 1);
    await insertSettled('demo', 1, u1.userId, 1, 10, 2);
    await insertSettled('demo', 2, u1.userId, 0, 10, 3);

    // u2: 30 pts, 3 exact (settled later than u1 -> still Rank 1, ordered after u1)
    await insertSettled('demo', 1, u2.userId, 0, 10, 10);
    await insertSettled('demo', 1, u2.userId, 1, 10, 11);
    await insertSettled('demo', 2, u2.userId, 0, 10, 12);

    // u3: 30 pts, 0 exact (10 * 3 pts) -> Rank 3!
    for (let o = 0; o < 10; o += 1) {
      await insertSettled('demo', 1, u3.userId, o, 3, 20 + o);
    }

    // u4: 0 pts (1 settled incorrect prediction) -> Rank 4 (included!)
    await insertSettled('demo', 1, u4.userId, 0, 0, 30);

    // u5: only void prediction -> excluded from leaderboard
    await pool.query(
      `INSERT INTO predictions (
         match_id, cycle_number, user_id, innings, over_number, bucket,
         status, settled_at, settled_seq
       )
       VALUES ('demo', 1, $1, 1, 0, '0-5', 'void', clock_timestamp(), 6)`,
      [u5.userId],
    );

    // Other match prediction for u4 -> must not bleed into 'demo'
    await insertSettled('other', 1, u4.userId, 0, 10, 1);

    // Page 1 (limit=2, offset=0) authenticated as u4 (who is outside page 1!)
    const page1 = await request(app)
      .get('/api/matches/demo/leaderboard?limit=2&offset=0')
      .set('Authorization', `Bearer ${u4.token}`);
    expect(page1.status).toBe(200);
    expect(page1.headers['cache-control']).toBe('no-store');
    expect(page1.body.totalParticipants).toBe(4);
    expect(page1.body.pagination).toEqual({ limit: 2, offset: 0, hasMore: true });
    expect(page1.body.leaderboard.map((e: { rank: number; name: string; points: number }) => [e.rank, e.name, e.points])).toEqual([
      [1, 'Aarav', 30],
      [1, 'Rahul', 30],
    ]);
    // u4 personal rank is still accurate even though outside page 1
    expect(page1.body.me).toEqual({
      rank: 4,
      points: 0,
      settledPredictions: 1,
      exactPredictions: 0,
      adjacentPredictions: 0,
      incorrectPredictions: 1,
      accuracy: 0,
    });

    // Privacy check: no email, password_hash, or bucket exposed
    const rawJson = JSON.stringify(page1.body);
    expect(rawJson).not.toContain('@example.com');
    expect(rawJson).not.toContain('password');
    expect(rawJson).not.toContain('6-10');

    // Page 2 (limit=2, offset=2)
    const page2 = await request(app).get('/api/matches/demo/leaderboard?limit=2&offset=2');
    expect(page2.status).toBe(200);
    expect(page2.body.pagination).toEqual({ limit: 2, offset: 2, hasMore: false });
    expect(page2.body.leaderboard.map((e: { rank: number; name: string }) => [e.rank, e.name])).toEqual([
      [3, 'Kabir'],
      [4, 'ZeroPts'],
    ]);

    // Offset beyond last page
    const page3 = await request(app).get('/api/matches/demo/leaderboard?limit=2&offset=10')
      .set('Authorization', `Bearer ${u4.token}`);
    expect(page3.status).toBe(200);
    expect(page3.body.totalParticipants).toBe(4);
    expect(page3.body.leaderboard).toEqual([]);
    expect(page3.body.me).toEqual(page1.body.me);
    expect(page3.body.pagination.hasMore).toBe(false);
  });
});
