import type { Pool } from 'pg';
import type { MatchFormat, MatchStatus, PublicMatch } from '@krikbuzz/shared';

interface MatchRow {
  id: string;
  team_a: string;
  team_b: string;
  match_format: MatchFormat;
  venue: string;
  status: MatchStatus;
}

export async function listMatches(pool: Pool): Promise<PublicMatch[]> {
  const result = await pool.query<MatchRow>(
    `SELECT id, team_a, team_b, match_format, venue, status
     FROM matches
     ORDER BY created_at ASC, id ASC`,
  );

  return result.rows.map((row) => ({
    id: row.id,
    teamA: row.team_a,
    teamB: row.team_b,
    format: row.match_format,
    venue: row.venue,
    status: row.status,
  }));
}
