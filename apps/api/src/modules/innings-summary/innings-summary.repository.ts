import type { Pool, PoolClient } from 'pg';
import type { CompletedInningsSummary, MatchResult } from '../cricket/types.js';
import {
  mapBallRowToPublicBall,
  parsePgBigIntToSafeNumber,
} from '../simulator/simulator.mapper.js';
import type { BallDbRow, PublicBall } from '../simulator/simulator.types.js';
import {
  INNINGS_SUMMARY_SCHEMA_VERSION,
  type InningsHighlight,
  type InningsOverMomentum,
  type InningsSummaryFacts,
  type InningsSummarySource,
  type InningsSummaryStatistics,
  type InningsSummaryStatus,
  type PublicInningsSummary,
} from './innings-summary.types.js';

interface InningsSummaryDbRow {
  readonly id: string;
  readonly match_id: string;
  readonly cycle_number: number;
  readonly innings: number;
  readonly batting_team: string;
  readonly bowling_team: string;
  readonly start_seq: string | number;
  readonly end_seq: string | number;
  readonly status: InningsSummaryStatus;
  readonly source: InningsSummarySource | null;
  readonly headline: string | null;
  readonly summary_text: string | null;
  readonly highlights_json: InningsHighlight[] | null;
  readonly statistics_json: InningsSummaryStatistics | null;
  readonly momentum_json: InningsOverMomentum[] | null;
  readonly facts_json: InningsSummaryFacts | null;
  readonly schema_version: number;
  readonly revision: number;
  readonly attempt_count: number;
  readonly lease_token: string | null;
  readonly generated_at: Date | string | null;
}

export interface ClaimedInningsSummaryJob {
  readonly id: string;
  readonly matchId: string;
  readonly cycleNumber: number;
  readonly innings: 1 | 2;
  readonly battingTeam: string;
  readonly bowlingTeam: string;
  readonly startSeq: number;
  readonly endSeq: number;
  readonly attemptCount: number;
  readonly leaseToken: string;
}

export async function findInningsStartSeqInTx(
  client: PoolClient,
  params: {
    readonly matchId: string;
    readonly cycleId: string;
    readonly innings: 1 | 2;
  },
): Promise<number | null> {
  const res = await client.query<{ min_seq: string | number | null }>(
    `SELECT MIN(seq) AS min_seq
     FROM balls
     WHERE match_id = $1
       AND cycle_id = $2
       AND innings = $3`,
    [params.matchId, params.cycleId, params.innings],
  );
  const raw = res.rows[0]?.min_seq;
  if (raw === null || raw === undefined) return null;
  return parsePgBigIntToSafeNumber(raw, 'balls.seq');
}

export async function registerInningsSummaryJobInTx(
  client: PoolClient,
  params: {
    readonly matchId: string;
    readonly cycleNumber: number;
    readonly innings: 1 | 2;
    readonly battingTeam: string;
    readonly bowlingTeam: string;
    readonly startSeq: number;
    readonly endSeq: number;
  },
): Promise<boolean> {
  const res = await client.query(
    `INSERT INTO innings_summaries (
       match_id,
       cycle_number,
       innings,
       batting_team,
       bowling_team,
       start_seq,
       end_seq,
       status,
       schema_version
     )
     VALUES ($1, $2, $3, $4, $5, $6, $7, 'pending', $8)
     ON CONFLICT (match_id, cycle_number, innings) DO NOTHING`,
    [
      params.matchId,
      params.cycleNumber,
      params.innings,
      params.battingTeam,
      params.bowlingTeam,
      params.startSeq,
      params.endSeq,
      INNINGS_SUMMARY_SCHEMA_VERSION,
    ],
  );
  return (res.rowCount ?? 0) > 0;
}

export async function claimDueInningsSummaryJob(
  pool: Pool,
  params: {
    readonly leaseMs: number;
    readonly maxAttempts: number;
  },
): Promise<ClaimedInningsSummaryJob | null> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const res = await client.query<InningsSummaryDbRow>(
      `WITH candidate AS (
         SELECT id
         FROM innings_summaries
         WHERE (
           (status = 'pending' AND next_attempt_at <= clock_timestamp())
           OR (status = 'processing' AND lease_expires_at <= clock_timestamp())
         )

         ORDER BY next_attempt_at ASC, created_at ASC
         FOR UPDATE SKIP LOCKED
         LIMIT 1
       )
       UPDATE innings_summaries s
       SET status = 'processing',
           attempt_count = LEAST(s.attempt_count + 1, $1::integer + 1),
           lease_expires_at = clock_timestamp() + ($2::bigint * interval '1 millisecond'),
           lease_token = gen_random_uuid(),
           updated_at = clock_timestamp()
       FROM candidate
       WHERE s.id = candidate.id
       RETURNING s.*`,
      [params.maxAttempts, Math.max(1000, Math.round(params.leaseMs))],
    );
    await client.query('COMMIT');
    const row = res.rows[0];
    if (!row || !row.lease_token) return null;
    return {
      id: row.id,
      matchId: row.match_id,
      cycleNumber: row.cycle_number,
      innings: row.innings === 2 ? 2 : 1,
      battingTeam: row.batting_team,
      bowlingTeam: row.bowling_team,
      startSeq: parsePgBigIntToSafeNumber(row.start_seq, 'innings_summaries.start_seq'),
      endSeq: parsePgBigIntToSafeNumber(row.end_seq, 'innings_summaries.end_seq'),
      attemptCount: row.attempt_count,
      leaseToken: row.lease_token,
    };
  } catch (error) {
    try {
      await client.query('ROLLBACK');
    } catch {
      // ignore rollback failure
    }
    throw error;
  } finally {
    client.release();
  }
}

export async function readInningsSourceDataForJob(
  pool: Pool,
  job: Pick<ClaimedInningsSummaryJob, 'matchId' | 'cycleNumber' | 'innings' | 'startSeq' | 'endSeq'>,
): Promise<{
  readonly deliveries: readonly PublicBall[];
  readonly completedSummary: CompletedInningsSummary | null;
  readonly matchResult: MatchResult | null;
}> {
  const ballsRes = await pool.query<BallDbRow>(
    `SELECT b.*, c.cycle_number
     FROM balls b
     JOIN match_cycles c ON c.id = b.cycle_id AND c.match_id = b.match_id
     WHERE b.match_id = $1
       AND c.cycle_number = $2
       AND b.innings = $3
       AND b.seq >= $4
       AND b.seq <= $5
     ORDER BY b.seq ASC`,
    [job.matchId, job.cycleNumber, job.innings, job.startSeq, job.endSeq],
  );

  const cycleRes = await pool.query<{
    readonly result_summary: {
      readonly result?: MatchResult;
      readonly innings?: readonly CompletedInningsSummary[];
    } | null;
  }>(
    `SELECT result_summary
     FROM match_cycles
     WHERE match_id = $1 AND cycle_number = $2
     LIMIT 1`,
    [job.matchId, job.cycleNumber],
  );

  const summary = cycleRes.rows[0]?.result_summary ?? null;
  const completedSummary =
    summary?.innings?.find((inn) => inn.inningsNumber === job.innings) ?? null;

  return {
    deliveries: ballsRes.rows.map(mapBallRowToPublicBall),
    completedSummary,
    matchResult: summary?.result ?? null,
  };
}

export async function completeInningsSummaryWithLease(
  pool: Pool,
  params: {
    readonly id: string;
    readonly leaseToken: string;
    readonly status: 'ready' | 'fallback';
    readonly source: InningsSummarySource;
    readonly headline: string;
    readonly summaryText: string;
    readonly highlights: readonly InningsHighlight[];
    readonly statistics: InningsSummaryStatistics;
    readonly momentum: readonly InningsOverMomentum[];
    readonly facts: InningsSummaryFacts;
    readonly lastErrorCode: string | null;
  },
): Promise<{ readonly revision: number } | null> {
  const res = await pool.query<{ revision: number }>(
    `UPDATE innings_summaries
     SET status = $3,
         source = $4,
         headline = $5,
         summary_text = $6,
         highlights_json = $7::jsonb,
         statistics_json = $8::jsonb,
         momentum_json = $9::jsonb,
         facts_json = $10::jsonb,
         last_error_code = $11,
         lease_expires_at = NULL,
         lease_token = NULL,
         revision = revision + 1,
         generated_at = COALESCE(generated_at, clock_timestamp()),
         updated_at = clock_timestamp()
     WHERE id = $1
       AND lease_token = $2
       AND status = 'processing'
     RETURNING revision`,
    [
      params.id,
      params.leaseToken,
      params.status,
      params.source,
      params.headline,
      params.summaryText,
      JSON.stringify(params.highlights),
      JSON.stringify(params.statistics),
      JSON.stringify(params.momentum),
      JSON.stringify(params.facts),
      params.lastErrorCode,
    ],
  );
  const row = res.rows[0];
  return row ? { revision: row.revision } : null;
}

export async function rescheduleInningsSummaryWithLease(
  pool: Pool,
  params: {
    readonly id: string;
    readonly leaseToken: string;
    readonly delayMs: number;
    readonly errorCode: string;
  },
): Promise<boolean> {
  const res = await pool.query(
    `UPDATE innings_summaries
     SET status = 'pending',
         next_attempt_at = clock_timestamp() + ($3::bigint * interval '1 millisecond'),
         lease_expires_at = NULL,
         lease_token = NULL,
         last_error_code = $4,
         updated_at = clock_timestamp()
     WHERE id = $1
       AND lease_token = $2
       AND status = 'processing'`,
    [params.id, params.leaseToken, Math.max(100, Math.round(params.delayMs)), params.errorCode],
  );
  return (res.rowCount ?? 0) > 0;
}

export async function recoverRecentCompletedInningsJobs(
  pool: Pool,
  matchId: string,
): Promise<number> {
  // Bounded recovery: inspect only the latest 2 cycles for completed innings lacking a summary row.
  const res = await pool.query<{
    readonly cycle_id: string;
    readonly cycle_number: number;
    readonly innings: number;
    readonly min_seq: string | number;
    readonly max_seq: string | number;
  }>(
    `WITH recent_cycles AS (
       SELECT id, cycle_number
       FROM match_cycles
       WHERE match_id = $1 AND status IN ('active', 'completed')
       ORDER BY cycle_number DESC
       LIMIT 2
     ),
     innings_bounds AS (
       SELECT
         rc.id AS cycle_id,
         rc.cycle_number,
         b.innings,
         MIN(b.seq) AS min_seq,
         MAX(b.seq) AS max_seq
       FROM recent_cycles rc
       JOIN balls b ON b.cycle_id = rc.id AND b.match_id = $1
       GROUP BY rc.id, rc.cycle_number, b.innings
     )
     SELECT ib.*
     FROM innings_bounds ib
     LEFT JOIN innings_summaries s
       ON s.match_id = $1
      AND s.cycle_number = ib.cycle_number
      AND s.innings = ib.innings
     LEFT JOIN match_cycles mc ON mc.id = ib.cycle_id
     WHERE s.id IS NULL
       AND (
         mc.status = 'completed'
         OR EXISTS (
           SELECT 1 FROM balls b2
           WHERE b2.cycle_id = ib.cycle_id
             AND b2.match_id = $1
             AND b2.innings > ib.innings
         )
       )`,
    [matchId],
  );

  if (res.rows.length === 0) return 0;

  const matchRes = await pool.query<{ team_a: string; team_b: string }>(
    'SELECT team_a, team_b FROM matches WHERE id = $1',
    [matchId],
  );
  const matchRow = matchRes.rows[0];
  if (!matchRow) return 0;

  let inserted = 0;
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    for (const row of res.rows) {
      const inn: 1 | 2 = row.innings === 2 ? 2 : 1;
      const didInsert = await registerInningsSummaryJobInTx(client, {
        matchId,
        cycleNumber: row.cycle_number,
        innings: inn,
        battingTeam: inn === 1 ? matchRow.team_a : matchRow.team_b,
        bowlingTeam: inn === 1 ? matchRow.team_b : matchRow.team_a,
        startSeq: parsePgBigIntToSafeNumber(row.min_seq, 'balls.seq'),
        endSeq: parsePgBigIntToSafeNumber(row.max_seq, 'balls.seq'),
      });
      if (didInsert) inserted += 1;
    }
    await client.query('COMMIT');
  } catch (error) {
    try {
      await client.query('ROLLBACK');
    } catch {
      // ignore
    }
    throw error;
  } finally {
    client.release();
  }

  return inserted;
}

function mapSummaryRowToPublic(row: InningsSummaryDbRow): PublicInningsSummary {
  const isCompleted = row.status === 'ready' || row.status === 'fallback';
  return {
    innings: row.innings === 2 ? 2 : 1,
    status: row.status,
    source: isCompleted ? row.source : null,
    battingTeam: row.batting_team,
    bowlingTeam: row.bowling_team,
    startSeq: parsePgBigIntToSafeNumber(row.start_seq, 'innings_summaries.start_seq'),
    endSeq: parsePgBigIntToSafeNumber(row.end_seq, 'innings_summaries.end_seq'),
    headline: isCompleted ? row.headline : null,
    summary: isCompleted ? row.summary_text : null,
    highlights: isCompleted && Array.isArray(row.highlights_json) ? row.highlights_json : [],
    statistics: isCompleted ? row.statistics_json : null,
    momentum: isCompleted && Array.isArray(row.momentum_json) ? row.momentum_json : [],
    generatedAt:
      isCompleted && row.generated_at
        ? row.generated_at instanceof Date
          ? row.generated_at.toISOString()
          : new Date(row.generated_at).toISOString()
        : null,
  };
}

export async function readInningsSummariesForMatch(
  pool: Pool,
  params: {
    readonly matchId: string;
    readonly cycleNumber?: number;
  },
): Promise<{
  readonly matchExists: boolean;
  readonly cycleNumber: number | null;
  readonly latestCompletedCycleNumber: number | null;
  readonly asOfSeq: number;
  readonly summaries: readonly PublicInningsSummary[];
}> {
  const matchRes = await pool.query<{
    readonly last_seq: string | number;
    readonly active_cycle: number | null;
    readonly latest_completed_cycle: number | null;
    readonly max_cycle: number | null;
  }>(
    `SELECT
       m.last_seq,
       (SELECT c.cycle_number FROM match_runtime_state r JOIN match_cycles c ON c.id = r.cycle_id WHERE r.match_id = m.id) AS active_cycle,
       (SELECT MAX(c2.cycle_number) FROM match_cycles c2 WHERE c2.match_id = m.id AND c2.status = 'completed') AS latest_completed_cycle,
       (SELECT MAX(c3.cycle_number) FROM match_cycles c3 WHERE c3.match_id = m.id AND c3.status <> 'aborted') AS max_cycle
     FROM matches m
     WHERE m.id = $1`,
    [params.matchId],
  );

  const matchRow = matchRes.rows[0];
  if (!matchRow) {
    return {
      matchExists: false,
      cycleNumber: null,
      latestCompletedCycleNumber: null,
      asOfSeq: 0,
      summaries: [],
    };
  }

  const targetCycle =
    params.cycleNumber ?? matchRow.active_cycle ?? matchRow.max_cycle ?? null;
  const asOfSeq = parsePgBigIntToSafeNumber(matchRow.last_seq, 'matches.last_seq');

  if (targetCycle === null) {
    return {
      matchExists: true,
      cycleNumber: null,
      latestCompletedCycleNumber: matchRow.latest_completed_cycle,
      asOfSeq,
      summaries: [],
    };
  }

  const rowsRes = await pool.query<InningsSummaryDbRow>(
    `SELECT *
     FROM innings_summaries
     WHERE match_id = $1 AND cycle_number = $2
     ORDER BY innings ASC`,
    [params.matchId, targetCycle],
  );

  return {
    matchExists: true,
    cycleNumber: targetCycle,
    latestCompletedCycleNumber: matchRow.latest_completed_cycle,
    asOfSeq,
    summaries: rowsRes.rows.map(mapSummaryRowToPublic),
  };
}
