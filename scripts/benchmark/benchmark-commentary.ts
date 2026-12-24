import crypto from 'node:crypto';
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
import { assertBenchmarkDatabase, getBenchmarkDatabaseUrl, RESET_BENCHMARK_SQL, round2 } from './common.js';

const SAMPLE_BALLS = 10_000;
const SEED = 20261221;
const BATCH_SIZE = 1000;

function makeRealisticCommentary(seq: number, batterId: string, bowlerId: string, totalRuns: number): string {
  const templates = [
    `Ball ${seq}: ${bowlerId} hits a hard length outside off, ${batterId} punches cleanly through cover for ${totalRuns} run(s).`,
    `Ball ${seq}: ${bowlerId} angles one into the pads, ${batterId} clips it wrists-first toward deep square leg for ${totalRuns}.`,
    `Ball ${seq}: Good pace from ${bowlerId}, ${batterId} rides the bounce under the floodlights at Wankhede for ${totalRuns}.`,
    `Ball ${seq}: ${bowlerId} drags the length back slightly, ${batterId} waits deep in the crease and works ${totalRuns} into the gap.`,
  ];
  return templates[seq % templates.length]!;
}

async function loadAndMeasure(
  pool: ReturnType<typeof createDatabasePool>,
  withCommentary: boolean,
): Promise<{
  readonly tableBytes: number;
  readonly indexBytes: number;
  readonly totalBytes: number;
  readonly avgCommentaryChars: number;
}> {
  const client = await pool.connect();
  let totalChars = 0;

  try {
    await assertBenchmarkDatabase(client);
    await client.query('BEGIN');
    await client.query(
      RESET_BENCHMARK_SQL,
    );
    await client.query(
      `INSERT INTO matches (id, team_a, team_b, match_format, venue, status, last_seq)
       VALUES ($1, $2, $3, $4, $5, 'live', $6)`,
      [
        DEMO_MATCH_CONFIG.matchId,
        'India',
        'Australia',
        DEMO_MATCH_CONFIG.format,
        DEMO_MATCH_CONFIG.venue,
        SAMPLE_BALLS,
      ],
    );

    const rng = createSeededRng(SEED);
    let state: MatchState = createInitialMatchState(DEMO_MATCH_CONFIG, 1);
    let consecutiveIllegalDeliveries = 0;
    let currentCycleId = crypto.randomUUID();
    await client.query(
      `INSERT INTO match_cycles (id, match_id, cycle_number, status, started_at)
       VALUES ($1, $2, $3, 'active', clock_timestamp())`,
      [currentCycleId, DEMO_MATCH_CONFIG.matchId, state.cycleNumber],
    );

    let batch: Array<unknown[]> = [];
    const flush = async () => {
      if (batch.length === 0) return;
      await client.query(
        `INSERT INTO balls (
           id, match_id, cycle_id, seq, innings, over_number, ball_number,
           batter, non_striker, bowler,
           runs_off_bat, penalty_runs, runs_run, boundary, extras, extras_type, total_runs,
           is_legal, is_wicket, wicket_type, is_free_hit,
           score_after_runs, score_after_wickets, score_after_legal_balls,
           shot_angle, distance, pitch_x, pitch_y, speed_kmh, length, shot_type,
           commentary, commentary_status, commentary_seq, commentary_source, commentary_updated_at
         )
         SELECT * FROM UNNEST(
           $1::uuid[], $2::text[], $3::uuid[], $4::bigint[], $5::smallint[], $6::smallint[], $7::smallint[],
           $8::text[], $9::text[], $10::text[],
           $11::smallint[], $12::smallint[], $13::smallint[], $14::smallint[], $15::smallint[], $16::text[], $17::smallint[],
           $18::boolean[], $19::boolean[], $20::text[], $21::boolean[],
           $22::integer[], $23::smallint[], $24::integer[],
           $25::smallint[], $26::smallint[], $27::double precision[], $28::double precision[], $29::double precision[], $30::text[], $31::text[],
           $32::text[], $33::text[], $34::bigint[], $35::text[], $36::timestamptz[]
         )`,
        batch[0]!.map((_, colIdx) => batch.map((row) => row[colIdx])),
      );
      batch = [];
    };

    for (let seq = 1; seq <= SAMPLE_BALLS; seq += 1) {
      if (state.status === 'completed') {
        state = createNextCycleState(state, DEMO_MATCH_CONFIG);
        consecutiveIllegalDeliveries = 0;
        currentCycleId = crypto.randomUUID();
        await client.query(
          `INSERT INTO match_cycles (id, match_id, cycle_number, status, started_at)
           VALUES ($1, $2, $3, 'active', clock_timestamp())`,
          [currentCycleId, DEMO_MATCH_CONFIG.matchId, state.cycleNumber],
        );
      }

      const outcome = generateDeliveryOutcome(state, rng, undefined, {
        consecutiveIllegalDeliveries,
      });
      const bowler = getPlayer(state.currentInningsState.currentBowlerId);
      const tracking = generateSimulatedTracking(outcome, bowler.bowlingStyle, rng);
      const result = applyDelivery(state, outcome, tracking, DEMO_MATCH_CONFIG);
      state = result.state;
      consecutiveIllegalDeliveries =
        result.inningsCompleted || result.matchCompleted || result.delivery.isLegal
          ? 0
          : consecutiveIllegalDeliveries + 1;

      const commentary = withCommentary
        ? makeRealisticCommentary(
            seq,
            result.delivery.batterId,
            result.delivery.bowlerId,
            result.delivery.totalRuns,
          )
        : null;
      if (commentary) totalChars += commentary.length;

      batch.push([
        crypto.randomUUID(),
        DEMO_MATCH_CONFIG.matchId,
        currentCycleId,
        seq,
        result.delivery.innings,
        result.delivery.over,
        result.delivery.ball,
        result.delivery.batterId,
        result.delivery.nonStrikerId,
        result.delivery.bowlerId,
        result.delivery.runsOffBat,
        result.delivery.penaltyRuns,
        result.delivery.runsRun,
        result.delivery.boundary,
        result.delivery.extras,
        result.delivery.extrasType,
        result.delivery.totalRuns,
        result.delivery.isLegal,
        result.delivery.isWicket,
        result.delivery.wicketType,
        result.delivery.isFreeHit,
        result.delivery.scoreAfter.runs,
        result.delivery.scoreAfter.wickets,
        result.delivery.scoreAfter.legalBalls,
        tracking?.shotAngle ?? null,
        tracking?.distance ?? null,
        tracking?.pitchX ?? null,
        tracking?.pitchY ?? null,
        tracking?.speedKmh ?? null,
        tracking?.length ?? null,
        tracking?.shotType ?? null,
        commentary,
        withCommentary ? 'ready' : 'pending',
        withCommentary ? seq : null,
        withCommentary ? 'ai' : null,
        withCommentary ? new Date() : null,
      ]);

      if (batch.length >= BATCH_SIZE) await flush();

      if (result.matchCompleted) {
        await client.query(
          `UPDATE match_cycles SET status = 'completed', ended_at = clock_timestamp() WHERE id = $1`,
          [currentCycleId],
        );
      }
    }
    await flush();
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }

  await pool.query('VACUUM (ANALYZE) balls, match_cycles, match_runtime_state, matches');
  const res = await pool.query<{
    table_bytes: string;
    index_bytes: string;
    total_bytes: string;
  }>(
    `SELECT
       pg_table_size('balls')::text AS table_bytes,
       pg_indexes_size('balls')::text AS index_bytes,
       pg_total_relation_size('balls')::text AS total_bytes`,
  );
  const row = res.rows[0]!;
  return {
    tableBytes: Number(row.table_bytes),
    indexBytes: Number(row.index_bytes),
    totalBytes: Number(row.total_bytes),
    avgCommentaryChars: withCommentary ? round2(totalChars / SAMPLE_BALLS) : 0,
  };
}

async function main(): Promise<void> {
  const logger = pino({ level: 'silent' });
  const pool = createDatabasePool(getBenchmarkDatabaseUrl(), logger);
  try {
    await assertBenchmarkDatabase(pool);
    const withoutCommentary = await loadAndMeasure(pool, false);
    const withCommentary = await loadAndMeasure(pool, true);
    const deltaTableBytes = withCommentary.tableBytes - withoutCommentary.tableBytes;
    const deltaTotalBytes = withCommentary.totalBytes - withoutCommentary.totalBytes;

    console.log(
      JSON.stringify(
        {
          sampleBalls: SAMPLE_BALLS,
          withoutCommentary,
          withCommentary,
          incrementalTableBytesPerBall: round2(deltaTableBytes / SAMPLE_BALLS),
          incrementalTotalBytesPerBall: round2(deltaTotalBytes / SAMPLE_BALLS),
        },
        null,
        2,
      ),
    );
  } finally {
    await pool.end();
  }
}

void main();
