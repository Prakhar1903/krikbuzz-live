import type { Pool } from 'pg';
import {
  mapBallRowToPublicBall,
  parsePgBigIntToSafeNumber,
} from '../simulator/simulator.mapper.js';
import type { BallDbRow, PublicBall } from '../simulator/simulator.types.js';
import {
  buildScorecardResponse,
  mapMatchSummaryRow,
  type MatchSummaryRow,
  type PublicMatchWithSummary,
  type ScorecardResponse,
} from './matches.mapper.js';

export async function listMatches(pool: Pool): Promise<PublicMatchWithSummary[]> {
  const result = await pool.query<MatchSummaryRow>(
    `SELECT
       m.id,
       m.team_a,
       m.team_b,
       m.match_format,
       m.venue,
       m.status,
       m.last_seq,
       COALESCE(r.updated_at, m.updated_at) AS updated_at,
       c.cycle_number,
       r.state_json
     FROM matches m
     LEFT JOIN match_runtime_state r ON r.match_id = m.id
     LEFT JOIN match_cycles c ON c.id = r.cycle_id AND c.match_id = m.id
     ORDER BY m.created_at ASC, m.id ASC`,
  );

  return result.rows.map(mapMatchSummaryRow);
}

export async function getMatchHighWaterSeq(
  pool: Pool,
  matchId: string,
): Promise<number | null> {
  const result = await pool.query<{ last_seq: string | number }>(
    'SELECT last_seq FROM matches WHERE id = $1',
    [matchId],
  );
  const row = result.rows[0];
  if (!row) return null;
  return parsePgBigIntToSafeNumber(row.last_seq, 'matches.last_seq');
}

export async function fetchBallBatch(
  pool: Pool,
  params: {
    readonly matchId: string;
    readonly afterSeq: number;
    readonly highWaterSeq: number;
    readonly limit: number;
  },
): Promise<PublicBall[]> {
  const result = await pool.query<BallDbRow>(
    `SELECT
       b.*,
       c.cycle_number
     FROM balls b
     JOIN match_cycles c ON c.id = b.cycle_id AND c.match_id = b.match_id
     WHERE b.match_id = $1
       AND b.seq > $2
       AND b.seq <= $3
     ORDER BY b.seq ASC
     LIMIT $4`,
    [params.matchId, params.afterSeq, params.highWaterSeq, params.limit],
  );

  return result.rows.map(mapBallRowToPublicBall);
}

export async function getScorecardSnapshot(
  pool: Pool,
  matchId: string,
): Promise<ScorecardResponse | null> {
  const client = await pool.connect();

  try {
    // Use REPEATABLE READ READ ONLY so matches.last_seq, match_runtime_state,
    // and recent balls are read from one consistent PostgreSQL MVCC snapshot.
    await client.query('BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');

    const matchRes = await client.query<
      MatchSummaryRow & { readonly cycle_id: string | null }
    >(
      `SELECT
         m.id,
         m.team_a,
         m.team_b,
         m.match_format,
         m.venue,
         m.status,
         m.last_seq,
         COALESCE(r.updated_at, m.updated_at) AS updated_at,
         r.cycle_id,
         c.cycle_number,
         r.state_json
       FROM matches m
       LEFT JOIN match_runtime_state r ON r.match_id = m.id
       LEFT JOIN match_cycles c ON c.id = r.cycle_id AND c.match_id = m.id
       WHERE m.id = $1`,
      [matchId],
    );

    const matchRow = matchRes.rows[0];
    if (!matchRow) {
      await client.query('ROLLBACK');
      return null;
    }

    let recentDeliveries: PublicBall[] = [];
    if (matchRow.cycle_id) {
      const latestSeq = parsePgBigIntToSafeNumber(matchRow.last_seq, 'matches.last_seq');
      const ballsRes = await client.query<BallDbRow>(
        `SELECT
           b.*,
           c.cycle_number
         FROM balls b
         JOIN match_cycles c ON c.id = b.cycle_id AND c.match_id = b.match_id
         WHERE b.match_id = $1
           AND b.cycle_id = $2
           AND b.seq <= $3
         ORDER BY b.seq DESC
         LIMIT 12`,
        [matchId, matchRow.cycle_id, latestSeq],
      );
      recentDeliveries = ballsRes.rows.map(mapBallRowToPublicBall).reverse();
    }

    await client.query('COMMIT');

    return buildScorecardResponse({
      matchRow,
      cycleId: matchRow.cycle_id,
      cycleNumber: matchRow.cycle_number,
      stateJson: matchRow.state_json,
      recentDeliveries,
    });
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
