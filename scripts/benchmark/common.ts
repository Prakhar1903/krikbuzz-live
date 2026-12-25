import type { Pool, PoolClient } from 'pg';

// List dependents explicitly so an unexpected foreign key still fails closed.
export const RESET_BENCHMARK_SQL = `TRUNCATE TABLE
  push_outbox_jobs, push_subscriptions, commentary_jobs, match_commentary_state, innings_summaries, predictions,
  chat_messages, match_chat_state, match_runtime_state, balls, match_cycles, matches
  RESTART IDENTITY`;

const BENCHMARK_DB_NAME = 'krikbuzz_benchmark';
const ALLOWED_LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '::1', '[::1]']);

function parseDatabaseLocation(url: string): { readonly name: string; readonly host: string } {
  const parsed = new URL(url);
  if (
    !['postgres:', 'postgresql:'].includes(parsed.protocol) ||
    parsed.searchParams.has('database') ||
    parsed.searchParams.getAll('host').some((host) => !host.startsWith('/') && !ALLOWED_LOCAL_HOSTS.has(host))
  ) {
    throw new Error('Expected a PostgreSQL URL with the database specified in the path.');
  }
  return {
    name: decodeURIComponent(parsed.pathname.slice(1)),
    host: parsed.hostname.toLowerCase(),
  };
}

export function getBenchmarkDatabaseUrl(env: NodeJS.ProcessEnv = process.env): string {
  const url =
    env.BENCHMARK_DATABASE_URL?.trim() ||
    'postgresql://krikbuzz:krikbuzz_local_dev@127.0.0.1:5434/krikbuzz_benchmark';

  const { name, host } = parseDatabaseLocation(url);
  if (name !== BENCHMARK_DB_NAME) {
    throw new Error(
      `Benchmark scripts require database "${BENCHMARK_DB_NAME}", got "${name}".`,
    );
  }
  if (!ALLOWED_LOCAL_HOSTS.has(host)) {
    throw new Error(
      `Benchmark scripts require a local database host (localhost/127.0.0.1/::1), got "${host}".`,
    );
  }
  return url;
}

export async function assertBenchmarkDatabase(
  client: Pick<Pool, 'query'> | Pick<PoolClient, 'query'>,
  expected: typeof BENCHMARK_DB_NAME | 'rehearsal_source_test' = BENCHMARK_DB_NAME,
): Promise<void> {
  const res = await client.query<{ name: string }>('SELECT current_database() AS name');
  const actual = res.rows[0]?.name;
  if (actual !== expected) {
    throw new Error(
      `Refusing to run benchmark against "${actual ?? 'unknown'}"; expected "${expected}".`,
    );
  }
}

export function percentile(sortedValues: readonly number[], p: number): number {
  if (sortedValues.length === 0) return 0;
  const idx = Math.min(
    sortedValues.length - 1,
    Math.max(0, Math.ceil((p / 100) * sortedValues.length) - 1),
  );
  return sortedValues[idx] ?? 0;
}

export function round2(value: number): number {
  return Math.round(value * 100) / 100;
}
