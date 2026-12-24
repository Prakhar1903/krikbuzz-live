import crypto from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import { AppError } from '../../utils/errors.js';
import { parsePgBigIntToSafeNumber } from '../simulator/simulator.mapper.js';
import type { WicketPushPayload } from './push.types.js';
import { hashPushEndpoint } from './push.validation.js';

export interface ClaimedPushJob {
  readonly id: string;
  readonly subscriptionId: string;
  readonly matchId: string;
  readonly cycleNumber: number;
  readonly ballSeq: number;
  readonly endpoint: string;
  readonly p256dh: string;
  readonly auth: string;
  readonly payloadJson: string;
  readonly attemptCount: number;
  readonly leaseToken: string;
  readonly createdAtMs: number;
}

export async function assertMatchExists(pool: Pool, matchId: string): Promise<void> {
  const res = await pool.query<{ id: string }>(
    `SELECT id FROM matches WHERE id = $1`,
    [matchId],
  );
  if (res.rowCount === 0) {
    throw new AppError(404, 'MATCH_NOT_FOUND', `Match "${matchId}" was not found.`);
  }
}

export async function getUserPushSubscriptionStatus(
  pool: Pool,
  params: {
    readonly userId: string;
    readonly matchId: string;
    readonly endpointHash?: string;
  },
): Promise<{ readonly subscribed: boolean; readonly subscriptionCount: number }> {
  const countRes = await pool.query<{ total: number; matched: number }>(
    `SELECT
       COUNT(*)::int AS total,
       COALESCE(SUM(CASE WHEN endpoint_hash = $3 THEN 1 ELSE 0 END), 0)::int AS matched
     FROM push_subscriptions
     WHERE user_id = $1 AND match_id = $2`,
    [params.userId, params.matchId, params.endpointHash ?? ''],
  );
  const row = countRes.rows[0] ?? { total: 0, matched: 0 };
  return {
    subscribed: params.endpointHash ? row.matched > 0 : row.total > 0,
    subscriptionCount: row.total,
  };
}

export async function upsertPushSubscription(
  pool: Pool,
  params: {
    readonly userId: string;
    readonly matchId: string;
    readonly endpoint: string;
    readonly p256dhKey: string;
    readonly authSecret: string;
    readonly maxPerUser: number;
  },
): Promise<{ readonly subscriptionId: string; readonly subscriptionCount: number }> {
  const endpointHash = hashPushEndpoint(params.endpoint);
  const client = await pool.connect();

  try {
    await client.query('BEGIN');
    const matchCheck = await client.query<{ id: string }>(
      `SELECT id FROM matches WHERE id = $1`,
      [params.matchId],
    );
    if (matchCheck.rowCount === 0) {
      throw new AppError(404, 'MATCH_NOT_FOUND', `Match "${params.matchId}" was not found.`);
    }

    // Serialize concurrent registrations for the same user so bounded quota holds.
    await client.query(`SELECT id FROM users WHERE id = $1 FOR UPDATE`, [params.userId]);

    const existing = await client.query<{ id: string }>(
      `SELECT id
       FROM push_subscriptions
       WHERE user_id = $1 AND match_id = $2 AND endpoint_hash = $3`,
      [params.userId, params.matchId, endpointHash],
    );

    if (existing.rowCount === 0) {
      const totalRes = await client.query<{ total: number }>(
        `SELECT COUNT(*)::int AS total
         FROM push_subscriptions
         WHERE user_id = $1`,
        [params.userId],
      );
      const total = totalRes.rows[0]?.total ?? 0;
      if (total >= params.maxPerUser) {
        throw new AppError(
          422,
          'PUSH_SUBSCRIPTION_LIMIT_REACHED',
          `Maximum of ${params.maxPerUser} push notification devices reached for this account.`,
        );
      }
    }

    const upsertRes = await client.query<{ id: string }>(
      `INSERT INTO push_subscriptions (
         user_id, match_id, endpoint, endpoint_hash, p256dh_key, auth_secret
       ) VALUES ($1, $2, $3, $4, $5, $6)
       ON CONFLICT (user_id, match_id, endpoint_hash)
       DO UPDATE SET
         endpoint = EXCLUDED.endpoint,
         p256dh_key = EXCLUDED.p256dh_key,
         auth_secret = EXCLUDED.auth_secret,
         updated_at = NOW()
       RETURNING id`,
      [
        params.userId,
        params.matchId,
        params.endpoint,
        endpointHash,
        params.p256dhKey,
        params.authSecret,
      ],
    );

    const countRes = await client.query<{ total: number }>(
      `SELECT COUNT(*)::int AS total
       FROM push_subscriptions
       WHERE user_id = $1 AND match_id = $2`,
      [params.userId, params.matchId],
    );

    await client.query('COMMIT');
    return {
      subscriptionId: upsertRes.rows[0]!.id,
      subscriptionCount: countRes.rows[0]?.total ?? 1,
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

export async function revokePushSubscriptionByEndpoint(
  pool: Pool,
  params: {
    readonly userId: string;
    readonly matchId: string;
    readonly endpoint: string;
  },
): Promise<{ readonly removed: boolean; readonly subscriptionCount: number }> {
  const endpointHash = hashPushEndpoint(params.endpoint);
  const delRes = await pool.query<{ id: string }>(
    `DELETE FROM push_subscriptions
     WHERE user_id = $1 AND match_id = $2 AND endpoint_hash = $3
     RETURNING id`,
    [params.userId, params.matchId, endpointHash],
  );
  const countRes = await pool.query<{ total: number }>(
    `SELECT COUNT(*)::int AS total
     FROM push_subscriptions
     WHERE user_id = $1 AND match_id = $2`,
    [params.userId, params.matchId],
  );
  return {
    removed: (delRes.rowCount ?? 0) > 0,
    subscriptionCount: countRes.rows[0]?.total ?? 0,
  };
}

export async function enqueueWicketPushJobsInTx(
  client: PoolClient,
  params: {
    readonly matchId: string;
    readonly cycleNumber: number;
    readonly seq: number;
    readonly payload: WicketPushPayload;
  },
): Promise<number> {
  const res = await client.query(
    `INSERT INTO push_outbox_jobs (
       subscription_id, match_id, cycle_number, ball_seq, payload_json
     )
     SELECT id, $1, $2, $3, $4::jsonb
     FROM push_subscriptions
     WHERE match_id = $1
     ON CONFLICT (subscription_id, match_id, ball_seq) DO NOTHING`,
    [params.matchId, params.cycleNumber, params.seq, JSON.stringify(params.payload)],
  );
  return res.rowCount ?? 0;
}

export async function claimDuePushJobs(
  pool: Pool,
  params: { readonly limit: number; readonly leaseMs: number },
): Promise<ClaimedPushJob[]> {
  const leaseToken = crypto.randomUUID();
  const res = await pool.query<{
    id: string;
    subscription_id: string;
    match_id: string;
    cycle_number: number;
    ball_seq: string | number;
    endpoint: string;
    p256dh_key: string;
    auth_secret: string;
    payload_json: WicketPushPayload;
    attempt_count: number;
    created_at: Date | string;
  }>(
    `WITH due AS (
       SELECT j.id
       FROM push_outbox_jobs j
       WHERE (
         j.status = 'pending' AND j.next_attempt_at <= NOW()
       ) OR (
         j.status = 'processing' AND j.lease_expires_at <= NOW()
       )
       ORDER BY j.created_at ASC
       LIMIT $1
       FOR UPDATE OF j SKIP LOCKED
     )
     UPDATE push_outbox_jobs j
     SET status = 'processing',
         attempt_count = j.attempt_count + 1,
         lease_token = $2::uuid,
         lease_expires_at = NOW() + ($3 * INTERVAL '1 millisecond')
     FROM due, push_subscriptions s
     WHERE j.id = due.id
       AND s.id = j.subscription_id
     RETURNING
       j.id,
       j.subscription_id,
       j.match_id,
       j.cycle_number,
       j.ball_seq,
       s.endpoint,
       s.p256dh_key,
       s.auth_secret,
       j.payload_json,
       j.attempt_count,
       j.created_at`,
    [params.limit, leaseToken, params.leaseMs],
  );

  return res.rows.map((row) => ({
    id: row.id,
    subscriptionId: row.subscription_id,
    matchId: row.match_id,
    cycleNumber: row.cycle_number,
    ballSeq: parsePgBigIntToSafeNumber(row.ball_seq, 'push_outbox_jobs.ball_seq'),
    endpoint: row.endpoint,
    p256dh: row.p256dh_key,
    auth: row.auth_secret,
    payloadJson: JSON.stringify(row.payload_json),
    attemptCount: row.attempt_count,
    leaseToken,
    createdAtMs:
      row.created_at instanceof Date
        ? row.created_at.getTime()
        : Date.parse(String(row.created_at)),
  }));
}

export async function markPushJobSent(
  pool: Pool,
  jobId: string,
  leaseToken: string,
): Promise<boolean> {
  const res = await pool.query(
    `UPDATE push_outbox_jobs
     SET status = 'sent',
         sent_at = NOW(),
         lease_token = NULL,
         lease_expires_at = NULL
     WHERE id = $1 AND lease_token = $2::uuid AND status = 'processing'`,
    [jobId, leaseToken],
  );
  return (res.rowCount ?? 0) > 0;
}

export async function markPushJobFailed(
  pool: Pool,
  params: {
    readonly jobId: string;
    readonly leaseToken: string;
    readonly errorCode: string;
  },
): Promise<boolean> {
  const res = await pool.query(
    `UPDATE push_outbox_jobs
     SET status = 'failed',
         last_error_code = $3,
         lease_token = NULL,
         lease_expires_at = NULL
     WHERE id = $1 AND lease_token = $2::uuid AND status = 'processing'`,
    [params.jobId, params.leaseToken, params.errorCode],
  );
  return (res.rowCount ?? 0) > 0;
}

export async function reschedulePushJob(
  pool: Pool,
  params: {
    readonly jobId: string;
    readonly leaseToken: string;
    readonly delayMs: number;
    readonly errorCode: string;
  },
): Promise<boolean> {
  const res = await pool.query(
    `UPDATE push_outbox_jobs
     SET status = 'pending',
         next_attempt_at = NOW() + ($3 * INTERVAL '1 millisecond'),
         last_error_code = $4,
         lease_token = NULL,
         lease_expires_at = NULL
     WHERE id = $1 AND lease_token = $2::uuid AND status = 'processing'`,
    [params.jobId, params.leaseToken, Math.max(50, params.delayMs), params.errorCode],
  );
  return (res.rowCount ?? 0) > 0;
}

export async function removeExpiredPushSubscription(
  pool: Pool,
  params: {
    readonly subscriptionId: string;
    readonly jobId: string;
    readonly leaseToken: string;
    readonly errorCode: string;
  },
): Promise<boolean> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query(
      `UPDATE push_outbox_jobs
       SET status = 'expired',
           last_error_code = $3,
           lease_token = NULL,
           lease_expires_at = NULL
       WHERE id = $1 AND lease_token = $2::uuid`,
      [params.jobId, params.leaseToken, params.errorCode],
    );
    const delRes = await client.query(
      `DELETE FROM push_subscriptions WHERE id = $1`,
      [params.subscriptionId],
    );
    await client.query('COMMIT');
    return (delRes.rowCount ?? 0) > 0;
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

export async function getPushQueuePendingCount(pool: Pool): Promise<number> {
  const res = await pool.query<{ n: number }>(
    `SELECT COUNT(*)::int AS n FROM push_outbox_jobs WHERE status IN ('pending', 'processing')`,
  );
  return res.rows[0]?.n ?? 0;
}
