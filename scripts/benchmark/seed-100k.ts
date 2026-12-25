import crypto from 'node:crypto';
import { pathToFileURL } from 'node:url';
import type { Pool } from 'pg';
import pino from 'pino';
import { createDatabasePool } from '../../apps/api/src/db/pool.js';
import {
  DEMO_MATCH_CONFIG,
  applyDelivery,
  createInitialMatchState,
  createNextCycleState,
  createSeededRng,
  generateDeliveryOutcome,
  generateSimulatedTracking,
  getPlayer,
  type MatchState,
} from '../../apps/api/src/modules/cricket/index.js';
import { wrapSnapshot } from '../../apps/api/src/modules/simulator/simulator.mapper.js';
import { assertBenchmarkDatabase, getBenchmarkDatabaseUrl, RESET_BENCHMARK_SQL, round2 } from './common.js';

const TARGET_BALLS = 100_000;
const FIXTURE_SEED = 20261221;
const BATCH_SIZE = 1000;

interface GeneratedBallRow {
  readonly id: string;
  readonly matchId: string;
  readonly cycleId: string;
  readonly seq: number;
  readonly innings: number;
  readonly overNumber: number;
  readonly ballNumber: number;
  readonly batter: string;
  readonly nonStriker: string;
  readonly bowler: string;
  readonly runsOffBat: number;
  readonly penaltyRuns: number;
  readonly runsRun: number;
  readonly boundary: number | null;
  readonly extras: number;
  readonly extrasType: string | null;
  readonly totalRuns: number;
  readonly isLegal: boolean;
  readonly isWicket: boolean;
  readonly wicketType: string | null;
  readonly isFreeHit: boolean;
  readonly scoreAfterRuns: number;
  readonly scoreAfterWickets: number;
  readonly scoreAfterLegalBalls: number;
  readonly shotAngle: number | null;
  readonly distance: number | null;
  readonly pitchX: number | null;
  readonly pitchY: number | null;
  readonly speedKmh: number | null;
  readonly length: string | null;
  readonly shotType: string | null;
}

async function insertBallBatch(
  queryFn: (sql: string, params: unknown[]) => Promise<unknown>,
  rows: readonly GeneratedBallRow[],
): Promise<void> {
  if (rows.length === 0) return;

  await queryFn(
    `INSERT INTO balls (
       id, match_id, cycle_id, seq, innings, over_number, ball_number,
       batter, non_striker, bowler,
       runs_off_bat, penalty_runs, runs_run, boundary, extras, extras_type, total_runs,
       is_legal, is_wicket, wicket_type, is_free_hit,
       score_after_runs, score_after_wickets, score_after_legal_balls,
       shot_angle, distance, pitch_x, pitch_y, speed_kmh, length, shot_type,
       commentary, commentary_status
     )
     SELECT
       t.*, NULL, 'pending'
     FROM UNNEST(
       $1::uuid[], $2::text[], $3::uuid[], $4::bigint[], $5::smallint[], $6::smallint[], $7::smallint[],
       $8::text[], $9::text[], $10::text[],
       $11::smallint[], $12::smallint[], $13::smallint[], $14::smallint[], $15::smallint[], $16::text[], $17::smallint[],
       $18::boolean[], $19::boolean[], $20::text[], $21::boolean[],
       $22::integer[], $23::smallint[], $24::integer[],
       $25::smallint[], $26::smallint[], $27::double precision[], $28::double precision[], $29::double precision[], $30::text[], $31::text[]
     ) AS t`,
    [
      rows.map((r) => r.id),
      rows.map((r) => r.matchId),
      rows.map((r) => r.cycleId),
      rows.map((r) => r.seq),
      rows.map((r) => r.innings),
      rows.map((r) => r.overNumber),
      rows.map((r) => r.ballNumber),
      rows.map((r) => r.batter),
      rows.map((r) => r.nonStriker),
      rows.map((r) => r.bowler),
      rows.map((r) => r.runsOffBat),
      rows.map((r) => r.penaltyRuns),
      rows.map((r) => r.runsRun),
      rows.map((r) => r.boundary),
      rows.map((r) => r.extras),
      rows.map((r) => r.extrasType),
      rows.map((r) => r.totalRuns),
      rows.map((r) => r.isLegal),
      rows.map((r) => r.isWicket),
      rows.map((r) => r.wicketType),
      rows.map((r) => r.isFreeHit),
      rows.map((r) => r.scoreAfterRuns),
      rows.map((r) => r.scoreAfterWickets),
      rows.map((r) => r.scoreAfterLegalBalls),
      rows.map((r) => r.shotAngle),
      rows.map((r) => r.distance),
      rows.map((r) => r.pitchX),
      rows.map((r) => r.pitchY),
      rows.map((r) => r.speedKmh),
      rows.map((r) => r.length),
      rows.map((r) => r.shotType),
    ],
  );
}

export async function seedBenchmarkFixture(rehearsalPool?: Pool): Promise<void> {
  const logger = pino({ level: 'silent' });
  const pool = rehearsalPool ?? createDatabasePool(getBenchmarkDatabaseUrl(), logger);
  const expectedDatabase = rehearsalPool ? 'rehearsal_source_test' : undefined;

  try {
    await assertBenchmarkDatabase(pool, expectedDatabase);
    const startMs = Date.now();

    const client = await pool.connect();
    let totalCycles = 0;
    let finalCycleStatus: 'active' | 'completed' = 'active';
    let finalCycleNumber = 1;
    let finalCycleBalls = 0;
    let finalInnings = 1;
    let finalOvers = '0.0';

    try {
      await assertBenchmarkDatabase(client, expectedDatabase);
      await client.query('BEGIN');

      await client.query(
        RESET_BENCHMARK_SQL,
      );
      await client.query(
        `INSERT INTO matches (id, team_a, team_b, match_format, venue, status, last_seq)
         VALUES ($1, $2, $3, $4, $5, 'live', 0)`,
        [
          DEMO_MATCH_CONFIG.matchId,
          'India',
          'Australia',
          DEMO_MATCH_CONFIG.format,
          DEMO_MATCH_CONFIG.venue,
        ],
      );

      const rng = createSeededRng(FIXTURE_SEED);
      let state: MatchState = createInitialMatchState(DEMO_MATCH_CONFIG, 1);
      let consecutiveIllegalDeliveries = 0;

      let currentCycleId = crypto.randomUUID();
      await client.query(
        `INSERT INTO match_cycles (id, match_id, cycle_number, status, started_at)
         VALUES ($1, $2, $3, 'active', clock_timestamp())`,
        [currentCycleId, DEMO_MATCH_CONFIG.matchId, state.cycleNumber],
      );
      totalCycles = 1;

      const batch: GeneratedBallRow[] = [];

      for (let seq = 1; seq <= TARGET_BALLS; seq += 1) {
        if (state.status === 'completed') {
          state = createNextCycleState(state, DEMO_MATCH_CONFIG);
          consecutiveIllegalDeliveries = 0;
          currentCycleId = crypto.randomUUID();
          await client.query(
            `INSERT INTO match_cycles (id, match_id, cycle_number, status, started_at)
             VALUES ($1, $2, $3, 'active', clock_timestamp())`,
            [currentCycleId, DEMO_MATCH_CONFIG.matchId, state.cycleNumber],
          );
          totalCycles += 1;
          finalCycleBalls = 0;
        }

        const outcome = generateDeliveryOutcome(state, rng, undefined, {
          consecutiveIllegalDeliveries,
        });
        const bowler = getPlayer(state.currentInningsState.currentBowlerId);
        const tracking = generateSimulatedTracking(outcome, bowler.bowlingStyle, rng);
        const result = applyDelivery(state, outcome, tracking, DEMO_MATCH_CONFIG);
        state = result.state;

        if (result.inningsCompleted || result.matchCompleted || result.delivery.isLegal) {
          consecutiveIllegalDeliveries = 0;
        } else {
          consecutiveIllegalDeliveries += 1;
        }

        finalCycleBalls += 1;
        finalCycleNumber = state.cycleNumber;
        finalInnings = result.delivery.innings;
        finalOvers = result.delivery.scoreAfter.overs;

        batch.push({
          id: crypto.randomUUID(),
          matchId: DEMO_MATCH_CONFIG.matchId,
          cycleId: currentCycleId,
          seq,
          innings: result.delivery.innings,
          overNumber: result.delivery.over,
          ballNumber: result.delivery.ball,
          batter: result.delivery.batterId,
          nonStriker: result.delivery.nonStrikerId,
          bowler: result.delivery.bowlerId,
          runsOffBat: result.delivery.runsOffBat,
          penaltyRuns: result.delivery.penaltyRuns,
          runsRun: result.delivery.runsRun,
          boundary: result.delivery.boundary,
          extras: result.delivery.extras,
          extrasType: result.delivery.extrasType,
          totalRuns: result.delivery.totalRuns,
          isLegal: result.delivery.isLegal,
          isWicket: result.delivery.isWicket,
          wicketType: result.delivery.wicketType,
          isFreeHit: result.delivery.isFreeHit,
          scoreAfterRuns: result.delivery.scoreAfter.runs,
          scoreAfterWickets: result.delivery.scoreAfter.wickets,
          scoreAfterLegalBalls: result.delivery.scoreAfter.legalBalls,
          shotAngle: tracking?.shotAngle ?? null,
          distance: tracking?.distance ?? null,
          pitchX: tracking?.pitchX ?? null,
          pitchY: tracking?.pitchY ?? null,
          speedKmh: tracking?.speedKmh ?? null,
          length: tracking?.length ?? null,
          shotType: tracking?.shotType ?? null,
        });

        if (batch.length >= BATCH_SIZE) {
          await insertBallBatch((sql, params) => client.query(sql, params), batch);
          batch.length = 0;
        }

        if (result.matchCompleted && state.result) {
          await client.query(
            `UPDATE match_cycles
             SET status = 'completed',
                 ended_at = clock_timestamp(),
                 result_summary = $2::jsonb
             WHERE id = $1`,
            [
              currentCycleId,
              JSON.stringify({
                result: state.result,
                innings: state.completedInnings,
              }),
            ],
          );
          finalCycleStatus = 'completed';
        } else {
          finalCycleStatus = 'active';
        }
      }

      if (batch.length > 0) {
        await insertBallBatch((sql, params) => client.query(sql, params), batch);
      }

      await client.query(
        `UPDATE matches
         SET last_seq = $2,
             status = 'live',
             updated_at = clock_timestamp()
         WHERE id = $1`,
        [DEMO_MATCH_CONFIG.matchId, TARGET_BALLS],
      );

      await client.query(
        `INSERT INTO match_runtime_state (
           match_id, cycle_id, state_json, rng_state,
           consecutive_illegal_deliveries, next_delivery_at, updated_at
         )
         VALUES ($1, $2, $3::jsonb, $4, $5, clock_timestamp() + interval '2500 milliseconds', clock_timestamp())`,
        [
          DEMO_MATCH_CONFIG.matchId,
          currentCycleId,
          JSON.stringify(wrapSnapshot(state)),
          rng.getState(),
          consecutiveIllegalDeliveries,
        ],
      );

      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }

    const loadMs = Date.now() - startMs;

    // Verify exact count and sequence contiguity before measuring.
    const verifyRes = await pool.query<{
      ball_count: string;
      min_seq: string;
      max_seq: string;
      last_seq: string;
    }>(
      `SELECT
         COUNT(*)::text AS ball_count,
         MIN(seq)::text AS min_seq,
         MAX(seq)::text AS max_seq,
         (SELECT last_seq::text FROM matches WHERE id = $1) AS last_seq
       FROM balls
       WHERE match_id = $1`,
      [DEMO_MATCH_CONFIG.matchId],
    );
    const verify = verifyRes.rows[0];
    if (
      Number(verify?.ball_count) !== TARGET_BALLS ||
      Number(verify?.min_seq) !== 1 ||
      Number(verify?.max_seq) !== TARGET_BALLS ||
      Number(verify?.last_seq) !== TARGET_BALLS
    ) {
      throw new Error(`Fixture verification failed: ${JSON.stringify(verify)}`);
    }

    // Run VACUUM (ANALYZE) on measured tables before relation sizes and EXPLAIN.
    await pool.query('VACUUM (ANALYZE) balls, match_cycles, match_runtime_state, matches');

    const sizeRes = await pool.query<{
      table_name: string;
      row_estimate: string;
      table_bytes: string;
      index_bytes: string;
      total_bytes: string;
    }>(`
      SELECT
        c.relname AS table_name,
        c.reltuples::bigint::text AS row_estimate,
        pg_table_size(c.oid)::text AS table_bytes,
        pg_indexes_size(c.oid)::text AS index_bytes,
        pg_total_relation_size(c.oid)::text AS total_bytes
      FROM pg_class c
      JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'public'
        AND c.relname IN ('balls', 'match_cycles', 'match_runtime_state', 'matches')
      ORDER BY pg_total_relation_size(c.oid) DESC
    `);

    const dbSizeRes = await pool.query<{ db_bytes: string }>(
      "SELECT pg_database_size(current_database())::text AS db_bytes",
    );

    const explainRes = await pool.query<{ 'QUERY PLAN': string }>(
      `EXPLAIN (ANALYZE, BUFFERS)
       SELECT b.*, c.cycle_number
       FROM balls b
       JOIN match_cycles c ON c.id = b.cycle_id AND c.match_id = b.match_id
       WHERE b.match_id = $1
         AND b.seq > $2
         AND b.seq <= $3
       ORDER BY b.seq ASC
       LIMIT 500`,
      [DEMO_MATCH_CONFIG.matchId, 99_500, 100_000],
    );

    const tables = sizeRes.rows.map((r) => ({
      table: r.table_name,
      rows: Number(r.row_estimate),
      tableBytes: Number(r.table_bytes),
      indexBytes: Number(r.index_bytes),
      totalBytes: Number(r.total_bytes),
    }));
    const ballsRow = tables.find((t) => t.table === 'balls');
    const sumTotalBytes = tables.reduce((acc, t) => acc + t.totalBytes, 0);

    console.log(
      JSON.stringify(
        {
          fixture: {
            seed: FIXTURE_SEED,
            targetBalls: TARGET_BALLS,
            verifiedCount: Number(verify.ball_count),
            minSeq: Number(verify.min_seq),
            maxSeq: Number(verify.max_seq),
            matchesLastSeq: Number(verify.last_seq),
            totalCycles,
            finalCycleNumber,
            finalCycleStatus,
            finalCycleIncomplete: finalCycleStatus !== 'completed',
            finalCycleBalls,
            finalInnings,
            finalOvers,
            loadElapsedMs: loadMs,
          },
          storage: {
            tables,
            sumMeasuredTotalBytes: sumTotalBytes,
            databaseTotalBytes: Number(dbSizeRes.rows[0]?.db_bytes ?? '0'),
            bytesPerBallTableOnly: ballsRow ? round2(ballsRow.tableBytes / TARGET_BALLS) : 0,
            bytesPerBallTotalWithIndexes: ballsRow
              ? round2(ballsRow.totalBytes / TARGET_BALLS)
              : 0,
          },
          explainPlan: explainRes.rows.map((r) => r['QUERY PLAN']),
        },
        null,
        2,
      ),
    );
  } finally {
    if (!rehearsalPool) await pool.end();
  }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  void seedBenchmarkFixture();
}
