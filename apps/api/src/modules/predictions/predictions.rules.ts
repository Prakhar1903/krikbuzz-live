import type { MatchStatus } from '@krikbuzz/shared';
import { AppError } from '../../utils/errors.js';
import {
  getTeam,
  MAX_LEGAL_BALLS,
  LEGAL_BALLS_PER_OVER,
  OVERS_PER_INNINGS,
  type MatchState,
} from '../cricket/index.js';
import { unwrapAndValidateSnapshot } from '../simulator/simulator.mapper.js';
import {
  NewerSnapshotVersionError,
  SnapshotValidationError,
} from '../simulator/simulator.types.js';
import type { PredictionRuntimeRow } from './predictions.repository.js';
import type {
  PredictionBucket,
  PredictionPoints,
  PredictionWindow,
} from './predictions.types.js';

const BUCKET_ORDER: readonly PredictionBucket[] = ['0-5', '6-10', '11+'];

export function classifyRunsBucket(runs: number): PredictionBucket {
  if (!Number.isInteger(runs) || runs < 0) {
    throw new Error(`Invalid run total for bucket classification: ${String(runs)}`);
  }
  if (runs <= 5) return '0-5';
  if (runs <= 10) return '6-10';
  return '11+';
}

export function calculatePredictionPoints(
  predicted: PredictionBucket,
  actual: PredictionBucket,
): PredictionPoints {
  if (predicted === actual) return 10;
  const diff = Math.abs(BUCKET_ORDER.indexOf(predicted) - BUCKET_ORDER.indexOf(actual));
  return diff === 1 ? 3 : 0;
}

export interface EvaluatedPredictionContext {
  readonly window: PredictionWindow;
  readonly activeCycleNumber: number;
  readonly currentInnings: 1 | 2 | null;
  readonly currentOver: number | null;
  readonly hasCurrentOverStarted: boolean;
}

/**
 * Derives the single eligible prediction window from authoritative match & snapshot state.
 * Shared by both GET /predictions and POST /predictions so eligibility never diverges.
 */
export function evaluatePredictionContext(params: {
  readonly matchId: string;
  readonly teamA: string;
  readonly matchStatus: MatchStatus;
  readonly lastSeq: number;
  readonly maxCycleNumber: number;
  readonly runtime?: PredictionRuntimeRow | null;
  readonly runtimeStateJson: unknown | null;
}): EvaluatedPredictionContext {
  if (params.runtimeStateJson === null) {
    // Scheduled initial match with no deliveries yet -> Cycle (max + 1), Innings 1, Over 0.
    if (params.matchStatus === 'scheduled' && params.lastSeq === 0) {
      const nextCycle = params.maxCycleNumber + 1;
      return {
        window: {
          status: 'open',
          cycleNumber: nextCycle,
          innings: 1,
          over: 0,
          displayOver: 1,
          battingTeam: params.teamA,
        },
        activeCycleNumber: nextCycle,
        currentInnings: 1,
        currentOver: 0,
        hasCurrentOverStarted: false,
      };
    }

    return {
      window: {
        status: 'unavailable',
        cycleNumber: params.maxCycleNumber > 0 ? params.maxCycleNumber : null,
        reason: 'RUNTIME_UNAVAILABLE',
      },
      activeCycleNumber: Math.max(1, params.maxCycleNumber),
      currentInnings: null,
      currentOver: null,
      hasCurrentOverStarted: false,
    };
  }

  let state: MatchState;
  try {
    state = unwrapAndValidateSnapshot(params.runtimeStateJson, params.matchId);
    const { runtime } = params;
    const inn = state.currentInningsState;
    if (
      params.matchStatus !== 'live' ||
      state.cycleNumber !== params.maxCycleNumber ||
      inn.inningsNumber !== state.currentInnings ||
      !getTeam(inn.battingTeamId)?.name ||
      inn.legalBalls > MAX_LEGAL_BALLS ||
      inn.totalDeliveries < inn.legalBalls ||
      (state.status === 'in_progress' && inn.legalBalls === MAX_LEGAL_BALLS) ||
      (state.status === 'completed' && state.currentInnings !== 2)
    ) {
      throw new SnapshotValidationError('Inconsistent prediction snapshot.');
    }
    if (runtime) {
      // Immediately after the innings break the last ball belongs to innings 1.
      const atBreak = state.currentInnings === 2 && inn.totalDeliveries === 0;
      const expectedStatus = state.status === 'completed' ? 'completed' : 'active';
      if (
        runtime.cycle_number !== state.cycleNumber ||
        runtime.cycle_status !== expectedStatus ||
        runtime.last_innings !== (atBreak ? 1 : state.currentInnings) ||
        (!atBreak && runtime.last_legal_balls !== inn.legalBalls)
      ) {
        throw new SnapshotValidationError('Prediction snapshot disagrees with match history.');
      }
      if (!atBreak && state.status === 'in_progress') {
        const over = Math.floor(inn.legalBalls / LEGAL_BALLS_PER_OVER);
        const expectedLastOver = inn.currentOverDeliveries.length ? over : over - 1;
        if (runtime.last_over !== expectedLastOver) {
          throw new SnapshotValidationError('Inconsistent current over.');
        }
      }
    }
  } catch (error) {
    if (error instanceof SnapshotValidationError || error instanceof NewerSnapshotVersionError) {
      return {
        window: {
          status: 'unavailable',
          cycleNumber: params.maxCycleNumber > 0 ? params.maxCycleNumber : null,
          reason: 'INVALID_RUNTIME_STATE',
        },
        activeCycleNumber: Math.max(1, params.maxCycleNumber),
        currentInnings: null,
        currentOver: null,
        hasCurrentOverStarted: false,
      };
    }
    throw error;
  }

  // Completed match: simulator will start (cycleNumber + 1, innings 1, over 0) on next ball.
  if (state.status === 'completed') {
    const nextCycle = state.cycleNumber + 1;
    return {
      window: {
        status: 'open',
        cycleNumber: nextCycle,
        innings: 1,
        over: 0,
        displayOver: 1,
        battingTeam: params.teamA,
      },
      activeCycleNumber: nextCycle,
      currentInnings: 1,
      currentOver: 0,
      hasCurrentOverStarted: false,
    };
  }

  const inn = state.currentInningsState;
  const currentOver = Math.floor(inn.legalBalls / LEGAL_BALLS_PER_OVER);
  // Any physical delivery (including a wide or no-ball at X.0) locks over X immediately.
  const hasCurrentOverStarted =
    inn.legalBalls % LEGAL_BALLS_PER_OVER !== 0 || inn.currentOverDeliveries.length > 0;

  const targetOver = hasCurrentOverStarted ? currentOver + 1 : currentOver;

  if (targetOver >= OVERS_PER_INNINGS) {
    return {
      window: {
        status: 'unavailable',
        cycleNumber: state.cycleNumber,
        reason: 'FINAL_OVER_IN_PROGRESS',
      },
      activeCycleNumber: state.cycleNumber,
      currentInnings: inn.inningsNumber,
      currentOver,
      hasCurrentOverStarted,
    };
  }

  return {
    window: {
      status: 'open',
      cycleNumber: state.cycleNumber,
      innings: inn.inningsNumber,
      over: targetOver,
      displayOver: targetOver + 1,
      battingTeam: getTeam(inn.battingTeamId).name,
    },
    activeCycleNumber: state.cycleNumber,
    currentInnings: inn.inningsNumber,
    currentOver,
    hasCurrentOverStarted,
  };
}

export function assertPredictionTargetEligible(params: {
  readonly context: EvaluatedPredictionContext;
  readonly requestedInnings: 1 | 2;
  readonly requestedOver: number;
  readonly expectedCycleNumber?: number;
}): {
  readonly cycleNumber: number;
  readonly innings: 1 | 2;
  readonly over: number;
  readonly displayOver: number;
} {
  const { context, requestedInnings, requestedOver, expectedCycleNumber } = params;

  if (
    expectedCycleNumber !== undefined &&
    expectedCycleNumber !== context.activeCycleNumber
  ) {
    throw new AppError(
      409,
      'STALE_MATCH_CYCLE',
      `Prediction targets cycle ${expectedCycleNumber}, but active cycle is ${context.activeCycleNumber}.`,
    );
  }

  if (
    context.window.status === 'unavailable' &&
    context.window.reason === 'FINAL_OVER_IN_PROGRESS' &&
    context.currentInnings !== null &&
    requestedInnings <= context.currentInnings
  ) {
    throw new AppError(409, 'PREDICTION_LOCKED', 'This over has already started or finished.');
  }

  if (context.window.status !== 'open') {
    throw new AppError(
      409,
      'PREDICTION_WINDOW_UNAVAILABLE',
      'No prediction window is currently open for this match.',
    );
  }

  const { window } = context;
  if (requestedInnings === window.innings && requestedOver === window.over) {
    return {
      cycleNumber: window.cycleNumber,
      innings: window.innings,
      over: window.over,
      displayOver: window.displayOver,
    };
  }

  // Distinguish already-locked past/in-progress overs from distant future targets.
  const isPastInnings = requestedInnings < window.innings;
  const isStartedOrPastOver =
    requestedInnings === window.innings && requestedOver < window.over;

  if (isPastInnings || isStartedOrPastOver) {
    throw new AppError(
      409,
      'PREDICTION_LOCKED',
      `Over ${requestedOver + 1} (innings ${requestedInnings}) has already started or finished.`,
    );
  }

  throw new AppError(
    409,
    'INVALID_PREDICTION_TARGET',
    `Only Over ${window.displayOver} (innings ${window.innings}) is currently open for predictions.`,
  );
}
