import crypto from 'node:crypto';
import type { Pool } from 'pg';
import { createApp } from '../src/app.js';
import type { AppConfig } from '../src/config/env.js';
import { runMigrations } from '../src/db/migrate.js';
import { createDatabasePool } from '../src/db/pool.js';
import { runSeeds } from '../src/db/seed.js';

export const TEST_JWT_SECRET = crypto.randomBytes(32).toString('hex');

export function getTestDatabaseUrl(): string {
  const url =
    process.env.TEST_DATABASE_URL?.trim() ||
    'postgresql://krikbuzz:krikbuzz_local_dev@127.0.0.1:5434/krikbuzz_test';

  const parsed = new URL(url);
  const dbName = parsed.pathname.replace(/^\//, '');
  if (!dbName.toLowerCase().includes('test')) {
    throw new Error(
      `Refusing to run destructive integration tests against non-test database "${dbName}".`,
    );
  }

  return url;
}

export function createTestConfig(overrides: Partial<AppConfig> = {}): AppConfig {
  return {
    nodeEnv: 'test',
    port: 0,
    host: '127.0.0.1',
    databaseUrl: getTestDatabaseUrl(),
    jwtSecret: TEST_JWT_SECRET,
    jwtExpiresIn: '1h',
    clientOrigins: ['http://localhost:5173'],
    trustProxy: false,
    authRateLimitWindowMs: 60_000,
    authRateLimitMax: 200,
    readinessTimeoutMs: 1000,
    logLevel: 'silent',
    ...overrides,
  };
}

export function createTestPool(): Pool {
  return createDatabasePool(getTestDatabaseUrl());
}

export async function prepareTestDatabase(pool: Pool): Promise<void> {
  await runMigrations(pool);
  await resetTestData(pool);
  await runSeeds(pool);
}

export async function resetTestData(pool: Pool): Promise<void> {
  await pool.query('TRUNCATE TABLE balls, match_cycles, users, matches RESTART IDENTITY CASCADE');
}

export function createTestApp(pool: Pool, overrides: Partial<AppConfig> = {}) {
  return createApp({
    config: createTestConfig(overrides),
    pool,
  });
}

export function createUnavailablePool(): Pool {
  return createDatabasePool('postgresql://krikbuzz:invalid@127.0.0.1:1/krikbuzz_unavailable');
}
