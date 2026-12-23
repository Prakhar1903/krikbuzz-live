import type { PoolClient } from 'pg';
import type { DomainEvent } from '../cricket/types.js';
import { calculatePredictionPoints, classifyRunsBucket } from './predictions.rules.js';

export type PredictionUpdateReason =
  | 'over_started'
  | 'over_completed'
  | 'innings_completed'
  | 'match_completed'
  | 'cycle_aborted';

export interface PredictionSettlementNotification {
  readonly matchId: string;
  readonly asOfSeq: number;
  readonly cycleNumber: number;
  readonly innings: 1 | 2;
  readonly over: number;
  readonly reason: PredictionUpdateReason;
  readonly leaderboardChanged: boolean;
  readonly settledCount: number;
  readonly voidCount: number;
}

export interface SettleDeliveryPredictionsParams {
  readonly matchId: string;
  readonly cycleNumber: number;
  readonly seq: number;
  readonly deliveryInnings: 1 | 2;
  readonly deliveryOver: number;
  readonly overStarted?: boolean;
  readonly events: readonly DomainEvent[];
  readonly abortedCycleNumber?: number | null;
}

async function settleCompletedOver(
  client: PoolClient,
  params: {
    readonly matchId: string;
    readonly cycleNumber: number;
    readonly innings: 1 | 2;
    readonly overNumber: number;
    readonly runsInOver: number;
    readonly seq: number;
  },
): Promise<number> {
  const actualBucket = classifyRunsBucket(params.runsInOver);
  const pts0To5 = calculatePredictionPoints('0-5', actualBucket);
  const pts6To10 = calculatePredictionPoints('6-10', actualBucket);
  const pts11Plus = calculatePredictionPoints('11+', actualBucket);

  // Set-based UPDATE scoped strictly to status = 'pending' guarantees idempotency
  // and prevents double-scoring on retries or duplicate events.
  const res = await client.query(
    `UPDATE predictions
     SET status = 'settled',
         points_awarded = CASE bucket
           WHEN '0-5' THEN $5::smallint
           WHEN '6-10' THEN $6::smallint
           ELSE $7::smallint
         END,
         actual_runs = $8::integer,
         actual_bucket = $9::text,
         settled_at = clock_timestamp(),
         settled_seq = $10::bigint
     WHERE match_id = $1
       AND cycle_number = $2
       AND innings = $3
       AND over_number = $4
       AND status = 'pending'`,
    [
      params.matchId,
      params.cycleNumber,
      params.innings,
      params.overNumber,
      pts0To5,
      pts6To10,
      pts11Plus,
      params.runsInOver,
      actualBucket,
      params.seq,
    ],
  );

  return res.rowCount ?? 0;
}

async function voidPendingForInnings(
  client: PoolClient,
  params: {
    readonly matchId: string;
    readonly cycleNumber: number;
    readonly innings: 1 | 2;
    readonly seq: number;
  },
): Promise<number> {
  const res = await client.query(
    `UPDATE predictions
     SET status = 'void',
         points_awarded = NULL,
         actual_runs = NULL,
         actual_bucket = NULL,
         settled_at = clock_timestamp(),
         settled_seq = $4::bigint
     WHERE match_id = $1
       AND cycle_number = $2
       AND innings = $3
       AND status = 'pending'`,
    [params.matchId, params.cycleNumber, params.innings, params.seq],
  );
  return res.rowCount ?? 0;
}

async function voidPendingForCycle(
  client: PoolClient,
  params: {
    readonly matchId: string;
    readonly cycleNumber: number;
    readonly seq: number;
  },
): Promise<number> {
  const res = await client.query(
    `UPDATE predictions
     SET status = 'void',
         points_awarded = NULL,
         actual_runs = NULL,
         actual_bucket = NULL,
         settled_at = clock_timestamp(),
         settled_seq = $3::bigint
     WHERE match_id = $1
       AND cycle_number = $2
       AND status = 'pending'`,
    [params.matchId, params.cycleNumber, params.seq],
  );
  return res.rowCount ?? 0;
}

/**
 * Processes prediction settlement and voiding inside the active simulator DB transaction.
 * Order:
 *   1. Aborted cycle voiding (when recovery aborts a corrupted prior cycle).
 *   2. Completed overs settle first (so a 6th-ball innings end still awards points).
 *   3. Remaining pending predictions for ended innings are voided.
 *   4. Remaining pending predictions for completed cycles are voided.
 */
export async function settlePredictionsInTransaction(
  client: PoolClient,
  params: SettleDeliveryPredictionsParams,
): Promise<PredictionSettlementNotification | null> {
  let settledCount = 0;
  let voidCount = 0;

  if (
    params.abortedCycleNumber !== undefined &&
    params.abortedCycleNumber !== null &&
    params.abortedCycleNumber > 0
  ) {
    voidCount += await voidPendingForCycle(client, {
      matchId: params.matchId,
      cycleNumber: params.abortedCycleNumber,
      seq: params.seq,
    });
  }

  let hasOverCompleted = false;
  let hasInningsCompleted = false;
  let hasMatchCompleted = false;
  let settledInnings: 1 | 2 = params.deliveryInnings;
  let settledOver: number = params.deliveryOver;

  // 1. Always settle completed overs BEFORE voiding innings/cycles.
  for (const event of params.events) {
    if (event.type === 'over_completed') {
      hasOverCompleted = true;
      settledInnings = event.innings;
      settledOver = event.overNumber;
      settledCount += await settleCompletedOver(client, {
        matchId: params.matchId,
        cycleNumber: params.cycleNumber,
        innings: event.innings,
        overNumber: event.overNumber,
        runsInOver: event.runsInOver,
        seq: params.seq,
      });
    }
  }

  // 2. Void remaining pending predictions for ended innings.
  for (const event of params.events) {
    if (event.type === 'innings_completed') {
      hasInningsCompleted = true;
      voidCount += await voidPendingForInnings(client, {
        matchId: params.matchId,
        cycleNumber: params.cycleNumber,
        innings: event.innings,
        seq: params.seq,
      });
    }
  }

  // 3. Void remaining pending predictions for completed cycles.
  for (const event of params.events) {
    if (event.type === 'match_completed') {
      hasMatchCompleted = true;
      voidCount += await voidPendingForCycle(client, {
        matchId: params.matchId,
        cycleNumber: params.cycleNumber,
        seq: params.seq,
      });
    }
  }

  let reason: PredictionUpdateReason | null = null;
  if (hasMatchCompleted) {
    reason = 'match_completed';
  } else if (hasInningsCompleted) {
    reason = 'innings_completed';
  } else if (hasOverCompleted) {
    reason = 'over_completed';
  } else if (params.abortedCycleNumber !== undefined && params.abortedCycleNumber !== null) {
    reason = 'cycle_aborted';
  } else if (params.overStarted) {
    reason = 'over_started';
  }

  if (!reason) {
    return null;
  }

  return {
    matchId: params.matchId,
    asOfSeq: params.seq,
    cycleNumber: params.cycleNumber,
    innings: settledInnings,
    over: settledOver,
    reason,
    leaderboardChanged: settledCount > 0,
    settledCount,
    voidCount,
  };
}
