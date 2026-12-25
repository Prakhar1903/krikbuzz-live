import type { Pool } from 'pg';
import type { AiWorkload } from './ai.coordinator.js';

interface BudgetLimits {
  dailyLimit: number;
  moderationReserve: number;
  lifetimeLimit?: number;
}

/** Reserve before transport. Failed calls and retries are charged conservatively. */
export function createGeminiBudget(pool: Pool, limits: BudgetLimits) {
  return async (workload: AiWorkload): Promise<boolean> => {
    const dailyLimit = workload === 'moderation'
      ? limits.dailyLimit
      : Math.max(0, limits.dailyLimit - limits.moderationReserve);
    const lifetimeLimit = limits.lifetimeLimit === undefined || workload === 'moderation'
      ? limits.lifetimeLimit
      : Math.max(0, limits.lifetimeLimit - limits.moderationReserve);

    const result = await pool.query(
      `WITH current_bucket AS (
         SELECT (statement_timestamp() AT TIME ZONE 'America/Los_Angeles')::date AS day,
                date_trunc('minute', statement_timestamp()) AS minute
       )
       UPDATE gemini_request_budget AS budget
          SET quota_day = bucket.day,
              daily_requests = CASE WHEN quota_day = bucket.day THEN daily_requests + 1 ELSE 1 END,
              quota_minute = bucket.minute,
              minute_requests = CASE WHEN quota_minute = bucket.minute THEN minute_requests + 1 ELSE 1 END,
              lifetime_requests = lifetime_requests + 1
         FROM current_bucket AS bucket
        WHERE singleton
          AND (CASE WHEN quota_day = bucket.day THEN daily_requests ELSE 0 END) < $1
          AND (CASE WHEN quota_minute = bucket.minute THEN minute_requests ELSE 0 END) < 6
          AND ($2::bigint IS NULL OR lifetime_requests < $2)
        RETURNING lifetime_requests`,
      [dailyLimit, lifetimeLimit ?? null],
    );
    return result.rowCount === 1;
  };
}
