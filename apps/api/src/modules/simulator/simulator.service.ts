import type { Logger } from 'pino';
import type { Pool, PoolClient } from 'pg';
import { AppError } from '../../utils/errors.js';
import { registerCommentaryJobInTx } from '../commentary/commentary.repository.js';
import {
  findInningsStartSeqInTx,
  registerInningsSummaryJobInTx,
} from '../innings-summary/innings-summary.repository.js';
import {
  buildWicketPushPayload,
  enqueueWicketPushJobsInTx,
} from '../push/index.js';
import { TEAMS } from '../cricket/teams.js';
import {
  applyDelivery,
  createInitialMatchState,
  createNextCycleState,
  createSeededRng,
  DEMO_MATCH_CONFIG,
  generateDeliveryOutcome,
  generateSimulatedTracking,
  getPlayer,
  restoreRng,
  type MatchState,
} from '../cricket/index.js';
import {
  settlePredictionsInTransaction,
  type PredictionSettlementNotification,
} from '../predictions/predictions.settlement.js';
import {
  mapBallRowToPublicBall,
  parsePgBigIntToSafeNumber,
  parseUnsigned32BitRngState,
  unwrapAndValidateSnapshot,
  wrapSnapshot,
} from './simulator.mapper.js';
import {
  abortCycle,
  allocateMatchSeq,
  checkMatchExists,
  completeCycle,
  countMatchBalls,
  createActiveCycle,
  findMaxCycleNumber,
  findRuntimeState,
  getLatestSeqForMatch,
  insertBallRow,
  lockMatch,
  upsertRuntimeState,
} from './simulator.repository.js';
import {
  NewerSnapshotVersionError,
  SnapshotValidationError,
  type AdvanceMatchOptions,
  type AdvanceMatchResult,
  type CommittedDeliveryEvent,
  type DeliveryListener,
  type SnapshotRecoveryPolicy,
} from './simulator.types.js';

export interface SimulatorServiceDeps {
  readonly pool: Pool;
  readonly logger: Logger;
  readonly defaultSeed: number;
  readonly intervalMs: number;
  readonly recoveryPolicy: SnapshotRecoveryPolicy;
  readonly commentaryEnabled?: boolean;
  readonly pushNotificationsEnabled?: boolean;
}

export interface SimulatorService {
  advanceMatch: (matchId: string, options: AdvanceMatchOptions) => Promise<AdvanceMatchResult>;
  onDeliveryCommitted: (listener: DeliveryListener) => () => void;
  getLatestSeq: (matchId: string) => Promise<number | null>;
}

const SLOW_SAVE_MS = 500;

export function createSimulatorService(deps: SimulatorServiceDeps): SimulatorService {
  const listeners = new Set<DeliveryListener>();

  function onDeliveryCommitted(listener: DeliveryListener): () => void {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  }

  async function notifyListeners(event: CommittedDeliveryEvent): Promise<void> {
    for (const listener of listeners) {
      try {
        await listener(event);
      } catch (error) {
        deps.logger.error(
          { err: error, matchId: event.matchId, seq: event.ball.seq },
          'Post-commit delivery listener failed',
        );
      }
    }
  }

  async function initializeNewMatch(
    client: PoolClient,
    matchId: string,
    cycleNumber: number,
  ): Promise<{
    cycleId: string;
    cycleNumber: number;
    state: MatchState;
    rngState: number;
    consecutiveIllegal: number;
  }> {
    const cycle = await createActiveCycle(client, matchId, cycleNumber);
    const state = createInitialMatchState(
      { ...DEMO_MATCH_CONFIG, matchId },
      cycle.cycle_number,
    );
    const rng = createSeededRng((deps.defaultSeed + cycle.cycle_number - 1) >>> 0);
    return {
      cycleId: cycle.id,
      cycleNumber: cycle.cycle_number,
      state,
      rngState: rng.getState(),
      consecutiveIllegal: 0,
    };
  }

  async function advanceMatch(
    matchId: string,
    options: AdvanceMatchOptions,
  ): Promise<AdvanceMatchResult> {
    const intervalMs = options.intervalMs ?? deps.intervalMs;
    // Time each stage so a rare slow save can be traced to the step that caused it.
    const startedAt = performance.now();
    let markedAt = startedAt;
    const stepMs: Record<string, number> = {};
    const markStep = (step: string): void => {
      const now = performance.now();
      stepMs[step] = Math.round(now - markedAt);
      markedAt = now;
    };
    const client = await deps.pool.connect();
    markStep('connect');

    let committedEvent: CommittedDeliveryEvent | null = null;
    let abortedCycleNumber: number | null = null;
    let recoveryLog: {
      oldCycleId: string;
      newCycleId: string;
      reason: string;
      newSeq: number;
    } | null = null;

    try {
      await client.query('BEGIN');

      const lockedMatch = await lockMatch(client, matchId, options.mode === 'scheduled');
      if (!lockedMatch) {
        const exists = await checkMatchExists(client, matchId);
        await client.query('ROLLBACK');
        if (!exists) {
          throw new AppError(404, 'MATCH_NOT_FOUND', `Match "${matchId}" was not found.`);
        }
        return { status: 'locked' };
      }
      markStep('lockMatch');

      const runtime = await findRuntimeState(client, matchId);
      if (options.mode === 'scheduled' && runtime && !runtime.is_due) {
        await client.query('ROLLBACK');
        return {
          status: 'not_due',
          nextDeliveryInMs: runtime.next_delivery_in_ms,
        };
      }

      let cycleId: string;
      let cycleNumber: number;
      let state: MatchState;
      let rngState: number;
      let consecutiveIllegal: number;

      if (!runtime) {
        // Fail closed if historical deliveries exist without a runtime snapshot so
        // we never silently overwrite an existing running match.
        const existingBallCount = await countMatchBalls(client, matchId);
        if (existingBallCount > 0) {
          throw new SnapshotValidationError(
            `Match "${matchId}" has ${existingBallCount} historical deliveries but no runtime state.`,
          );
        }

        const maxCycle = await findMaxCycleNumber(client, matchId);
        const init = await initializeNewMatch(client, matchId, maxCycle + 1);
        cycleId = init.cycleId;
        cycleNumber = init.cycleNumber;
        state = init.state;
        rngState = init.rngState;
        consecutiveIllegal = init.consecutiveIllegal;

        deps.logger.info(
          { matchId, cycleNumber, cycleId },
          'Match initialized for simulation',
        );
      } else {
        try {
          const validatedState = unwrapAndValidateSnapshot(runtime.state_json, matchId);
          const validatedRngState = parseUnsigned32BitRngState(runtime.rng_state);

          cycleId = runtime.cycle_id;
          cycleNumber = runtime.cycle_number;
          state = validatedState;
          rngState = validatedRngState;
          consecutiveIllegal = runtime.consecutive_illegal_deliveries;
        } catch (error) {
          // Newer snapshot version from a newer replica must never be aborted.
          if (error instanceof NewerSnapshotVersionError) {
            deps.logger.warn(
              { matchId, cycleId: runtime.cycle_id, foundVersion: error.foundVersion },
              'Encountered newer snapshot schema version; leaving intact',
            );
            throw error;
          }

          if (error instanceof SnapshotValidationError) {
            if (deps.recoveryPolicy === 'fail') {
              deps.logger.error(
                { matchId, cycleId: runtime.cycle_id, reason: error.message },
                'Invalid stored runtime state; failing closed',
              );
              throw error;
            }

            // abort_and_restart policy: abort affected active cycle under the
            // match lock, preserve historical balls and last_seq, and start fresh cycle.
            const oldCycleId = runtime.cycle_id;
            abortedCycleNumber = runtime.cycle_number;
            await abortCycle(client, oldCycleId);
            const maxCycle = await findMaxCycleNumber(client, matchId);
            const restarted = await initializeNewMatch(client, matchId, maxCycle + 1);

            cycleId = restarted.cycleId;
            cycleNumber = restarted.cycleNumber;
            state = restarted.state;
            rngState = restarted.rngState;
            consecutiveIllegal = restarted.consecutiveIllegal;
            recoveryLog = {
              oldCycleId,
              newCycleId: cycleId,
              reason: error.message,
              newSeq: 0,
            };
          } else {
            throw error;
          }
        }

        // If the previous delivery completed the match, start the next cycle now.
        if (state.status === 'completed') {
          const nextState = createNextCycleState(state, { ...DEMO_MATCH_CONFIG, matchId });
          const nextCycle = await createActiveCycle(client, matchId, nextState.cycleNumber);
          cycleId = nextCycle.id;
          cycleNumber = nextCycle.cycle_number;
          state = nextState;
          consecutiveIllegal = 0;

          deps.logger.info(
            { matchId, cycleNumber, cycleId },
            'Match cycle started',
          );
        }
      }

      // Generate one delivery and its simulated tracking using the persisted RNG.
      const rng = restoreRng(rngState);
      const outcome = generateDeliveryOutcome(state, rng, undefined, {
        consecutiveIllegalDeliveries: consecutiveIllegal,
      });
      const bowler = getPlayer(state.currentInningsState.currentBowlerId);
      const tracking = generateSimulatedTracking(outcome, bowler.bowlingStyle, rng);
      const result = applyDelivery(state, outcome, tracking, {
        ...DEMO_MATCH_CONFIG,
        matchId,
      });

      // Persist RNG state ONLY after all random operations for this ball complete.
      const nextRngState = rng.getState();
      const nextConsecutiveIllegal = result.delivery.isLegal
        ? 0
        : result.inningsCompleted
          ? 0
          : consecutiveIllegal + 1;

      markStep('prepare');

      // Always keep the demo match 'live' once simulation starts, even across cycles.
      const rawSeq = await allocateMatchSeq(client, matchId, 'live');
      const seq = parsePgBigIntToSafeNumber(rawSeq, 'matches.last_seq');

      const ballRow = await insertBallRow(client, {
        matchId,
        cycleId,
        cycleNumber,
        seq: rawSeq,
        delivery: result.delivery,
      });
      markStep('insertBall');

      if (result.matchCompleted && result.state.result) {
        await completeCycle(client, cycleId, {
          result: result.state.result,
          innings: result.state.completedInnings,
        });
      }

      const predictionUpdate: PredictionSettlementNotification | null =
        await settlePredictionsInTransaction(client, {
          matchId,
          cycleNumber,
          seq,
          deliveryInnings: result.delivery.innings,
          deliveryOver: result.delivery.over,
          overStarted: state.currentInningsState.currentOverDeliveries.length === 0,
          events: result.events,
          abortedCycleNumber,
        });
      markStep('predictions');

      await upsertRuntimeState(client, {
        matchId,
        cycleId,
        snapshot: wrapSnapshot(result.state),
        rngState: nextRngState,
        consecutiveIllegalDeliveries: nextConsecutiveIllegal,
        intervalMs,
        txStartedAt: lockedMatch.tx_started_at,
      });
      markStep('saveState');

      if (deps.commentaryEnabled) {
        await registerCommentaryJobInTx(client, {
          ballId: ballRow.id,
          matchId,
          cycleId,
          cycleNumber,
          ballSeq: seq,
        });
      }

      if (deps.pushNotificationsEnabled && result.delivery.isWicket) {
        const wicketPayload = buildWicketPushPayload({
          matchId,
          cycleNumber,
          seq,
          battingTeam: TEAMS[state.currentInningsState.battingTeamId].name,
          batterName: getPlayer(result.delivery.batterId).name,
          bowlerName: bowler.name,
          wicketType: result.delivery.wicketType,
          overLabel: result.delivery.label,
          runs: result.delivery.scoreAfter.runs,
          wickets: result.delivery.scoreAfter.wickets,
        });
        await enqueueWicketPushJobsInTx(client, {
          matchId,
          cycleNumber,
          seq,
          payload: wicketPayload,
        });
      }

      if (result.inningsCompleted) {
        const startSeq =
          (await findInningsStartSeqInTx(client, {
            matchId,
            cycleId,
            innings: result.inningsCompleted.inningsNumber,
          })) ?? seq;
        await registerInningsSummaryJobInTx(client, {
          matchId,
          cycleNumber,
          innings: result.inningsCompleted.inningsNumber,
          battingTeam: TEAMS[result.inningsCompleted.battingTeamId].name,
          bowlingTeam: TEAMS[result.inningsCompleted.bowlingTeamId].name,
          startSeq,
          endSeq: seq,
        });
      }

      if (options.beforeCommitHook) {
        await options.beforeCommitHook();
      }

      markStep('jobs');

      await client.query('COMMIT');
      markStep('commit');

      const totalMs = Math.round(performance.now() - startedAt);
      if (totalMs > SLOW_SAVE_MS) {
        deps.logger.warn({ matchId, seq, totalMs, stepMs }, 'Slow delivery save');
      }

      const publicBall = mapBallRowToPublicBall(ballRow);
      committedEvent = {
        matchId,
        cycleId,
        cycleNumber,
        ball: publicBall,
        events: result.events,
        predictionUpdate,
      };

      if (recoveryLog) {
        recoveryLog.newSeq = seq;
        deps.logger.warn(recoveryLog, 'Recovered invalid runtime snapshot by starting new cycle');
      }

      for (const domainEvent of result.events) {
        if (domainEvent.type === 'innings_completed') {
          deps.logger.info(
            {
              matchId,
              cycleNumber,
              innings: domainEvent.innings,
              runs: domainEvent.runs,
              wickets: domainEvent.wickets,
              endReason: domainEvent.endReason,
            },
            'Innings completed',
          );
        } else if (domainEvent.type === 'match_completed') {
          deps.logger.info(
            {
              matchId,
              cycleNumber,
              seq,
              result: domainEvent.result.description,
            },
            'Match completed',
          );
        }
      }

      deps.logger.debug(
        {
          matchId,
          cycleNumber,
          seq,
          innings: publicBall.innings,
          over: publicBall.over,
          ball: publicBall.ball,
        },
        'Delivery committed',
      );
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

    // Notify listeners strictly AFTER COMMIT so failures never undo committed data.
    await notifyListeners(committedEvent);

    return {
      status: 'committed',
      ball: committedEvent.ball,
      latestSeq: committedEvent.ball.seq,
      cycleId: committedEvent.cycleId,
      cycleNumber: committedEvent.cycleNumber,
      events: committedEvent.events,
    };
  }

  async function getLatestSeq(matchId: string): Promise<number | null> {
    const raw = await getLatestSeqForMatch(deps.pool, matchId);
    if (raw === null) return null;
    return parsePgBigIntToSafeNumber(raw, 'matches.last_seq');
  }

  return {
    advanceMatch,
    onDeliveryCommitted,
    getLatestSeq,
  };
}
