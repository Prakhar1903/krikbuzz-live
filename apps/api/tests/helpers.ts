import crypto from 'node:crypto';
import type { Pool } from 'pg';
import { createApp } from '../src/app.js';
import type { AppConfig } from '../src/config/env.js';
import { runMigrations } from '../src/db/migrate.js';
import { createDatabasePool } from '../src/db/pool.js';
import { runSeeds } from '../src/db/seed.js';

export const TEST_JWT_SECRET = crypto.randomBytes(32).toString('hex');

function databaseName(url: string): string {
  const parsed = new URL(url);
  // A query parameter can override the database selected by the URL path.
  if (
    !['postgres:', 'postgresql:'].includes(parsed.protocol) ||
    parsed.searchParams.has('database')
  ) {
    throw new Error('Expected a PostgreSQL URL with the database specified in the path.');
  }
  return decodeURIComponent(parsed.pathname.slice(1));
}

export function getTestDatabaseUrl(env: NodeJS.ProcessEnv = process.env): string {
  const url =
    env.TEST_DATABASE_URL?.trim() ||
    'postgresql://krikbuzz:krikbuzz_local_dev@127.0.0.1:5434/krikbuzz_test';

  const name = databaseName(url);
  if (!/^[a-z][a-z0-9_]*_test$/.test(name)) {
    throw new Error('Tests require a dedicated database ending in _test.');
  }
  // Compare names even across host aliases, different roles and forwarded ports.
  if (env.DATABASE_URL && databaseName(env.DATABASE_URL) === name) {
    throw new Error('The test database must be distinct from DATABASE_URL.');
  }

  return url;
}

export function getLocalTestDatabaseUrl(): string {
  const url = new URL(getTestDatabaseUrl());
  const overrides = url.searchParams.getAll('host');
  const local = (host: string) => ['127.0.0.1', 'localhost', '[::1]'].includes(host) || host.startsWith('/');
  if (!local(url.hostname) || overrides.length > 1 || overrides.some((host) => !local(host))) {
    throw new Error('This check requires a local test database.');
  }
  return url.href;
}

export function createTestConfig(overrides: Partial<AppConfig> = {}): AppConfig {
  return {
    nodeEnv: 'test',
    port: 0,
    host: '127.0.0.1',
    databaseUrl: getTestDatabaseUrl(),
    jwtSecret: TEST_JWT_SECRET,
    jwtExpiresIn: 3600,
    clientOrigins: ['http://localhost:5173'],
    trustProxy: false,
    authRateLimitWindowMs: 60_000,
    authRateLimitMax: 200,
    readinessTimeoutMs: 1000,
    logLevel: 'silent',
    simulatorEnabled: false,
    simulatorIntervalMs: 2500,
    simulatorMatchId: 'demo',
    simulatorSeed: 20261221,
    simulatorRecoveryPolicy: 'fail',
    aiProvider: 'gemini',
    geminiApiKey: undefined,
    aiModerationModel: 'gemini-3.5-flash-lite',
    aiModerationTimeoutMs: 8000,
    aiModerationMaxConcurrency: 5,
    aiCommentaryEnabled: false,
    aiCommentaryProvider: 'gemini',
    aiCommentaryModel: 'gemini-3.5-flash-lite',
    cloudflareAccountId: undefined,
    cloudflareApiToken: undefined,
    cloudflareAiModel: '@cf/ibm-granite/granite-4.0-h-micro',
    cloudflareDailyNeuronLimit: 8000,
    aiCommentaryTimeoutMs: 8000,
    aiCommentaryMaxConcurrency: 2,
    aiCommentaryBatchSize: 2,
    aiCommentaryMaxBatchWaitMs: 2800,
    aiCommentaryMaxAttempts: 3,
    aiCommentaryRetryBaseMs: 2000,
    aiCommentaryRetryMaxMs: 30_000,
    aiCommentaryLeaseMs: 30_000,
    aiCommentaryPollMs: 5000,
    aiCommentaryMaxJobAgeMs: 90_000,
    askAiEnabled: false,
    askAiModel: 'gemini-3.5-flash-lite',
    askAiTimeoutMs: 6000,
    askAiMaxConcurrency: 4,
    askRateLimitGuest: 10,
    askRateLimitUser: 20,
    inningsSummaryEnabled: false,
    inningsSummaryModel: 'gemini-3.5-flash-lite',
    inningsSummaryTimeoutMs: 6000,
    inningsSummaryMaxAttempts: 2,
    inningsSummaryLeaseMs: 30_000,
    inningsSummaryPollMs: 3000,
    inningsSummaryRetryBaseMs: 2000,
    inningsSummaryRetryMaxMs: 20_000,
    pushNotificationsEnabled: false,
    pushVapidPublicKey: undefined,
    pushVapidPrivateKey: undefined,
    pushVapidSubject: undefined,
    pushWorkerConcurrency: 4,
    pushWorkerMaxAttempts: 3,
    pushWorkerTimeoutMs: 5000,
    pushWorkerLeaseMs: 30_000,
    pushWorkerPollMs: 5000,
    pushWorkerMaxJobAgeMs: 60_000,
    pushMaxSubscriptionsPerUser: 5,
    ...overrides,
  };
}

export function createTestPool(): Pool {
  return createDatabasePool(getTestDatabaseUrl());
}

async function verifyTestDatabase(client: Pick<Pool, 'query'>): Promise<void> {
  const expected = databaseName(getTestDatabaseUrl());
  const result = await client.query<{ name: string }>('SELECT current_database() AS name');
  if (result.rows[0]?.name !== expected) {
    throw new Error('Connected database differs from the configured test database.');
  }
}

export async function prepareTestDatabase(pool: Pool): Promise<void> {
  await verifyTestDatabase(pool);
  await runMigrations(pool);
  const client = await pool.connect();
  try {
    // Check the exact connection used for the reset, before modifying any data.
    await verifyTestDatabase(client);
    await client.query(
      'TRUNCATE TABLE push_outbox_jobs, push_subscriptions, innings_summaries, commentary_jobs, match_commentary_state, chat_messages, match_chat_state, chat_rate_limit_state, predictions, balls, match_runtime_state, match_cycles, users, matches RESTART IDENTITY',
    );
    await client.query(
      "UPDATE cloudflare_neuron_budget SET quota_day = (CURRENT_TIMESTAMP AT TIME ZONE 'UTC')::date, reserved_neurons = 0, used_neurons = 0, lifetime_requests = 0, lifetime_neurons = 0 WHERE singleton",
    );
  } finally {
    client.release();
  }
  await runSeeds(pool);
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
