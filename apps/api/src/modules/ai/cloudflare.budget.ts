import type { Pool } from 'pg';

export interface CloudflareBudgetReservation {
  readonly reserved: boolean;
  readonly remainingNeurons: number;
  readonly quotaDay: string | null;
}

export interface CloudflareNeuronBudget {
  reserve(estimatedNeurons: number): Promise<CloudflareBudgetReservation>;
  reconcile(
    reservedNeurons: number,
    actualNeurons: number | null,
    reservedQuotaDay?: string | null,
  ): Promise<void>;
  getStatus(): Promise<{ readonly quotaDay: string; readonly reservedNeurons: number; readonly usedNeurons: number; readonly remainingNeurons: number }>;
}

/**
 * Persistent, concurrency-safe daily neuron budget stored in PostgreSQL.
 * Resets at 00:00 UTC (matching Cloudflare Workers AI daily reset).
 * Reserves conservatively before transport and reconciles actual usage afterward.
 */
export function createCloudflareNeuronBudget(
  pool: Pool,
  dailyLimitNeurons = 8000,
): CloudflareNeuronBudget {
  const limit = Number.isFinite(dailyLimitNeurons) ? Math.max(0, dailyLimitNeurons) : 0;

  return {
    async reserve(estimatedNeurons: number) {
      const reserveAmt = Math.max(0.0001, estimatedNeurons);
      const res = await pool.query<{ remaining_neurons: string; quota_day: string }>(
        `WITH utc_today AS (
           SELECT (statement_timestamp() AT TIME ZONE 'UTC')::date AS day
         )
         UPDATE cloudflare_neuron_budget b
            SET quota_day = u.day,
                reserved_neurons = (
                  CASE WHEN b.quota_day = u.day THEN b.reserved_neurons ELSE 0 END
                ) + $1::numeric,
                used_neurons = CASE WHEN b.quota_day = u.day THEN b.used_neurons ELSE 0 END,
                lifetime_requests = b.lifetime_requests + 1
           FROM utc_today u
          WHERE b.singleton
            AND (CASE WHEN b.quota_day = u.day THEN b.reserved_neurons ELSE 0 END) + $1::numeric <= $2::numeric
          RETURNING
            ($2::numeric - reserved_neurons)::text AS remaining_neurons,
            quota_day::text AS quota_day`,
        [reserveAmt.toFixed(4), limit.toFixed(4)],
      );

      if (res.rowCount !== 1) {
        return { reserved: false, remainingNeurons: 0, quotaDay: null };
      }
      return {
        reserved: true,
        remainingNeurons: Math.max(0, Number(res.rows[0]!.remaining_neurons)),
        quotaDay: res.rows[0]!.quota_day,
      };
    },

    async reconcile(
      reservedNeurons: number,
      actualNeurons: number | null,
      reservedQuotaDay?: string | null,
    ) {
      // If actual usage is unknown (e.g. timeout/transport failure), keep the conservative reservation.
      const actual = actualNeurons === null ? reservedNeurons : Math.max(0, actualNeurons);
      const dayGuard = reservedQuotaDay ?? null;
      await pool.query(
        `WITH utc_today AS (
           SELECT (statement_timestamp() AT TIME ZONE 'UTC')::date AS day
         )
         UPDATE cloudflare_neuron_budget b
            SET reserved_neurons = CASE
                  WHEN b.quota_day = u.day AND ($3::date IS NULL OR b.quota_day = $3::date)
                  THEN GREATEST(0, b.reserved_neurons - $1::numeric + $2::numeric)
                  ELSE b.reserved_neurons
                END,
                used_neurons = CASE
                  WHEN b.quota_day = u.day AND ($3::date IS NULL OR b.quota_day = $3::date)
                  THEN b.used_neurons + $2::numeric
                  ELSE b.used_neurons
                END,
                lifetime_neurons = b.lifetime_neurons + $2::numeric
           FROM utc_today u
          WHERE b.singleton`,
        [reservedNeurons.toFixed(4), actual.toFixed(4), dayGuard],
      );
    },

    async getStatus() {
      const res = await pool.query<{
        quota_day: string;
        reserved_neurons: string;
        used_neurons: string;
      }>(
        `SELECT
           (CURRENT_TIMESTAMP AT TIME ZONE 'UTC')::date::text AS quota_day,
           CASE WHEN quota_day = (CURRENT_TIMESTAMP AT TIME ZONE 'UTC')::date THEN reserved_neurons ELSE 0 END::text AS reserved_neurons,
           CASE WHEN quota_day = (CURRENT_TIMESTAMP AT TIME ZONE 'UTC')::date THEN used_neurons ELSE 0 END::text AS used_neurons
         FROM cloudflare_neuron_budget
         WHERE singleton`,
      );
      const row = res.rows[0];
      const reservedNeurons = Number(row?.reserved_neurons ?? 0);
      const usedNeurons = Number(row?.used_neurons ?? 0);
      return {
        quotaDay: row?.quota_day ?? new Date().toISOString().slice(0, 10),
        reservedNeurons,
        usedNeurons,
        remainingNeurons: Math.max(0, limit - reservedNeurons),
      };
    },
  };
}
