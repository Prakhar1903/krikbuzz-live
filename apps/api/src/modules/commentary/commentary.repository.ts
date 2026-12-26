import crypto from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import { mapBallRowToPublicBall, parsePgBigIntToSafeNumber } from '../simulator/simulator.mapper.js';
import type { BallDbRow, PublicBall } from '../simulator/simulator.types.js';
import type {
  CommentaryFailureReason,
  CommentaryTeamContext,
  CommentaryUpdateEvent,
} from './commentary.types.js';

export interface RegisterCommentaryJobParams {
  readonly ballId: string;
  readonly matchId: string;
  readonly cycleId: string;
  readonly cycleNumber: number;
  readonly ballSeq: number;
}

export interface ClaimedCommentaryJob {
  readonly ballId: string;
  readonly matchId: string;
  readonly cycleId: string;
  readonly cycleNumber: number;
  readonly ballSeq: number;
  readonly attemptCount: number;
  readonly reclaimedExpiredLease: boolean;
  readonly leaseToken: string;
  readonly createdAtMs: number;
  readonly ball: PublicBall;
  readonly teamContext: CommentaryTeamContext;
}

export interface DueCommentaryPeek {
  readonly dueCount: number;
  readonly oldestAgeMs: number;
}

export interface CommentaryQueueSnapshot {
  readonly pendingJobs: number;
  readonly leasedJobs: number;
  readonly retryJobs: number;
  readonly oldestPendingAgeMs: number | null;
  readonly latestCommentarySeq: number;
}

export async function registerCommentaryJobInTx(
  client: PoolClient,
  params: RegisterCommentaryJobParams,
): Promise<void> {
  await client.query(
    `INSERT INTO commentary_jobs (
       ball_id,
       match_id,
       cycle_id,
       cycle_number,
       ball_seq
     )
     VALUES ($1, $2, $3, $4, $5)
     ON CONFLICT (ball_id) DO NOTHING`,
    [params.ballId, params.matchId, params.cycleId, params.cycleNumber, params.ballSeq],
  );
}

export async function peekDueCommentaryJobs(pool: Pool): Promise<DueCommentaryPeek> {
  const result = await pool.query<{
    due_count: string;
    oldest_age_ms: number | null;
  }>(
    `SELECT
       COUNT(*)::text AS due_count,
       EXTRACT(EPOCH FROM (clock_timestamp() - MIN(created_at))) * 1000 AS oldest_age_ms
     FROM commentary_jobs
     WHERE next_attempt_at <= clock_timestamp()
       AND (lease_until IS NULL OR lease_until <= clock_timestamp())`,
  );

  const row = result.rows[0];
  return {
    dueCount: row ? Number(row.due_count) : 0,
    oldestAgeMs:
      row?.oldest_age_ms !== null && row?.oldest_age_ms !== undefined
        ? Math.max(0, Math.round(row.oldest_age_ms))
        : 0,
  };
}

interface ClaimedRow extends BallDbRow {
  readonly job_attempt_count: number;
  readonly job_created_at: Date;
  readonly team_a: string;
  readonly team_b: string;
}

export async function claimDueCommentaryJobs(
  pool: Pool,
  params: {
    readonly batchSize: number;
    readonly leaseMs: number;
  },
): Promise<ClaimedCommentaryJob[]> {
  const batchSize = Math.max(1, Math.min(6, Math.floor(params.batchSize)));
  const leaseMs = Math.max(1000, Math.floor(params.leaseMs));
  const leaseToken = crypto.randomUUID();

  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    // Pick the earliest due job first so we never mix matches or cycles in one batch.
    const anchorResult = await client.query<{
      match_id: string;
      cycle_id: string;
    }>(
      `SELECT match_id, cycle_id
       FROM commentary_jobs
       WHERE next_attempt_at <= clock_timestamp()
         AND (lease_until IS NULL OR lease_until <= clock_timestamp())
       ORDER BY next_attempt_at ASC, ball_seq ASC
       FOR UPDATE SKIP LOCKED
       LIMIT 1`,
    );

    const anchor = anchorResult.rows[0];
    if (!anchor) {
      await client.query('COMMIT');
      return [];
    }

    const lockedJobsResult = await client.query<{ ball_id: string; expired: boolean }>(
      `SELECT ball_id, lease_until IS NOT NULL AS expired
       FROM commentary_jobs
       WHERE match_id = $1
         AND cycle_id = $2
         AND next_attempt_at <= clock_timestamp()
         AND (lease_until IS NULL OR lease_until <= clock_timestamp())
       ORDER BY ball_seq ASC
       FOR UPDATE SKIP LOCKED
       LIMIT $3`,
      [anchor.match_id, anchor.cycle_id, batchSize],
    );

    const expiredIds = new Set(lockedJobsResult.rows.filter(row => row.expired).map(row => row.ball_id));
    const ballIds = lockedJobsResult.rows.map((r) => r.ball_id);
    if (ballIds.length === 0) {
      await client.query('COMMIT');
      return [];
    }

    await client.query(
      `UPDATE commentary_jobs
       SET lease_token = $1,
           lease_until = clock_timestamp() + ($2::bigint * interval '1 millisecond'),
           attempt_count = attempt_count + 1,
           updated_at = clock_timestamp()
       WHERE ball_id = ANY($3::uuid[])`,
      [leaseToken, leaseMs, ballIds],
    );

    const hydratedResult = await client.query<ClaimedRow>(
      `SELECT
         b.id,
         b.match_id,
         b.cycle_id,
         mc.cycle_number,
         b.seq,
         b.innings,
         b.over_number,
         b.ball_number,
         b.batter,
         b.non_striker,
         b.bowler,
         b.runs_off_bat,
         b.penalty_runs,
         b.runs_run,
         b.boundary,
         b.extras,
         b.extras_type,
         b.total_runs,
         b.is_legal,
         b.is_wicket,
         b.wicket_type,
         b.is_free_hit,
         b.score_after_runs,
         b.score_after_wickets,
         b.score_after_legal_balls,
         b.shot_angle,
         b.distance,
         b.pitch_x,
         b.pitch_y,
         b.speed_kmh,
         b.length,
         b.shot_type,
         b.commentary,
         b.commentary_status,
         b.created_at,
         j.attempt_count AS job_attempt_count,
         j.created_at AS job_created_at,
         m.team_a,
         m.team_b
       FROM commentary_jobs j
       JOIN balls b ON b.id = j.ball_id
       JOIN match_cycles mc ON mc.id = b.cycle_id AND mc.match_id = b.match_id
       JOIN matches m ON m.id = b.match_id
       WHERE j.ball_id = ANY($1::uuid[])
         AND j.lease_token = $2
       ORDER BY b.seq ASC`,
      [ballIds, leaseToken],
    );

    await client.query('COMMIT');

    return hydratedResult.rows.map((row) => {
      const ball = mapBallRowToPublicBall(row);
      return {
        ballId: row.id,
        matchId: row.match_id,
        cycleId: row.cycle_id,
        cycleNumber: row.cycle_number,
        ballSeq: ball.seq,
        attemptCount: row.job_attempt_count,
        reclaimedExpiredLease: expiredIds.has(row.id),
        leaseToken,
        createdAtMs:
          row.job_created_at instanceof Date
            ? row.job_created_at.getTime()
            : new Date(row.job_created_at).getTime(),
        ball,
        teamContext: {
          teamA: row.team_a,
          teamB: row.team_b,
        },
      };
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

export interface PersistCommentaryParams {
  readonly ballId: string;
  readonly matchId: string;
  readonly cycleId: string;
  readonly cycleNumber: number;
  readonly ballSeq: number;
  readonly leaseToken: string;
  readonly commentary: string;
  readonly status: 'ready' | 'failed';
  readonly source: 'ai' | 'fallback';
  readonly beforeCommitHook?: () => Promise<void>;
}

export type PersistCommentaryResult =
  | { readonly persisted: true; readonly event: CommentaryUpdateEvent }
  | {
      readonly persisted: false;
      readonly reason: 'stale_lease' | 'already_published' | 'missing_job' | 'identity_mismatch';
    };

export async function persistCommentaryPublication(
  pool: Pool,
  params: PersistCommentaryParams,
): Promise<PersistCommentaryResult> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    // Deterministic lock order: commentary_jobs -> balls -> match_commentary_state
    const jobResult = await client.query<{
      ball_id: string;
      match_id: string;
      cycle_id: string;
      cycle_number: number;
      ball_seq: string | number;
      lease_token: string | null;
      lease_valid: boolean;
    }>(
      `SELECT
         ball_id,
         match_id,
         cycle_id,
         cycle_number,
         ball_seq,
         lease_token,
         (lease_until IS NOT NULL AND lease_until > clock_timestamp()) AS lease_valid
       FROM commentary_jobs
       WHERE ball_id = $1
       FOR UPDATE`,
      [params.ballId],
    );

    const job = jobResult.rows[0];
    if (!job) {
      await client.query('ROLLBACK');
      return { persisted: false, reason: 'missing_job' };
    }

    if (job.lease_token !== params.leaseToken || !job.lease_valid) {
      await client.query('ROLLBACK');
      return { persisted: false, reason: 'stale_lease' };
    }

    const jobSeq = parsePgBigIntToSafeNumber(job.ball_seq, 'commentary_jobs.ball_seq');
    if (
      job.match_id !== params.matchId ||
      job.cycle_id !== params.cycleId ||
      job.cycle_number !== params.cycleNumber ||
      jobSeq !== params.ballSeq
    ) {
      await client.query('ROLLBACK');
      return { persisted: false, reason: 'identity_mismatch' };
    }

    const ballResult = await client.query<{
      id: string;
      match_id: string;
      cycle_id: string;
      seq: string | number;
      commentary_status: string;
      commentary_seq: string | number | null;
    }>(
      `SELECT id, match_id, cycle_id, seq, commentary_status, commentary_seq
       FROM balls
       WHERE id = $1
       FOR UPDATE`,
      [params.ballId],
    );

    const ball = ballResult.rows[0];
    if (!ball) {
      await client.query('ROLLBACK');
      return { persisted: false, reason: 'identity_mismatch' };
    }

    const ballSeq = parsePgBigIntToSafeNumber(ball.seq, 'balls.seq');
    if (
      ball.match_id !== params.matchId ||
      ball.cycle_id !== params.cycleId ||
      ballSeq !== params.ballSeq
    ) {
      await client.query('ROLLBACK');
      return { persisted: false, reason: 'identity_mismatch' };
    }

    if (ball.commentary_seq !== null || ball.commentary_status !== 'pending') {
      await client.query(
        'DELETE FROM commentary_jobs WHERE ball_id = $1 AND lease_token = $2',
        [params.ballId, params.leaseToken],
      );
      await client.query('COMMIT');
      return { persisted: false, reason: 'already_published' };
    }

    // Allocate commit-ordered commentary sequence atomically per match.
    const seqResult = await client.query<{ last_commentary_seq: string | number }>(
      `INSERT INTO match_commentary_state (match_id, last_commentary_seq)
       VALUES ($1, 1)
       ON CONFLICT (match_id) DO UPDATE
         SET last_commentary_seq = match_commentary_state.last_commentary_seq + 1
       RETURNING last_commentary_seq`,
      [params.matchId],
    );

    const commentarySeq = parsePgBigIntToSafeNumber(
      seqResult.rows[0]!.last_commentary_seq,
      'match_commentary_state.last_commentary_seq',
    );

    await client.query(
      `UPDATE balls
       SET commentary = $2,
           commentary_status = $3,
           commentary_source = $4,
           commentary_seq = $5,
           commentary_updated_at = clock_timestamp()
       WHERE id = $1`,
      [params.ballId, params.commentary, params.status, params.source, commentarySeq],
    );

    await client.query(
      'DELETE FROM commentary_jobs WHERE ball_id = $1 AND lease_token = $2',
      [params.ballId, params.leaseToken],
    );

    if (params.beforeCommitHook) {
      await params.beforeCommitHook();
    }

    await client.query('COMMIT');

    return {
      persisted: true,
      event: {
        matchId: params.matchId,
        cycleNumber: params.cycleNumber,
        commentarySeq,
        ballSeq: params.ballSeq,
        commentary: params.commentary,
        commentaryStatus: params.status,
        source: params.source,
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

export async function rescheduleCommentaryJob(
  pool: Pool,
  params: {
    readonly ballId: string;
    readonly leaseToken: string;
    readonly delayMs: number;
    readonly failureReason: CommentaryFailureReason | string;
    readonly decrementAttempt?: boolean;
  },
): Promise<boolean> {
  const delayMs = Math.max(0, Math.floor(params.delayMs));
  const decrement = params.decrementAttempt ? 1 : 0;

  const result = await pool.query(
    `UPDATE commentary_jobs
     SET lease_token = NULL,
         lease_until = NULL,
         next_attempt_at = clock_timestamp() + ($3::bigint * interval '1 millisecond'),
         last_failure_reason = $4,
         attempt_count = GREATEST(0, attempt_count - $5),
         updated_at = clock_timestamp()
     WHERE ball_id = $1
       AND lease_token = $2 AND lease_until > clock_timestamp()`,
    [params.ballId, params.leaseToken, delayMs, params.failureReason, decrement],
  );

  return (result.rowCount ?? 0) > 0;
}

export async function getCommentaryHighWaterSeq(pool: Pool, matchId: string): Promise<number> {
  const result = await pool.query<{ last_commentary_seq: string | number }>(
    `SELECT COALESCE(
       (SELECT last_commentary_seq FROM match_commentary_state WHERE match_id = $1),
       0
     ) AS last_commentary_seq`,
    [matchId],
  );

  return parsePgBigIntToSafeNumber(
    result.rows[0]?.last_commentary_seq ?? 0,
    'match_commentary_state.last_commentary_seq',
  );
}

interface CommentaryRecoveryRow {
  readonly match_id: string;
  readonly cycle_number: number;
  readonly commentary_seq: string | number;
  readonly seq: string | number;
  readonly commentary: string;
  readonly commentary_status: 'ready' | 'failed';
  readonly commentary_source: 'ai' | 'fallback' | null;
}

export async function readCommentaryUpdatesInRange(
  pool: Pool,
  matchId: string,
  afterCommentarySeq: number,
  upToCommentarySeq: number,
  limit: number,
): Promise<CommentaryUpdateEvent[]> {
  if (upToCommentarySeq <= afterCommentarySeq) {
    return [];
  }

  const result = await pool.query<CommentaryRecoveryRow>(
    `SELECT
       b.match_id,
       mc.cycle_number,
       b.commentary_seq,
       b.seq,
       b.commentary,
       b.commentary_status,
       b.commentary_source
     FROM balls b
     JOIN match_cycles mc ON mc.id = b.cycle_id AND mc.match_id = b.match_id
     WHERE b.match_id = $1
       AND b.commentary_seq > $2
       AND b.commentary_seq <= $3
     ORDER BY b.commentary_seq ASC
     LIMIT $4`,
    [matchId, afterCommentarySeq, upToCommentarySeq, limit],
  );

  return result.rows.map((row) => ({
    matchId: row.match_id,
    cycleNumber: row.cycle_number,
    commentarySeq: parsePgBigIntToSafeNumber(row.commentary_seq, 'balls.commentary_seq'),
    ballSeq: parsePgBigIntToSafeNumber(row.seq, 'balls.seq'),
    commentary: row.commentary ?? '',
    commentaryStatus: row.commentary_status === 'failed' ? 'failed' : 'ready',
    source: row.commentary_source ?? (row.commentary_status === 'failed' ? 'fallback' : 'ai'),
  }));
}

export async function getCommentaryQueueSnapshot(
  pool: Pool,
  matchId: string,
): Promise<CommentaryQueueSnapshot> {
  const [jobsResult, seqResult] = await Promise.all([
    pool.query<{
      pending_jobs: string;
      leased_jobs: string;
      retry_jobs: string;
      oldest_age_ms: number | null;
    }>(
      `SELECT
         COUNT(*) FILTER (WHERE lease_until IS NULL OR lease_until <= clock_timestamp())::text AS pending_jobs,
         COUNT(*) FILTER (WHERE lease_until IS NOT NULL AND lease_until > clock_timestamp())::text AS leased_jobs,
         COUNT(*) FILTER (WHERE attempt_count > 0 AND (lease_until IS NULL OR lease_until <= clock_timestamp()))::text AS retry_jobs,
         EXTRACT(EPOCH FROM (clock_timestamp() - MIN(created_at))) * 1000 AS oldest_age_ms
       FROM commentary_jobs WHERE match_id = $1`,
      [matchId],
    ),
    getCommentaryHighWaterSeq(pool, matchId),
  ]);

  const row = jobsResult.rows[0];
  return {
    pendingJobs: row ? Number(row.pending_jobs) : 0,
    leasedJobs: row ? Number(row.leased_jobs) : 0,
    retryJobs: row ? Number(row.retry_jobs) : 0,
    oldestPendingAgeMs:
      row?.oldest_age_ms !== null && row?.oldest_age_ms !== undefined
        ? Math.max(0, Math.round(row.oldest_age_ms))
        : null,
    latestCommentarySeq: seqResult,
  };
}
