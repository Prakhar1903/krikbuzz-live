import type { MatchFormat, MatchStatus } from '@krikbuzz/shared';
import type { Pool } from 'pg';
import type { MatchState } from '../cricket/types.js';
import {
  mapBallRowToPublicBall,
  parsePgBigIntToSafeNumber,
  unwrapAndValidateSnapshot,
} from '../simulator/simulator.mapper.js';
import type { BallDbRow, PublicBall } from '../simulator/simulator.types.js';

export interface AskMatchSnapshot {
  readonly matchId: string;
  readonly teamA: string;
  readonly teamB: string;
  readonly format: MatchFormat;
  readonly venue: string;
  readonly matchStatus: MatchStatus;
  readonly cycleId: string | null;
  readonly cycleNumber: number | null;
  readonly asOfSeq: number;
  readonly matchState: MatchState | null;
  readonly balls: readonly PublicBall[];
}

interface SnapshotMatchRow {
  readonly id: string;
  readonly team_a: string;
  readonly team_b: string;
  readonly match_format: MatchFormat;
  readonly venue: string;
  readonly status: MatchStatus;
  readonly last_seq: string | number;
  readonly cycle_id: string | null;
  readonly cycle_number: number | null;
  readonly state_json: unknown;
}

export async function readAskMatchSnapshot(
  pool: Pool,
  matchId: string,
  includeDeliveries = true,
): Promise<AskMatchSnapshot | null> {
  const client = await pool.connect();
  try {
    // Consistent MVCC snapshot so MatchState and cycle deliveries share the exact same seq.
    await client.query('BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');

    const matchRes = await client.query<SnapshotMatchRow>(
      `SELECT
         m.id,
         m.team_a,
         m.team_b,
         m.match_format,
         m.venue,
         m.status,
         m.last_seq,
         r.cycle_id,
         c.cycle_number,
         r.state_json
       FROM matches m
       LEFT JOIN match_runtime_state r ON r.match_id = m.id
       LEFT JOIN match_cycles c ON c.id = r.cycle_id AND c.match_id = m.id
       WHERE m.id = $1`,
      [matchId],
    );

    const row = matchRes.rows[0];
    if (!row) {
      await client.query('ROLLBACK');
      return null;
    }

    const asOfSeq = parsePgBigIntToSafeNumber(row.last_seq, 'matches.last_seq');
    let matchState: MatchState | null = null;
    if (row.state_json !== null && row.state_json !== undefined) {
      try {
        matchState = unwrapAndValidateSnapshot(row.state_json, matchId);
      } catch {
        matchState = null;
      }
    }

    let balls: PublicBall[] = [];
    if (includeDeliveries && row.cycle_id) {
      const ballsRes = await client.query<BallDbRow>(
        `SELECT
           b.*,
           c.cycle_number
         FROM balls b
         JOIN match_cycles c ON c.id = b.cycle_id AND c.match_id = b.match_id
         WHERE b.match_id = $1
           AND b.cycle_id = $2
           AND b.seq <= $3
         ORDER BY b.seq ASC`,
        [matchId, row.cycle_id, asOfSeq],
      );
      balls = ballsRes.rows.map(mapBallRowToPublicBall);
    }

    await client.query('COMMIT');

    return {
      matchId: row.id,
      teamA: row.team_a,
      teamB: row.team_b,
      format: row.match_format,
      venue: row.venue,
      matchStatus: row.status,
      cycleId: row.cycle_id,
      cycleNumber: row.cycle_number ?? matchState?.cycleNumber ?? null,
      asOfSeq,
      matchState,
      balls,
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
