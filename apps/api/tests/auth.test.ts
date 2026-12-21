import crypto from 'node:crypto';
import jwt from 'jsonwebtoken';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Pool } from 'pg';
import { runAdminSeed } from '../src/db/seed-admin.js';
import { signAccessToken } from '../src/utils/jwt.js';
import { TEST_JWT_SECRET, createTestApp, createTestPool, prepareTestDatabase } from './helpers.js';

function randomPassword(): string {
  return `Test!${crypto.randomBytes(10).toString('hex')}`;
}

describe('Authentication, authorization, concurrency, and rate limiting', () => {
  let pool: Pool;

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

  it('6. Valid signup succeeds', async () => {
    const app = createTestApp(pool);
    const res = await request(app).post('/api/auth/signup').send({
      name: 'Cricket Fan',
      email: 'fan@example.com',
      password: randomPassword(),
    });

    expect(res.status).toBe(201);
    expect(res.body.user).toMatchObject({
      name: 'Cricket Fan',
      email: 'fan@example.com',
      role: 'fan',
    });
    expect(typeof res.body.user.id).toBe('string');
  });

  it('7. Signup returns a token', async () => {
    const app = createTestApp(pool);
    const res = await request(app).post('/api/auth/signup').send({
      name: 'Token Fan',
      email: 'tokenfan@example.com',
      password: randomPassword(),
    });

    expect(res.status).toBe(201);
    expect(typeof res.body.token).toBe('string');
    expect(res.body.token.split('.')).toHaveLength(3);
  });

  it('8. Password hash is never returned', async () => {
    const app = createTestApp(pool);
    const password = randomPassword();
    const signupRes = await request(app).post('/api/auth/signup').send({
      name: 'Safe Fan',
      email: 'safefan@example.com',
      password,
    });

    expect(signupRes.status).toBe(201);
    expect(JSON.stringify(signupRes.body)).not.toContain('password_hash');
    expect(JSON.stringify(signupRes.body)).not.toContain('passwordHash');
    expect(JSON.stringify(signupRes.body)).not.toContain(password);

    const meRes = await request(app)
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${signupRes.body.token}`);

    expect(meRes.status).toBe(200);
    expect(JSON.stringify(meRes.body)).not.toContain('password_hash');
    expect(JSON.stringify(meRes.body)).not.toContain('passwordHash');
  });

  it('9. Stored password uses secure hashing', async () => {
    const app = createTestApp(pool);
    const password = randomPassword();
    const res = await request(app).post('/api/auth/signup').send({
      name: 'Hash Fan',
      email: 'hashfan@example.com',
      password,
    });
    expect(res.status).toBe(201);

    const dbRes = await pool.query<{ password_hash: string }>(
      "SELECT password_hash FROM users WHERE email = 'hashfan@example.com'",
    );
    const hash = dbRes.rows[0]?.password_hash ?? '';
    expect(hash).toMatch(/^\$argon2id\$/);
    expect(hash).not.toBe(password);
  });

  it('10. Duplicate email returns 409', async () => {
    const app = createTestApp(pool);
    const payload = {
      name: 'Dup Fan',
      email: 'dup@example.com',
      password: randomPassword(),
    };

    const first = await request(app).post('/api/auth/signup').send(payload);
    expect(first.status).toBe(201);

    const second = await request(app).post('/api/auth/signup').send(payload);
    expect(second.status).toBe(409);
    expect(second.body.error.code).toBe('EMAIL_ALREADY_EXISTS');
  });

  it('11. Email normalization works', async () => {
    const app = createTestApp(pool);
    const password = randomPassword();
    const signupRes = await request(app).post('/api/auth/signup').send({
      name: 'Norm Fan',
      email: '  MiXeD.Case@Example.COM  ',
      password,
    });

    expect(signupRes.status).toBe(201);
    expect(signupRes.body.user.email).toBe('mixed.case@example.com');

    const loginRes = await request(app).post('/api/auth/login').send({
      email: 'MIXED.CASE@example.com',
      password,
    });
    expect(loginRes.status).toBe(200);
    expect(loginRes.body.user.email).toBe('mixed.case@example.com');
  });

  it('12. Invalid email is rejected', async () => {
    const app = createTestApp(pool);
    const res = await request(app).post('/api/auth/signup').send({
      name: 'Bad Email',
      email: 'not-an-email',
      password: randomPassword(),
    });

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('13. Simultaneous signup requests create one user', async () => {
    const app = createTestApp(pool);
    const payload = {
      name: 'Race Fan',
      email: 'concurrent@example.com',
      password: randomPassword(),
    };

    const responses = await Promise.all(
      Array.from({ length: 5 }, () => request(app).post('/api/auth/signup').send(payload)),
    );

    const createdCount = responses.filter((r) => r.status === 201).length;
    const conflictCount = responses.filter((r) => r.status === 409).length;

    expect(createdCount).toBe(1);
    expect(conflictCount).toBe(4);

    const countRes = await pool.query<{ count: string }>(
      "SELECT COUNT(*)::text AS count FROM users WHERE email = 'concurrent@example.com'",
    );
    expect(countRes.rows[0]?.count).toBe('1');
  });

  it('14. Short password is rejected', async () => {
    const app = createTestApp(pool);
    const res = await request(app).post('/api/auth/signup').send({
      name: 'Short Pass',
      email: 'shortpass@example.com',
      password: '123',
    });

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('15. Invalid name is rejected', async () => {
    const app = createTestApp(pool);
    const res = await request(app).post('/api/auth/signup').send({
      name: 'A',
      email: 'shortname@example.com',
      password: randomPassword(),
    });

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('16. Client-supplied admin role is ignored', async () => {
    const app = createTestApp(pool);
    const res = await request(app).post('/api/auth/signup').send({
      name: 'Sneaky User',
      email: 'sneaky@example.com',
      password: randomPassword(),
      role: 'admin',
      isAdmin: true,
    });

    expect(res.status).toBe(201);
    expect(res.body.user.role).toBe('fan');

    const dbRes = await pool.query<{ role: string }>(
      "SELECT role FROM users WHERE email = 'sneaky@example.com'",
    );
    expect(dbRes.rows[0]?.role).toBe('fan');
  });

  it('17. Valid login succeeds', async () => {
    const app = createTestApp(pool);
    const password = randomPassword();
    await request(app).post('/api/auth/signup').send({
      name: 'Login Fan',
      email: 'loginfan@example.com',
      password,
    });

    const res = await request(app).post('/api/auth/login').send({
      email: 'loginfan@example.com',
      password,
    });

    expect(res.status).toBe(200);
    expect(typeof res.body.token).toBe('string');
    expect(res.body.user.email).toBe('loginfan@example.com');
  });

  it('18. Incorrect password returns 401', async () => {
    const app = createTestApp(pool);
    await request(app).post('/api/auth/signup').send({
      name: 'Wrong Pass Fan',
      email: 'wrongpass@example.com',
      password: randomPassword(),
    });

    const res = await request(app).post('/api/auth/login').send({
      email: 'wrongpass@example.com',
      password: randomPassword(),
    });

    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('INVALID_CREDENTIALS');
  });

  it('19. Unknown email returns 401', async () => {
    const app = createTestApp(pool);
    const res = await request(app).post('/api/auth/login').send({
      email: 'nobody@example.com',
      password: randomPassword(),
    });

    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('INVALID_CREDENTIALS');
  });

  it('20. Login errors are consistent', async () => {
    const app = createTestApp(pool);
    await request(app).post('/api/auth/signup').send({
      name: 'Consistent Fan',
      email: 'consistent@example.com',
      password: randomPassword(),
    });

    const wrongPass = await request(app).post('/api/auth/login').send({
      email: 'consistent@example.com',
      password: randomPassword(),
    });
    const unknownEmail = await request(app).post('/api/auth/login').send({
      email: 'unknown.consistent@example.com',
      password: randomPassword(),
    });

    expect(wrongPass.status).toBe(401);
    expect(unknownEmail.status).toBe(401);
    expect(wrongPass.body).toEqual(unknownEmail.body);
  });

  it('21. Missing login fields are rejected', async () => {
    const app = createTestApp(pool);
    const res = await request(app).post('/api/auth/login').send({});
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('22. Valid token accesses /api/auth/me', async () => {
    const app = createTestApp(pool);
    const signupRes = await request(app).post('/api/auth/signup').send({
      name: 'Me Fan',
      email: 'mefan@example.com',
      password: randomPassword(),
    });

    const res = await request(app)
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${signupRes.body.token}`);

    expect(res.status).toBe(200);
    expect(res.body.user).toEqual(signupRes.body.user);
  });

  it('23. Missing token is rejected', async () => {
    const app = createTestApp(pool);
    const res = await request(app).get('/api/auth/me');
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('UNAUTHORIZED');
  });

  it('24. Invalid token is rejected', async () => {
    const app = createTestApp(pool);
    const res = await request(app)
      .get('/api/auth/me')
      .set('Authorization', 'Bearer not-a-real-jwt');
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('INVALID_TOKEN');
  });

  it('25. Expired token is rejected', async () => {
    const app = createTestApp(pool);
    const signupRes = await request(app).post('/api/auth/signup').send({
      name: 'Expired Fan',
      email: 'expired@example.com',
      password: randomPassword(),
    });

    const expiredToken = jwt.sign({ role: 'fan' }, TEST_JWT_SECRET, {
      algorithm: 'HS256',
      subject: signupRes.body.user.id,
      expiresIn: -10,
    });

    const res = await request(app)
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${expiredToken}`);
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('INVALID_TOKEN');
  });

  it('26. Tampered token is rejected', async () => {
    const app = createTestApp(pool);
    const signupRes = await request(app).post('/api/auth/signup').send({
      name: 'Tamper Fan',
      email: 'tamper@example.com',
      password: randomPassword(),
    });

    const parts = (signupRes.body.token as string).split('.');
    const tamperedPayload = Buffer.from(
      JSON.stringify({ sub: signupRes.body.user.id, role: 'admin' }),
    ).toString('base64url');
    const tamperedToken = `${parts[0]}.${tamperedPayload}.${parts[2]}`;

    const res = await request(app)
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${tamperedToken}`);
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('INVALID_TOKEN');
  });

  it('27. Nonexistent user token is rejected', async () => {
    const app = createTestApp(pool);
    const token = signAccessToken(
      { userId: crypto.randomUUID(), role: 'fan' },
      TEST_JWT_SECRET,
      3600,
    );

    const res = await request(app).get('/api/auth/me').set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('INVALID_TOKEN');
  });

  it('28. Guest cannot access admin status', async () => {
    const app = createTestApp(pool);
    const res = await request(app).get('/api/admin/status');
    expect(res.status).toBe(401);
  });

  it('29. Fan cannot access admin status', async () => {
    const app = createTestApp(pool);
    const signupRes = await request(app).post('/api/auth/signup').send({
      name: 'Regular Fan',
      email: 'regularfan@example.com',
      password: randomPassword(),
    });

    const res = await request(app)
      .get('/api/admin/status')
      .set('Authorization', `Bearer ${signupRes.body.token}`);
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('FORBIDDEN');
  });

  it('30. Admin can access admin status', async () => {
    const adminPassword = randomPassword();
    await runAdminSeed(pool, {
      ADMIN_EMAIL: 'real.admin@example.com',
      ADMIN_PASSWORD: adminPassword,
    });

    const app = createTestApp(pool);
    const loginRes = await request(app).post('/api/auth/login').send({
      email: 'real.admin@example.com',
      password: adminPassword,
    });
    expect(loginRes.status).toBe(200);
    expect(loginRes.body.user.role).toBe('admin');

    const statusRes = await request(app)
      .get('/api/admin/status')
      .set('Authorization', `Bearer ${loginRes.body.token}`);
    expect(statusRes.status).toBe(200);
    expect(statusRes.body.status).toBe('ok');
    expect(statusRes.body.database).toBe('connected');
    expect(JSON.stringify(statusRes.body)).not.toContain(TEST_JWT_SECRET);
  });

  it('31. Server-side role changes are respected', async () => {
    const app = createTestApp(pool);
    const signupRes = await request(app).post('/api/auth/signup').send({
      name: 'Role Change User',
      email: 'rolechange@example.com',
      password: randomPassword(),
    });
    const token = signupRes.body.token as string;
    const userId = signupRes.body.user.id as string;

    const beforePromote = await request(app)
      .get('/api/admin/status')
      .set('Authorization', `Bearer ${token}`);
    expect(beforePromote.status).toBe(403);

    await pool.query("UPDATE users SET role = 'admin' WHERE id = $1", [userId]);

    const afterPromote = await request(app)
      .get('/api/admin/status')
      .set('Authorization', `Bearer ${token}`);
    expect(afterPromote.status).toBe(200);

    await pool.query("UPDATE users SET role = 'fan' WHERE id = $1", [userId]);

    const afterDemote = await request(app)
      .get('/api/admin/status')
      .set('Authorization', `Bearer ${token}`);
    expect(afterDemote.status).toBe(403);
  });

  it('35. Authentication rate limit returns HTTP 429', async () => {
    const limitedApp = createTestApp(pool, {
      authRateLimitWindowMs: 60_000,
      authRateLimitMax: 3,
    });

    const password = randomPassword();
    const r1 = await request(limitedApp).post('/api/auth/login').send({
      email: 'ratelimit@example.com',
      password,
    });
    const r2 = await request(limitedApp).post('/api/auth/login').send({
      email: 'ratelimit@example.com',
      password,
    });
    const r3 = await request(limitedApp).post('/api/auth/login').send({
      email: 'ratelimit@example.com',
      password,
    });
    const r4 = await request(limitedApp).post('/api/auth/login').send({
      email: 'ratelimit@example.com',
      password,
    });

    expect(r1.status).toBe(401);
    expect(r2.status).toBe(401);
    expect(r3.status).toBe(401);
    expect(r4.status).toBe(429);
    expect(r4.body.error.code).toBe('RATE_LIMITED');
  });

  it('38. SQL injection-like inputs are handled safely', async () => {
    const app = createTestApp(pool);
    const injectionEmail = "' OR '1'='1' --@example.com";
    const password = randomPassword();

    const signupRes = await request(app).post('/api/auth/signup').send({
      name: "O'Connor; DROP TABLE users;--",
      email: 'sqli@example.com',
      password,
    });
    expect(signupRes.status).toBe(201);
    expect(signupRes.body.user.name).toBe("O'Connor; DROP TABLE users;--");

    // Malformed SQLi email is rejected at validation layer (400)
    const loginEmailRes = await request(app).post('/api/auth/login').send({
      email: injectionEmail,
      password,
    });
    expect([400, 401]).toContain(loginEmailRes.status);

    // SQLi password payload is safely parameterized and fails authentication (401)
    const loginPasswordRes = await request(app).post('/api/auth/login').send({
      email: 'sqli@example.com',
      password: "' OR '1'='1' --",
    });
    expect(loginPasswordRes.status).toBe(401);

    const tableCheck = await pool.query<{ count: string }>(
      'SELECT COUNT(*)::text AS count FROM users',
    );
    expect(tableCheck.rows[0]?.count).toBe('1');
  });
});
