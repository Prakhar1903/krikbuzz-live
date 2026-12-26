import crypto from 'node:crypto';
import type { Pool } from 'pg';

function sortJsonValue(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(sortJsonValue);
  }
  if (value !== null && typeof value === 'object' && !(value instanceof Date)) {
    const sorted: Record<string, unknown> = {};
    for (const key of Object.keys(value as Record<string, unknown>).sort()) {
      sorted[key] = sortJsonValue((value as Record<string, unknown>)[key]);
    }
    return sorted;
  }
  return value;
}

/**
 * Normalizes a Date or PostgreSQL/ISO timestamp string to canonical UTC ISO-8601
 * (`YYYY-MM-DDTHH:mm:ss.sssZ`), ensuring equivalent instants in different time
 * zones (e.g. `+05:30` vs `Z` vs `-08:00`) produce identical strings.
 */
export function normalizeUtcTimestamp(value: string | Date): string {
  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) {
      throw new Error('Invalid Date value for timestamp normalization.');
    }
    return value.toISOString();
  }
  const trimmed = value.trim();
  // Accept PostgreSQL text format ("2026-12-26 05:27:10.123456+00" or "+05:30") or ISO-8601.
  const isoCandidate = trimmed.includes('T') ? trimmed : trimmed.replace(' ', 'T');
  const parsed = new Date(isoCandidate.replace(/([+-]\d{2})$/, '$1:00'));
  if (Number.isNaN(parsed.getTime())) {
    throw new Error(`Invalid timestamp value: ${value}`);
  }
  return parsed.toISOString();
}

export function normalizeRuntimeRowForDigest(
  row: Record<string, unknown> | null,
): Record<string, unknown> | null {
  if (!row) return null;
  const normalized: Record<string, unknown> = { ...row };
  for (const field of ['next_delivery_at', 'updated_at'] as const) {
    const raw = normalized[field];
    if (typeof raw === 'string' || raw instanceof Date) {
      normalized[field] = normalizeUtcTimestamp(raw);
    }
  }
  return sortJsonValue(normalized) as Record<string, unknown>;
}

export function computeRuntimeDigest(row: Record<string, unknown> | null): string | null {
  const normalized = normalizeRuntimeRowForDigest(row);
  if (!normalized) return null;
  return crypto.createHash('sha256').update(JSON.stringify(normalized)).digest('hex');
}

export interface RestoreSnapshot {
  readonly balls: number;
  readonly cycles: number;
  readonly first: number;
  readonly last: number;
  readonly latest: number;
  readonly runtime: Record<string, unknown> | null;
  readonly runtimeDigest: string | null;
  readonly migrations: readonly string[];
}

export async function fetchNormalizedSnapshot(pool: Pool): Promise<RestoreSnapshot> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN READ ONLY');
    await client.query("SET LOCAL TIME ZONE 'UTC'");
    const { rows } = await client.query<{
      balls: number;
      cycles: number;
      first: number;
      last: number;
      latest: number;
      runtime: Record<string, unknown> | null;
      migrations: string[] | null;
    }>(`
      SELECT (SELECT count(*)::int FROM balls) AS balls,
             (SELECT count(*)::int FROM match_cycles) AS cycles,
             (SELECT min(seq)::int FROM balls) AS first,
             (SELECT max(seq)::int FROM balls) AS last,
             m.last_seq::int AS latest,
             (SELECT to_jsonb(r) FROM match_runtime_state r WHERE r.match_id = m.id) AS runtime,
             (SELECT jsonb_agg(filename ORDER BY filename) FROM schema_migrations) AS migrations
      FROM matches m WHERE m.id = 'demo'
    `);
    await client.query('COMMIT');
    const row = rows[0];
    if (!row) {
      throw new Error('Demo match row not found during snapshot.');
    }
    const runtime = normalizeRuntimeRowForDigest(row.runtime);
    return {
      balls: row.balls,
      cycles: row.cycles,
      first: row.first,
      last: row.last,
      latest: row.latest,
      runtime,
      runtimeDigest: computeRuntimeDigest(runtime),
      migrations: row.migrations ?? [],
    };
  } catch (error) {
    try {
      await client.query('ROLLBACK');
    } catch {
      // Preserve original error
    }
    throw error;
  } finally {
    client.release();
  }
}
