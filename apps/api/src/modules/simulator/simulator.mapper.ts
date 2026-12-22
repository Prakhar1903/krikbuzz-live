import { formatOvers, getDeliveryLabel } from '../cricket/statistics.js';
import type { MatchState, SimulatedTracking } from '../cricket/types.js';
import {
  NewerSnapshotVersionError,
  SNAPSHOT_SCHEMA_VERSION,
  SnapshotValidationError,
  type BallDbRow,
  type PublicBall,
  type SnapshotEnvelope,
} from './simulator.types.js';

export function parsePgBigIntToSafeNumber(value: string | number, field: string): number {
  const numeric = typeof value === 'number' ? value : Number(value);
  if (!Number.isSafeInteger(numeric) || numeric < 0) {
    throw new Error(`Unsafe integer value for ${field}: ${String(value)}`);
  }
  return numeric;
}

export function parseUnsigned32BitRngState(value: string | number): number {
  const numeric = typeof value === 'number' ? value : Number(value);
  if (!Number.isInteger(numeric) || numeric < 0 || numeric > 4294967295) {
    throw new SnapshotValidationError(`Invalid stored rng_state: ${String(value)}`);
  }
  return numeric >>> 0;
}

export function wrapSnapshot(matchState: MatchState): SnapshotEnvelope {
  return {
    schema_version: SNAPSHOT_SCHEMA_VERSION,
    match_state: matchState,
  };
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function assertValidMatchState(state: unknown, expectedMatchId: string): asserts state is MatchState {
  if (!isPlainRecord(state)) {
    throw new SnapshotValidationError('match_state must be an object.');
  }

  if (state.matchId !== expectedMatchId) {
    throw new SnapshotValidationError('match_state.matchId does not match expected match.');
  }

  if (typeof state.cycleNumber !== 'number' || !Number.isInteger(state.cycleNumber) || state.cycleNumber < 1) {
    throw new SnapshotValidationError('Invalid match_state.cycleNumber.');
  }

  if (state.status !== 'in_progress' && state.status !== 'completed') {
    throw new SnapshotValidationError('Invalid match_state.status.');
  }

  if (state.currentInnings !== 1 && state.currentInnings !== 2) {
    throw new SnapshotValidationError('Invalid match_state.currentInnings.');
  }

  const inn = state.currentInningsState;
  if (!isPlainRecord(inn)) {
    throw new SnapshotValidationError('Missing match_state.currentInningsState.');
  }

  const requiredStrings = ['strikerId', 'nonStrikerId', 'currentBowlerId', 'battingTeamId', 'bowlingTeamId'];
  for (const field of requiredStrings) {
    if (typeof inn[field] !== 'string' || (inn[field] as string).length === 0) {
      throw new SnapshotValidationError(`Missing innings field: ${field}`);
    }
  }

  const requiredInts = [
    'runs', 'wickets', 'legalBalls', 'totalDeliveries', 'nextBatterIndex', 'currentOverRuns',
  ];
  for (const field of requiredInts) {
    const val = inn[field];
    if (typeof val !== 'number' || !Number.isInteger(val) || val < 0) {
      throw new SnapshotValidationError(`Invalid innings numeric field: ${field}`);
    }
  }

  if (!Array.isArray(inn.currentOverDeliveries)) {
    throw new SnapshotValidationError('Missing or malformed innings currentOverDeliveries.');
  }

  if (
    typeof inn.freeHitPending !== 'boolean' ||
    !Array.isArray(inn.bowlingSchedule) ||
    !isPlainRecord(inn.battingStats) ||
    !isPlainRecord(inn.bowlingStats) ||
    !isPlainRecord(inn.extras) ||
    !isPlainRecord(inn.currentPartnership) ||
    !Array.isArray(inn.fallOfWickets) ||
    !Array.isArray(state.completedInnings)
  ) {
    throw new SnapshotValidationError('Malformed innings or completedInnings structure.');
  }
}

export function unwrapAndValidateSnapshot(raw: unknown, expectedMatchId: string): MatchState {
  if (!isPlainRecord(raw)) {
    throw new SnapshotValidationError('Runtime snapshot envelope is not an object.');
  }

  const version = raw.schema_version;
  if (typeof version !== 'number' || !Number.isInteger(version) || version < 1) {
    throw new SnapshotValidationError('Missing or invalid snapshot schema_version.');
  }

  // Newer schema versions written by a newer replica during rollout must be
  // preserved intact rather than aborted by an older replica.
  if (version > SNAPSHOT_SCHEMA_VERSION) {
    throw new NewerSnapshotVersionError(version);
  }

  assertValidMatchState(raw.match_state, expectedMatchId);
  return raw.match_state;
}

export function mapBallRowToPublicBall(row: BallDbRow): PublicBall {
  const seq = parsePgBigIntToSafeNumber(row.seq, 'balls.seq');
  const { label } = getDeliveryLabel(row.over_number * 6 + (row.ball_number - 1));
  const createdAt =
    row.created_at instanceof Date ? row.created_at.toISOString() : new Date(row.created_at).toISOString();

  const hasTracking =
    row.length !== null && row.speed_kmh !== null && row.pitch_x !== null && row.pitch_y !== null;

  const tracking: SimulatedTracking | null = hasTracking
    ? {
        shotAngle: row.shot_angle,
        distance: row.distance,
        pitchX: row.pitch_x!,
        pitchY: row.pitch_y!,
        speedKmh: row.speed_kmh!,
        length: row.length!,
        shotType: row.shot_type,
      }
    : null;

  return {
    id: row.id,
    matchId: row.match_id,
    cycleId: row.cycle_id,
    cycleNumber: row.cycle_number,
    seq,
    innings: row.innings === 2 ? 2 : 1,
    over: row.over_number,
    ball: row.ball_number,
    label,
    batterId: row.batter,
    nonStrikerId: row.non_striker,
    bowlerId: row.bowler,
    runsOffBat: row.runs_off_bat,
    penaltyRuns: row.penalty_runs,
    runsRun: row.runs_run,
    boundary: row.boundary === 4 ? 4 : row.boundary === 6 ? 6 : null,
    extras: row.extras,
    extrasType: row.extras_type,
    totalRuns: row.total_runs,
    isLegal: row.is_legal,
    isWicket: row.is_wicket,
    wicketType: row.wicket_type,
    isFreeHit: row.is_free_hit,
    scoreAfter: {
      runs: row.score_after_runs,
      wickets: row.score_after_wickets,
      legalBalls: row.score_after_legal_balls,
      overs: formatOvers(row.score_after_legal_balls),
    },
    tracking,
    commentary: row.commentary,
    commentaryStatus: row.commentary_status,
    createdAt,
  };
}
