import { Client } from 'pg';
import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';
import { loadAppConfig } from '../src/config/env.js';
import { createLogger } from '../src/config/logger.js';
import { createDatabasePool } from '../src/db/pool.js';
import {
  createTestApp,
  createTestPool,
  getTestDatabaseUrl,
  prepareTestDatabase,
  TEST_JWT_SECRET,
} from './helpers.js';

describe('JWT lifetime at startup', () => {
  const env = { DATABASE_URL: 'postgresql://localhost/dev', JWT_SECRET: TEST_JWT_SECRET };
  it.each(['', 'invalid-duration', '-1h', '0s', '60', '0.5s', '9999999999999999w'])(
    'rejects %j before accepting requests',
    (value) => {
      expect(() => loadAppConfig({ ...env, JWT_EXPIRES_IN: value })).toThrow(/JWT_EXPIRES_IN/);
    },
  );

  it('passes positive whole seconds to the signer', () => {
    expect(loadAppConfig(env).jwtExpiresIn).toBe(3600);
    expect(loadAppConfig({ ...env, JWT_EXPIRES_IN: '30m' }).jwtExpiresIn).toBe(1800);
  });
});

describe('before migrating or resetting test data', () => {
  it.each(['contest', 'latest', 'krikbuzz_dev', 'production', 'my_test_backup'])(
    'refuses the database %s',
    (name) => {
      expect(() =>
        getTestDatabaseUrl({ TEST_DATABASE_URL: 'postgres://localhost/' + name }),
      ).toThrow(/_test/);
    },
  );

  it('rejects the application database even through a different host alias', () => {
    expect(() =>
      getTestDatabaseUrl({
        TEST_DATABASE_URL: 'postgres://localhost/krikbuzz_test',
        DATABASE_URL: 'postgresql://app@127.0.0.1:5432/krikbuzz%5Ftest',
      }),
    ).toThrow(/distinct/);
  });

  it('refuses a query parameter overriding the selected database', () => {
    expect(() =>
      getTestDatabaseUrl({
        TEST_DATABASE_URL: 'postgres://localhost/krikbuzz_test?database=other',
      }),
    ).toThrow(/path/);
  });

  it('checks the actual PostgreSQL database before migrations', async () => {
    const pool = createTestPool();
    try {
      const actual = await pool.query('SELECT current_database() AS name');
      const other = new URL(getTestDatabaseUrl());
      other.pathname = '/' + actual.rows[0].name + '_other_test';
      vi.stubEnv('TEST_DATABASE_URL', other.href);
      await expect(prepareTestDatabase(pool)).rejects.toThrow(/Connected database differs/);
    } finally {
      vi.unstubAllEnvs();
      await pool.end();
    }
  });
});

it('survives loss of an established idle connection and reconnects on readiness', async () => {
  const url = getTestDatabaseUrl();
  const logger = createLogger('silent');
  const warning = vi.spyOn(logger, 'warn');
  const pool = createDatabasePool(url, logger);
  const admin = new Client({ connectionString: url });
  try {
    await admin.connect();
    const app = createTestApp(pool);
    const session = await pool.query<{ pid: number }>('SELECT pg_backend_pid() AS pid');
    const pid = session.rows[0]?.pid;
    expect(pid).toBeTypeOf('number');
    // Terminate only this test's own idle session, never the database service.
    await admin.query('SELECT pg_terminate_backend($1)', [pid]);
    await vi.waitFor(() => expect(warning).toHaveBeenCalled(), { timeout: 5000 });
    await request(app).get('/api/health').expect(200, { status: 'ok' });
    await request(app).get('/api/readiness').expect(200);
    const replacement = await pool.query('SELECT pg_backend_pid() AS pid');
    expect(replacement.rows[0].pid).not.toBe(pid);
  } finally {
    await admin.end();
    await pool.end();
  }
});
