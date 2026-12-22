import {
  applyDelivery,
  createInitialMatchState,
  createSeededRng,
  DEMO_MATCH_CONFIG,
  generateDeliveryOutcome,
  generateSimulatedTracking,
  getInningsReconciliationErrors,
  getPlayer,
  MAX_BALL_SIMULATION_DELIVERIES,
  MAX_LEGAL_BALLS,
  MAX_WICKETS,
  validateBowlingSchedule,
  type CompletedInningsSummary,
  type MatchResult,
} from '../../src/modules/cricket/index.js';

export interface SimulationSummary {
  matchesSimulated: number;
  totalInnings: number;
  totalDeliveries: number;
  totalLegalDeliveries: number;
  totalWides: number;
  totalNoBalls: number;
  totalWickets: number;
  totalBoundaries: number;
  firstInningsAvg: number;
  firstInningsMedian: number;
  firstInningsMin: number;
  firstInningsMax: number;
  firstInningsP10: number;
  firstInningsP90: number;
  avgWicketsPerInnings: number;
  avgStrikeRate: number;
  boundaryFrequencyPct: number;
  wideFrequencyPct: number;
  noBallFrequencyPct: number;
  winsBattingFirst: number;
  winsChasing: number;
  ties: number;
  invalidStates: number;
  failedInvariants: string[];
  durationMs: number;
}

function percentile(sorted: readonly number[], p: number): number {
  if (sorted.length === 0) return 0;
  const idx = (sorted.length - 1) * p;
  const low = Math.floor(idx);
  const high = Math.ceil(idx);
  const weight = idx - low;
  return sorted[low]! * (1 - weight) + sorted[high]! * weight;
}

function checkFiniteNumbers(obj: unknown, path: string, errors: string[]): void {
  if (typeof obj === 'number') {
    if (!Number.isFinite(obj)) errors.push(`Non-finite number at ${path}: ${obj}`);
    return;
  }
  if (Array.isArray(obj)) {
    for (let i = 0; i < obj.length; i += 1) {
      checkFiniteNumbers(obj[i], `${path}[${i}]`, errors);
    }
    return;
  }
  if (obj && typeof obj === 'object') {
    for (const [k, v] of Object.entries(obj)) {
      checkFiniteNumbers(v, `${path}.${k}`, errors);
    }
  }
}

export function runBatchSimulation(matchCount: number = 100, baseSeed: number = 20261221): SimulationSummary {
  const startMs = performance.now();
  const failedInvariants: string[] = [];
  let invalidStates = 0;

  let totalInnings = 0;
  let totalDeliveries = 0;
  let totalLegalDeliveries = 0;
  let totalWides = 0;
  let totalNoBalls = 0;
  let totalWickets = 0;
  let totalBoundaries = 0;
  let totalBatRuns = 0;
  let totalBatBalls = 0;

  let winsBattingFirst = 0;
  let winsChasing = 0;
  let ties = 0;
  const firstInningsScores: number[] = [];

  for (let m = 0; m < matchCount; m += 1) {
    const rng = createSeededRng(baseSeed + m * 7919);
    let state = createInitialMatchState(DEMO_MATCH_CONFIG, m + 1);
    let consecutiveIllegal = 0;
    let attempts = 0;

    while (state.status === 'in_progress') {
      attempts += 1;
      if (attempts > MAX_BALL_SIMULATION_DELIVERIES) {
        failedInvariants.push(`Match ${m + 1} exceeded max delivery bound (${MAX_BALL_SIMULATION_DELIVERIES}).`);
        invalidStates += 1;
        break;
      }

      const prevInn = state.currentInningsState;
      const bowler = getPlayer(prevInn.currentBowlerId);
      const outcome = generateDeliveryOutcome(state, rng, undefined, {
        consecutiveIllegalDeliveries: consecutiveIllegal,
      });
      const tracking = generateSimulatedTracking(outcome, bowler.bowlingStyle, rng);
      const res = applyDelivery(state, outcome, tracking, DEMO_MATCH_CONFIG);

      totalDeliveries += 1;
      if (res.delivery.isLegal) {
        totalLegalDeliveries += 1;
        consecutiveIllegal = 0;
      } else {
        consecutiveIllegal += 1;
      }
      if (res.delivery.extrasType === 'wide') totalWides += 1;
      if (res.delivery.extrasType === 'no_ball') totalNoBalls += 1;
      if (res.delivery.isWicket) totalWickets += 1;
      if (outcome.boundary === 4 || outcome.boundary === 6) totalBoundaries += 1;
      totalBatRuns += res.delivery.runsOffBat;
      if (res.delivery.extrasType !== 'wide') totalBatBalls += 1;

      // Per-delivery invariants
      if (res.delivery.scoreAfter.runs < prevInn.runs) {
        failedInvariants.push(`Match ${m + 1}: runs decreased.`);
      }
      if (res.delivery.scoreAfter.wickets < 0 || res.delivery.scoreAfter.wickets > MAX_WICKETS) {
        failedInvariants.push(`Match ${m + 1}: wickets out of bounds.`);
      }
      if (res.delivery.scoreAfter.legalBalls > MAX_LEGAL_BALLS) {
        failedInvariants.push(`Match ${m + 1}: legalBalls exceeded 120.`);
      }
      if (!res.delivery.isLegal && res.delivery.scoreAfter.legalBalls !== prevInn.legalBalls) {
        failedInvariants.push(`Match ${m + 1}: illegal delivery incremented legalBalls.`);
      }

      const activeInn = res.state.currentInningsState;
      if (activeInn.strikerId === activeInn.nonStrikerId && res.state.status === 'in_progress') {
        failedInvariants.push(`Match ${m + 1}: duplicated striker and non-striker.`);
      }
      if (
        res.state.status === 'in_progress' &&
        (activeInn.battingStats[activeInn.strikerId]?.isOut ||
          activeInn.battingStats[activeInn.nonStrikerId]?.isOut)
      ) {
        failedInvariants.push(`Match ${m + 1}: dismissed batter returned.`);
      }

      validateBowlingSchedule(activeInn.bowlingTeamId, activeInn.bowlingSchedule);
      const reconErrors = getInningsReconciliationErrors(activeInn);
      for (const err of reconErrors) {
        failedInvariants.push(`Match ${m + 1} inn ${activeInn.inningsNumber}: ${err}`);
      }

      checkFiniteNumbers(res.state, `match${m + 1}.state`, failedInvariants);

      // Verify state remains JSON serializable (sampled every 25th delivery + transitions)
      if (attempts % 25 === 0 || res.inningsCompleted || res.matchCompleted) {
        const roundTripped = JSON.parse(JSON.stringify(res.state));
        if (roundTripped.currentInningsState.runs !== res.state.currentInningsState.runs) {
          failedInvariants.push(`Match ${m + 1}: JSON round-trip mismatch.`);
        }
      }

      if (res.inningsCompleted) {
        const summary: CompletedInningsSummary = res.inningsCompleted;
        totalInnings += 1;
        if (summary.inningsNumber === 1) {
          firstInningsScores.push(summary.runs);
        }
        consecutiveIllegal = 0;
      }

      if (res.matchCompleted) {
        const result: MatchResult = res.matchCompleted;
        const inn1 = res.state.completedInnings[0];
        const inn2 = res.state.completedInnings[1];
        if (!inn1 || !inn2) {
          failedInvariants.push(`Match ${m + 1}: missing completed innings summaries.`);
        } else if (result.outcome === 'tie') {
          if (inn1.runs !== inn2.runs) failedInvariants.push(`Match ${m + 1}: invalid tie.`);
          ties += 1;
        } else if (result.winnerTeamId === inn1.battingTeamId) {
          if (result.marginType !== 'runs' || result.margin !== inn1.runs - inn2.runs) {
            failedInvariants.push(`Match ${m + 1}: invalid runs margin.`);
          }
          winsBattingFirst += 1;
        } else {
          if (result.marginType !== 'wickets' || result.margin !== MAX_WICKETS - inn2.wickets) {
            failedInvariants.push(`Match ${m + 1}: invalid wickets margin.`);
          }
          winsChasing += 1;
        }
      }

      state = res.state;
    }

    if (state.status !== 'completed') {
      failedInvariants.push(`Match ${m + 1} did not terminate cleanly.`);
      invalidStates += 1;
    }
  }

  const sortedFirst = [...firstInningsScores].sort((a, b) => a - b);
  const firstAvg =
    sortedFirst.reduce((sum, score) => sum + score, 0) / Math.max(1, sortedFirst.length);

  return {
    matchesSimulated: matchCount,
    totalInnings,
    totalDeliveries,
    totalLegalDeliveries,
    totalWides,
    totalNoBalls,
    totalWickets,
    totalBoundaries,
    firstInningsAvg: Math.round(firstAvg * 10) / 10,
    firstInningsMedian: Math.round(percentile(sortedFirst, 0.5) * 10) / 10,
    firstInningsMin: sortedFirst[0] ?? 0,
    firstInningsMax: sortedFirst[sortedFirst.length - 1] ?? 0,
    firstInningsP10: Math.round(percentile(sortedFirst, 0.1) * 10) / 10,
    firstInningsP90: Math.round(percentile(sortedFirst, 0.9) * 10) / 10,
    avgWicketsPerInnings: Math.round((totalWickets / Math.max(1, totalInnings)) * 100) / 100,
    avgStrikeRate: Math.round(((totalBatRuns * 100) / Math.max(1, totalBatBalls)) * 10) / 10,
    boundaryFrequencyPct: Math.round((totalBoundaries / Math.max(1, totalDeliveries)) * 1000) / 10,
    wideFrequencyPct: Math.round((totalWides / Math.max(1, totalDeliveries)) * 1000) / 10,
    noBallFrequencyPct: Math.round((totalNoBalls / Math.max(1, totalDeliveries)) * 1000) / 10,
    winsBattingFirst,
    winsChasing,
    ties,
    invalidStates,
    failedInvariants,
    durationMs: Math.round(performance.now() - startMs),
  };
}
