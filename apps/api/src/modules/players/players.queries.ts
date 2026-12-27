import type { MatchFormat, MatchStatus } from '@krikbuzz/shared';
import type { Pool } from 'pg';
import { getPlayer, getTeam } from '../cricket/index.js';
import type { CompletedInningsSummary, MatchResult } from '../cricket/types.js';
import {
  parsePgBigIntToSafeNumber,
  unwrapAndValidateSnapshot,
} from '../simulator/simulator.mapper.js';
import {
  buildCurrentMatchRecord,
  buildRecentForm,
  type CompletedCycleRecord,
} from './players.stats.js';
import type { PlayerProfileResponse } from './players.types.js';

interface MatchRuntimeRow {
  readonly id: string;
  readonly match_format: MatchFormat;
  readonly status: MatchStatus;
  readonly last_seq: string | number;
  readonly cycle_id: string | null;
  readonly cycle_number: number | null;
  readonly state_json: unknown | null;
}

interface CompletedCycleRow {
  readonly id: string;
  readonly cycle_number: number;
  readonly ended_at: Date | string | null;
  readonly result_summary: {
    readonly result?: MatchResult;
    readonly innings?: readonly CompletedInningsSummary[];
  } | null;
}

function toIsoOrNull(value: Date | string | null): string | null {
  if (!value) return null;
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

export async function getPlayerProfileSnapshot(
  pool: Pool,
  params: {
    readonly matchId: string;
    readonly playerId: string;
    readonly limit: number;
  },
): Promise<{ status: 'ok'; profile: PlayerProfileResponse } | { status: 'match_not_found' } | { status: 'player_not_found' }> {
  let player;
  try {
    player = getPlayer(params.playerId);
  } catch {
    return { status: 'player_not_found' };
  }

  const client = await pool.connect();
  try {
    await client.query('BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');

    const matchRes = await client.query<MatchRuntimeRow>(
      `SELECT
         m.id,
         m.match_format,
         m.status,
         m.last_seq,
         r.cycle_id,
         c.cycle_number,
         r.state_json
       FROM matches m
       LEFT JOIN match_runtime_state r ON r.match_id = m.id
       LEFT JOIN match_cycles c ON c.id = r.cycle_id AND c.match_id = m.id
       WHERE m.id = $1`,
      [params.matchId],
    );

    const matchRow = matchRes.rows[0];
    if (!matchRow) {
      await client.query('ROLLBACK');
      return { status: 'match_not_found' };
    }

    // Bounded, indexed read of the latest completed cycles only (excludes aborted/active).
    const cyclesRes = await client.query<CompletedCycleRow>(
      `SELECT id, cycle_number, ended_at, result_summary
       FROM match_cycles
       WHERE match_id = $1
         AND status = 'completed'
         AND result_summary IS NOT NULL
       ORDER BY cycle_number DESC
       LIMIT $2`,
      [params.matchId, params.limit],
    );

    await client.query('COMMIT');

    let thisMatch = null;
    if (matchRow.state_json !== null) {
      try {
        const state = unwrapAndValidateSnapshot(matchRow.state_json, matchRow.id);
        thisMatch = buildCurrentMatchRecord(player, state, matchRow.cycle_id);
      } catch {
        thisMatch = null;
      }
    }

    const completedCycles: CompletedCycleRecord[] = cyclesRes.rows
      .filter((row) => Array.isArray(row.result_summary?.innings))
      .map((row) => ({
        id: row.id,
        cycleNumber: row.cycle_number,
        endedAt: toIsoOrNull(row.ended_at),
        result: row.result_summary?.result ?? null,
        innings: row.result_summary?.innings ?? [],
      }));

    const recentForm = buildRecentForm(player, completedCycles);
    const team = getTeam(player.teamId);

    return {
      status: 'ok',
      profile: {
        match: {
          id: matchRow.id,
          format: matchRow.match_format,
          status: matchRow.status,
          cycleId: matchRow.cycle_id,
          cycleNumber: matchRow.cycle_number,
          asOfSeq: parsePgBigIntToSafeNumber(matchRow.last_seq, 'matches.last_seq'),
          simulated: true,
        },
        player: {
          id: player.id,
          name: player.name,
          teamId: player.teamId,
          teamName: team.name,
          battingOrder: player.battingOrder,
          role: player.role,
          canBowl: player.canBowl,
          bowlingStyle: player.bowlingStyle,
        },
        scope: {
          requestedLimit: params.limit,
          completedCyclesSampled: completedCycles.length,
        },
        thisMatch,
        recentForm,
      },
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
