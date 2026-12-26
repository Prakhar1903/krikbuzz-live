import type { Pool } from 'pg';
import type { AiWorkload } from './ai.coordinator.js';

interface BudgetLimits {
  dailyLimit: number;
  moderationReserve: number;
  summaryDailyLimit?: number;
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

    // Opt in explicitly. Existing installations keep their original shared cap.
    // Both lanes still pay into any configured lifetime safety limit.
    if (workload === 'innings_summary' && limits.summaryDailyLimit !== undefined) {
      const result = await pool.query(
        `WITH bucket AS (
           SELECT (statement_timestamp() AT TIME ZONE 'America/Los_Angeles')::date AS day,
                  date_trunc('minute', statement_timestamp()) AS minute
         )
         UPDATE gemini_request_budget
            SET summary_day = bucket.day,
                summary_requests = CASE WHEN summary_day = bucket.day THEN summary_requests + 1 ELSE 1 END,
                summary_minute = bucket.minute,
                summary_minute_requests = CASE WHEN summary_minute = bucket.minute THEN summary_minute_requests + 1 ELSE 1 END,
                lifetime_requests = lifetime_requests + 1
           FROM bucket
          WHERE singleton
            AND (CASE WHEN summary_day = bucket.day THEN summary_requests ELSE 0 END) < $1
            AND (CASE WHEN summary_minute = bucket.minute THEN summary_minute_requests ELSE 0 END) < 2
            AND ($2::bigint IS NULL OR lifetime_requests < $2)`,
        [limits.summaryDailyLimit, lifetimeLimit ?? null],
      );
      return result.rowCount === 1;
    }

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
