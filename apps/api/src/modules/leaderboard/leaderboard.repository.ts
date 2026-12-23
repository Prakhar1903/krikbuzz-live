import type { PoolClient } from 'pg';

export interface RankedParticipantDbRow {
  readonly rank: string | number;
  readonly user_id: string;
  readonly name: string;
  readonly points: string | number;
  readonly settled_predictions: string | number;
  readonly exact_predictions: string | number;
  readonly adjacent_predictions: string | number;
  readonly incorrect_predictions: string | number;
}

export async function readMatchSeqForLeaderboard(
  client: PoolClient,
  matchId: string,
): Promise<string | number | null> {
  const res = await client.query<{ last_seq: string | number }>(
    'SELECT last_seq FROM matches WHERE id = $1',
    [matchId],
  );
  return res.rows[0]?.last_seq ?? null;
}

export async function queryLeaderboardPage(
  client: PoolClient,
  params: {
    readonly matchId: string;
    readonly limit: number;
    readonly offset: number;
    readonly userId: string | null;
  },
): Promise<{
  readonly totalParticipants: string;
  readonly rows: RankedParticipantDbRow[];
  readonly personal: Omit<RankedParticipantDbRow, 'name'> | null;
}> {
  // Compute ranks once and reuse them for the page, count, and personal row.
  const result = await client.query<{
    total: string;
    entries: RankedParticipantDbRow[];
    personal: Omit<RankedParticipantDbRow, 'name'> | null;
  }>(
    `WITH aggregated AS (
       SELECT
         p.user_id,
         SUM(p.points_awarded) AS points,
         COUNT(*) AS settled_predictions,
         COUNT(*) FILTER (WHERE p.points_awarded = 10) AS exact_predictions,
         COUNT(*) FILTER (WHERE p.points_awarded = 3) AS adjacent_predictions,
         COUNT(*) FILTER (WHERE p.points_awarded = 0) AS incorrect_predictions,
         MIN(p.settled_at) AS first_settled_at
       FROM predictions p
       WHERE p.match_id = $1 AND p.status = 'settled'
       GROUP BY p.user_id
     ),
     ranked AS MATERIALIZED (
       SELECT RANK() OVER (ORDER BY points DESC, exact_predictions DESC) AS rank, *
       FROM aggregated
     ),
     page AS (
       SELECT ranked.*, users.name,
         ROW_NUMBER() OVER (
           ORDER BY points DESC, exact_predictions DESC, first_settled_at, user_id
         ) AS display_order
       FROM ranked
       JOIN users ON users.id = ranked.user_id
       ORDER BY display_order
       LIMIT $2 OFFSET $3
     )
     SELECT
       (SELECT COUNT(*)::text FROM ranked) AS total,
       COALESCE((
         SELECT jsonb_agg(jsonb_build_object(
           'rank', rank::text, 'user_id', user_id, 'name', name, 'points', points::text,
           'settled_predictions', settled_predictions::text,
           'exact_predictions', exact_predictions::text,
           'adjacent_predictions', adjacent_predictions::text,
           'incorrect_predictions', incorrect_predictions::text
         ) ORDER BY display_order)
         FROM page
       ), '[]'::jsonb) AS entries,
       (
         SELECT jsonb_build_object(
           'rank', rank::text, 'user_id', user_id, 'points', points::text,
           'settled_predictions', settled_predictions::text,
           'exact_predictions', exact_predictions::text,
           'adjacent_predictions', adjacent_predictions::text,
           'incorrect_predictions', incorrect_predictions::text
         )
         FROM ranked WHERE user_id = $4
       ) AS personal`,
    [params.matchId, params.limit, params.offset, params.userId],
  );
  const row = result.rows[0]!;
  return { totalParticipants: row.total, rows: row.entries, personal: row.personal };
}
