import type { Pool } from 'pg';
import { withTransaction } from '../../db/pool.js';
import { AppError } from '../../utils/errors.js';

export const CHAT_RATE_LIMIT_MAX_ATTEMPTS = 5;
export const CHAT_RATE_LIMIT_WINDOW_MS = 10_000;

export interface ChatRateLimiter {
  reserveAttempt(userId: string): Promise<void>;
}

export function createPostgresChatRateLimiter(pool: Pool): ChatRateLimiter {
  return {
    async reserveAttempt(userId) {
      await withTransaction(pool, async (client) => {
        await client.query(
          `INSERT INTO chat_rate_limit_state (user_id) VALUES ($1)
           ON CONFLICT (user_id) DO NOTHING`,
          [userId],
        );
        await client.query('SELECT 1 FROM chat_rate_limit_state WHERE user_id = $1 FOR UPDATE', [
          userId,
        ]);

        // Take one timestamp AFTER the lock wait. Keep full precision inside PostgreSQL.
        // Only successful reservations write the bounded array of at most five attempts.
        const result = await client.query<{ retry_seconds: number | null }>(
          `WITH timing AS (
             SELECT clock_timestamp() AS at_time, $2 * INTERVAL '1 millisecond' AS duration
           ), active AS (
             SELECT at_time, duration, ARRAY(
               SELECT ts FROM unnest(attempt_timestamps) AS ts
               WHERE ts > at_time - duration ORDER BY ts
             ) AS attempts
             FROM chat_rate_limit_state CROSS JOIN timing WHERE user_id = $1
           ), reserved AS (
             UPDATE chat_rate_limit_state
             SET attempt_timestamps = array_append(attempts, at_time), updated_at = at_time
             FROM active WHERE user_id = $1 AND cardinality(attempts) < $3
             RETURNING user_id
           )
           SELECT CASE WHEN NOT EXISTS (SELECT 1 FROM reserved)
             THEN ceil(extract(epoch FROM attempts[1] + duration - at_time))::int
           END AS retry_seconds FROM active`,
          [userId, CHAT_RATE_LIMIT_WINDOW_MS, CHAT_RATE_LIMIT_MAX_ATTEMPTS],
        );
        const { retry_seconds: retryAfterSeconds } = result.rows[0]!;
        if (retryAfterSeconds !== null) {
          throw new AppError(
            429,
            'CHAT_RATE_LIMITED',
            "You're sending messages too quickly. Try again shortly.",
            { retryAfterSeconds },
            { 'Retry-After': String(retryAfterSeconds) },
          );
        }
      });
    },
  };
}
