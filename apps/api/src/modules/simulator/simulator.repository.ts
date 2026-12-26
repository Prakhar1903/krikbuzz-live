import type { MatchFormat, MatchStatus } from '@krikbuzz/shared';
import type { Pool, PoolClient } from 'pg';
import type { CompletedInningsSummary, FinalizedDelivery, MatchResult } from '../cricket/types.js';
import type { BallDbRow, SnapshotEnvelope } from './simulator.types.js';

export interface LockedMatchRow {
  readonly id: string;
  readonly team_a: string;
  readonly team_b: string;
  readonly match_format: MatchFormat;
  readonly venue: string;
  readonly status: MatchStatus;
  readonly last_seq: string | number;
  readonly tx_started_at: Date | string;
}

export interface RuntimeStateRow {
  readonly match_id: string;
  readonly cycle_id: string;
  readonly cycle_number: number;
  readonly cycle_status: 'active' | 'completed' | 'aborted';
  readonly state_json: unknown;
  readonly rng_state: string | number;
  readonly consecutive_illegal_deliveries: number;
  readonly is_due: boolean;
  readonly next_delivery_in_ms: number;
}

export interface MatchCycleRow {
  readonly id: string;
  readonly cycle_number: number;
  readonly status: 'active' | 'completed' | 'aborted';
}

export async function lockMatch(
  client: PoolClient,
  matchId: string,
  skipLocked: boolean,
): Promise<LockedMatchRow | null> {
  const clause = skipLocked ? 'FOR UPDATE SKIP LOCKED' : 'FOR UPDATE';
  const result = await client.query<LockedMatchRow>(
    `SELECT id, team_a, team_b, match_format, venue, status, last_seq,
            clock_timestamp() AS tx_started_at
     FROM matches
     WHERE id = $1
     ${clause}`,
    [matchId],
  );
  return result.rows[0] ?? null;
}

export async function checkMatchExists(client: PoolClient, matchId: string): Promise<boolean> {
  const result = await client.query<{ exists: boolean }>(
    'SELECT EXISTS(SELECT 1 FROM matches WHERE id = $1) AS exists',
    [matchId],
  );
  return result.rows[0]?.exists === true;
}

export async function findRuntimeState(
  client: PoolClient,
  matchId: string,
): Promise<RuntimeStateRow | null> {
  // Separate SQL statement executed after acquiring the match row lock so
  // due-time evaluation uses current database clock_timestamp().
  const result = await client.query<RuntimeStateRow>(
    `SELECT
       r.match_id,
       r.cycle_id,
       c.cycle_number,
       c.status AS cycle_status,
       r.state_json,
       r.rng_state,
       r.consecutive_illegal_deliveries,
       (r.next_delivery_at <= clock_timestamp()) AS is_due,
       GREATEST(0, CEIL(EXTRACT(EPOCH FROM (r.next_delivery_at - clock_timestamp())) * 1000))::int AS next_delivery_in_ms
     FROM match_runtime_state r
     JOIN match_cycles c ON c.id = r.cycle_id AND c.match_id = r.match_id
     WHERE r.match_id = $1`,
    [matchId],
  );
  return result.rows[0] ?? null;
}

export async function countMatchBalls(client: PoolClient, matchId: string): Promise<number> {
  const result = await client.query<{ count: string }>(
    'SELECT COUNT(*)::text AS count FROM balls WHERE match_id = $1',
    [matchId],
  );
  return Number(result.rows[0]?.count ?? '0');
}

export async function findMaxCycleNumber(client: PoolClient, matchId: string): Promise<number> {
  const result = await client.query<{ max_cycle: number }>(
    'SELECT COALESCE(MAX(cycle_number), 0)::int AS max_cycle FROM match_cycles WHERE match_id = $1',
    [matchId],
  );
  return result.rows[0]?.max_cycle ?? 0;
}

export async function createActiveCycle(
  client: PoolClient,
  matchId: string,
  cycleNumber: number,
): Promise<MatchCycleRow> {
  const result = await client.query<MatchCycleRow>(
    `INSERT INTO match_cycles (match_id, cycle_number, status, started_at)
     VALUES ($1, $2, 'active', clock_timestamp())
     RETURNING id, cycle_number, status`,
    [matchId, cycleNumber],
  );
  const row = result.rows[0];
  if (!row) {
    throw new Error('Failed to create active match cycle.');
  }
  return row;
}

export async function abortCycle(client: PoolClient, cycleId: string): Promise<void> {
  await client.query(
    `UPDATE match_cycles
     SET status = 'aborted',
         ended_at = clock_timestamp()
     WHERE id = $1 AND status = 'active'`,
    [cycleId],
  );
}

export async function completeCycle(
  client: PoolClient,
  cycleId: string,
  summary: {
    readonly result: MatchResult;
    readonly innings: readonly CompletedInningsSummary[];
  },
): Promise<void> {
  await client.query(
    `UPDATE match_cycles
     SET status = 'completed',
         ended_at = clock_timestamp(),
         result_summary = $2::jsonb
     WHERE id = $1`,
    [cycleId, JSON.stringify(summary)],
  );
}

export async function allocateMatchSeq(
  client: PoolClient,
  matchId: string,
  nextStatus: MatchStatus,
): Promise<string | number> {
  // Authoritative atomic sequence allocation under the matches row lock.
  const result = await client.query<{ last_seq: string | number }>(
    `UPDATE matches
     SET last_seq = last_seq + 1,
         status = $2,
         updated_at = clock_timestamp()
     WHERE id = $1
     RETURNING last_seq`,
    [matchId, nextStatus],
  );
  const row = result.rows[0];
  if (!row) {
    throw new Error(`Match ${matchId} disappeared during sequence allocation.`);
  }
  return row.last_seq;
}

export async function insertBallRow(
  client: PoolClient,
  params: {
    readonly matchId: string;
    readonly cycleId: string;
    readonly cycleNumber: number;
    readonly seq: string | number;
    readonly delivery: FinalizedDelivery;
  },
): Promise<BallDbRow> {
  const { delivery } = params;
  const tracking = delivery.tracking;

  const result = await client.query<Omit<BallDbRow, 'cycle_number'>>(
    `INSERT INTO balls (
       match_id, cycle_id, seq, innings, over_number, ball_number,
       batter, non_striker, bowler,
       runs_off_bat, penalty_runs, runs_run, boundary, extras, extras_type, total_runs,
       is_legal, is_wicket, wicket_type, is_free_hit,
       score_after_runs, score_after_wickets, score_after_legal_balls,
       shot_angle, distance, pitch_x, pitch_y, speed_kmh, length, shot_type,
       commentary, commentary_status
     )
     VALUES (
       $1, $2, $3, $4, $5, $6,
       $7, $8, $9,
       $10, $11, $12, $13, $14, $15, $16,
       $17, $18, $19, $20,
       $21, $22, $23,
       $24, $25, $26, $27, $28, $29, $30,
       NULL, 'pending'
     )
     RETURNING *`,
    [
      params.matchId,
      params.cycleId,
      params.seq,
      delivery.innings,
      delivery.over,
      delivery.ball,
      delivery.batterId,
      delivery.nonStrikerId,
      delivery.bowlerId,
      delivery.runsOffBat,
      delivery.penaltyRuns,
      delivery.runsRun,
      delivery.boundary,
      delivery.extras,
      delivery.extrasType,
      delivery.totalRuns,
      delivery.isLegal,
      delivery.isWicket,
      delivery.wicketType,
      delivery.isFreeHit,
      delivery.scoreAfter.runs,
      delivery.scoreAfter.wickets,
      delivery.scoreAfter.legalBalls,
      tracking?.shotAngle ?? null,
      tracking?.distance ?? null,
      tracking?.pitchX ?? null,
      tracking?.pitchY ?? null,
      tracking?.speedKmh ?? null,
      tracking?.length ?? null,
      tracking?.shotType ?? null,
    ],
  );

  const row = result.rows[0];
  if (!row) {
    throw new Error('Failed to insert delivery into balls.');
  }

  return {
    ...row,
    cycle_number: params.cycleNumber,
  };
}

export async function upsertRuntimeState(
  client: PoolClient,
  params: {
    readonly matchId: string;
    readonly cycleId: string;
    readonly snapshot: SnapshotEnvelope;
    readonly rngState: number;
    readonly consecutiveIllegalDeliveries: number;
    readonly intervalMs: number;
    readonly txStartedAt?: Date | string;
  },
): Promise<void> {
  await client.query(
    `INSERT INTO match_runtime_state (
       match_id, cycle_id, state_json, rng_state,
       consecutive_illegal_deliveries, next_delivery_at, updated_at
     )
     VALUES (
       $1, $2, $3::jsonb, $4, $5,
       CASE
         WHEN $7::timestamptz IS NULL THEN clock_timestamp() + ($6 * interval '1 millisecond')
         ELSE GREATEST(
           clock_timestamp() + interval '50 millisecond',
           $7::timestamptz + ($6 * interval '1 millisecond')
         )
       END,
       clock_timestamp()
     )
     ON CONFLICT (match_id) DO UPDATE SET
       cycle_id = EXCLUDED.cycle_id,
       state_json = EXCLUDED.state_json,
       rng_state = EXCLUDED.rng_state,
       consecutive_illegal_deliveries = EXCLUDED.consecutive_illegal_deliveries,
       next_delivery_at = CASE
         WHEN $7::timestamptz IS NULL THEN clock_timestamp() + ($6 * interval '1 millisecond')
         ELSE GREATEST(
           clock_timestamp() + interval '50 millisecond',
           $7::timestamptz + ($6 * interval '1 millisecond')
         )
       END,
       updated_at = clock_timestamp()`,
    [
      params.matchId,
      params.cycleId,
      JSON.stringify(params.snapshot),
      params.rngState,
      params.consecutiveIllegalDeliveries,
      params.intervalMs,
      params.txStartedAt ?? null,
    ],
  );
}

export async function getLatestSeqForMatch(
  pool: Pool,
  matchId: string,
): Promise<string | number | null> {
  const result = await pool.query<{ last_seq: string | number }>(
    'SELECT last_seq FROM matches WHERE id = $1',
    [matchId],
  );
  return result.rows[0]?.last_seq ?? null;
}
