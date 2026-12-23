import type { MatchStatus } from '@krikbuzz/shared';
import type { PoolClient } from 'pg';
import type { PredictionBucket, PredictionDbRow } from './predictions.types.js';

export interface PredictionMatchRow {
  readonly id: string;
  readonly team_a: string;
  readonly status: MatchStatus;
  readonly last_seq: string | number;
}

export interface PredictionRuntimeRow {
  readonly cycle_number: number;
  readonly state_json: unknown;
  readonly cycle_status: 'active' | 'completed' | 'aborted';
  readonly last_innings: number | null;
  readonly last_over: number | null;
  readonly last_legal_balls: number | null;
}

export async function lockMatchForPrediction(
  client: PoolClient,
  matchId: string,
): Promise<PredictionMatchRow | null> {
  // Blocking FOR UPDATE (not SKIP LOCKED) serializes prediction submissions with
  // simulator advanceMatch transactions on the authoritative matches row.
  const res = await client.query<PredictionMatchRow>(
    `SELECT id, team_a, status, last_seq
     FROM matches
     WHERE id = $1
     FOR UPDATE`,
    [matchId],
  );
  return res.rows[0] ?? null;
}

export async function readMatchForPrediction(
  client: PoolClient,
  matchId: string,
): Promise<PredictionMatchRow | null> {
  const res = await client.query<PredictionMatchRow>(
    `SELECT id, team_a, status, last_seq
     FROM matches
     WHERE id = $1`,
    [matchId],
  );
  return res.rows[0] ?? null;
}

export async function readRuntimeAndMaxCycle(
  client: PoolClient,
  matchId: string,
): Promise<{
  readonly runtime: PredictionRuntimeRow | null;
  readonly maxCycleNumber: number;
}> {
  // One round trip under the match lock. Check the snapshot against the
  // indexed last delivery, including wides that leave legalBalls unchanged.
  const result = await client.query<PredictionRuntimeRow & { max_cycle: number }>(
    `SELECT c.cycle_number, c.status AS cycle_status, r.state_json,
            b.innings AS last_innings, b.over_number AS last_over,
            b.score_after_legal_balls AS last_legal_balls,
            (SELECT COALESCE(MAX(cycle_number), 0) FROM match_cycles WHERE match_id = m.id) AS max_cycle
     FROM matches m
     LEFT JOIN match_runtime_state r ON r.match_id = m.id
     LEFT JOIN match_cycles c ON c.id = r.cycle_id AND c.match_id = m.id
     LEFT JOIN balls b ON b.match_id = m.id AND b.seq = m.last_seq AND b.cycle_id = c.id
     WHERE m.id = $1`,
    [matchId],
  );
  const row = result.rows[0];
  if (!row) throw new Error('Match disappeared during prediction transaction.');
  return { runtime: row.state_json === null ? null : row, maxCycleNumber: row.max_cycle };
}

export async function insertPrediction(
  client: PoolClient,
  params: {
    readonly matchId: string;
    readonly cycleNumber: number;
    readonly userId: string;
    readonly innings: 1 | 2;
    readonly overNumber: number;
    readonly bucket: PredictionBucket;
  },
): Promise<PredictionDbRow> {
  const res = await client.query<PredictionDbRow>(
    `INSERT INTO predictions (
       match_id, cycle_number, user_id, innings, over_number, bucket
     )
     VALUES ($1, $2, $3, $4, $5, $6)
     RETURNING *`,
    [
      params.matchId,
      params.cycleNumber,
      params.userId,
      params.innings,
      params.overNumber,
      params.bucket,
    ],
  );

  const row = res.rows[0];
  if (!row) {
    throw new Error('Failed to insert prediction.');
  }
  return row;
}

export async function findPendingPredictionForTarget(
  client: PoolClient,
  params: {
    readonly matchId: string;
    readonly cycleNumber: number;
    readonly userId: string;
    readonly innings: 1 | 2;
    readonly overNumber: number;
  },
): Promise<PredictionDbRow | null> {
  const res = await client.query<PredictionDbRow>(
    `SELECT *
     FROM predictions
     WHERE match_id = $1
       AND cycle_number = $2
       AND user_id = $3
       AND innings = $4
       AND over_number = $5
       AND status = 'pending'`,
    [
      params.matchId,
      params.cycleNumber,
      params.userId,
      params.innings,
      params.overNumber,
    ],
  );
  return res.rows[0] ?? null;
}

export async function findRecentSettledPredictions(
  client: PoolClient,
  params: {
    readonly matchId: string;
    readonly userId: string;
    readonly limit: number;
  },
): Promise<PredictionDbRow[]> {
  const res = await client.query<PredictionDbRow>(
    `SELECT *
     FROM predictions
     WHERE match_id = $1
       AND user_id = $2
       AND status IN ('settled', 'void')
     ORDER BY settled_at DESC NULLS LAST, submitted_at DESC
     LIMIT $3`,
    [params.matchId, params.userId, params.limit],
  );
  return res.rows;
}
