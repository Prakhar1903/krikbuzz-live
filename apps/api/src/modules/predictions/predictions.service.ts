import type { Pool, PoolClient } from 'pg';
import { AppError } from '../../utils/errors.js';
import { parsePgBigIntToSafeNumber } from '../simulator/simulator.mapper.js';
import {
  findPendingPredictionForTarget,
  findRecentSettledPredictions,
  insertPrediction,
  lockMatchForPrediction,
  readMatchForPrediction,
  type PredictionMatchRow,
  readRuntimeAndMaxCycle,
} from './predictions.repository.js';
import {
  assertPredictionTargetEligible,
  evaluatePredictionContext,
} from './predictions.rules.js';
import type {
  PredictionBucket,
  PredictionDbRow,
  PredictionStateResponse,
  PublicPrediction,
} from './predictions.types.js';

const RECENT_RESULTS_LIMIT = 5;

function toIso(value: Date | string): string {
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

export function mapPredictionRowToPublic(row: PredictionDbRow): PublicPrediction {
  return {
    id: row.id,
    matchId: row.match_id,
    cycleNumber: row.cycle_number,
    innings: row.innings,
    over: row.over_number,
    displayOver: row.over_number + 1,
    bucket: row.bucket,
    status: row.status,
    pointsAwarded: row.points_awarded,
    actualRuns: row.actual_runs,
    actualBucket: row.actual_bucket,
    submittedAt: toIso(row.submitted_at),
    settledAt: row.settled_at ? toIso(row.settled_at) : null,
  };
}

function isDuplicatePredictionError(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) return false;
  const pgErr = error as { code?: string; constraint?: string };
  return pgErr.code === '23505' && pgErr.constraint === 'predictions_unique_user_over';
}

export interface SubmitPredictionParams {
  readonly matchId: string;
  readonly userId: string;
  readonly innings: 1 | 2;
  readonly over: number;
  readonly bucket: PredictionBucket;
  readonly expectedCycleNumber?: number;
  /** Optional test hook executed inside transaction after lock + insert, before COMMIT. */
  readonly beforeCommitHook?: () => void | Promise<void>;
}

export interface PredictionsService {
  submitPrediction: (params: SubmitPredictionParams) => Promise<PublicPrediction>;
  getPredictionState: (matchId: string, userId: string | null) => Promise<PredictionStateResponse>;
}

async function readContext(client: PoolClient, match: PredictionMatchRow) {
  const lastSeq = parsePgBigIntToSafeNumber(match.last_seq, 'matches.last_seq');
  const { runtime, maxCycleNumber } = await readRuntimeAndMaxCycle(client, match.id);
  const context = evaluatePredictionContext({
    matchId: match.id,
    teamA: match.team_a,
    matchStatus: match.status,
    lastSeq,
    maxCycleNumber,
    runtime,
    runtimeStateJson: runtime?.state_json ?? null,
  });
  return { context, lastSeq };
}

export function createPredictionsService(pool: Pool): PredictionsService {
  async function submitPrediction(params: SubmitPredictionParams): Promise<PublicPrediction> {
    const client = await pool.connect();

    try {
      await client.query('BEGIN');

      const match = await lockMatchForPrediction(client, params.matchId);
      if (!match) {
        throw new AppError(404, 'MATCH_NOT_FOUND', `Match "${params.matchId}" was not found.`);
      }

      const { context } = await readContext(client, match);

      const target = assertPredictionTargetEligible({
        context,
        requestedInnings: params.innings,
        requestedOver: params.over,
        expectedCycleNumber: params.expectedCycleNumber,
      });

      let inserted: PredictionDbRow;
      try {
        inserted = await insertPrediction(client, {
          matchId: match.id,
          cycleNumber: target.cycleNumber,
          userId: params.userId,
          innings: target.innings,
          overNumber: target.over,
          bucket: params.bucket,
        });
      } catch (error) {
        if (isDuplicatePredictionError(error)) {
          throw new AppError(
            409,
            'PREDICTION_ALREADY_EXISTS',
            `You already submitted a prediction for Over ${target.displayOver} (innings ${target.innings}).`,
          );
        }
        throw error;
      }

      if (params.beforeCommitHook) {
        await params.beforeCommitHook();
      }

      await client.query('COMMIT');
      return mapPredictionRowToPublic(inserted);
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

  async function getPredictionState(
    matchId: string,
    userId: string | null,
  ): Promise<PredictionStateResponse> {
    const client = await pool.connect();

    try {
      await client.query('BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');

      const match = await readMatchForPrediction(client, matchId);
      if (!match) {
        throw new AppError(404, 'MATCH_NOT_FOUND', `Match "${matchId}" was not found.`);
      }

      const { context, lastSeq } = await readContext(client, match);

      let myPrediction: PublicPrediction | null = null;
      let activePrediction: PublicPrediction | null = null;
      let recentResults: PublicPrediction[] = [];

      if (userId) {
        if (context.window.status === 'open') {
          const openRow = await findPendingPredictionForTarget(client, {
            matchId: match.id,
            cycleNumber: context.window.cycleNumber,
            userId,
            innings: context.window.innings,
            overNumber: context.window.over,
          });
          myPrediction = openRow ? mapPredictionRowToPublic(openRow) : null;
        }

        if (
          context.hasCurrentOverStarted &&
          context.currentInnings !== null &&
          context.currentOver !== null
        ) {
          const activeRow = await findPendingPredictionForTarget(client, {
            matchId: match.id,
            cycleNumber: context.activeCycleNumber,
            userId,
            innings: context.currentInnings,
            overNumber: context.currentOver,
          });
          activePrediction = activeRow ? mapPredictionRowToPublic(activeRow) : null;
        }

        const recentRows = await findRecentSettledPredictions(client, {
          matchId: match.id,
          userId,
          limit: RECENT_RESULTS_LIMIT,
        });
        recentResults = recentRows.map(mapPredictionRowToPublic);
      }

      await client.query('COMMIT');

      return {
        matchId: match.id,
        asOfSeq: lastSeq,
        cycleNumber: context.window.cycleNumber,
        window: context.window,
        myPrediction,
        activePrediction,
        recentResults,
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

  return {
    submitPrediction,
    getPredictionState,
  };
}
