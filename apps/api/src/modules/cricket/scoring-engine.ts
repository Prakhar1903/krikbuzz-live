import { creditWinningRuns } from './chase.js';
import type { ExtrasType } from '@krikbuzz/shared';
import { DEMO_MATCH_CONFIG, LEGAL_BALLS_PER_OVER, MAX_WICKETS } from './constants.js';
import {
  buildCompletedInningsSummary,
  computeMatchResult,
  createInningsState,
  resolveInningsEndReason,
} from './match-lifecycle.js';
import { formatOvers, getDeliveryLabel } from './statistics.js';
import { getTeam } from './teams.js';
import type {
  BatterStats,
  BowlerStats,
  CompletedInningsSummary,
  DeliveryOutcome,
  DeliveryResult,
  DomainEvent,
  ExtrasBreakdown,
  FinalizedDelivery,
  InningsState,
  MatchConfig,
  MatchState,
  SimulatedTracking,
} from './types.js';

function assertValidOutcome(outcome: DeliveryOutcome, innings: InningsState): void {
  if (outcome.kind === 'legal_runs') {
    if (outcome.boundary === 4 && outcome.runsOffBat !== 4) {
      throw new Error('Boundary 4 must have runsOffBat = 4.');
    }
    if (outcome.boundary === 6 && outcome.runsOffBat !== 6) {
      throw new Error('Boundary 6 must have runsOffBat = 6.');
    }
    if (outcome.boundary !== null && outcome.runsRun !== 0) {
      throw new Error('Boundary delivery cannot also include physically completed runsRun.');
    }
    if (outcome.boundary === null && outcome.runsRun !== outcome.runsOffBat) {
      throw new Error('Non-boundary legal_runs must match runsRun and runsOffBat.');
    }
    return;
  }

  if (outcome.kind === 'wicket') {
    if (innings.freeHitPending) {
      throw new Error('Ordinary wicket dismissals are not allowed on a free hit.');
    }
    if (innings.wickets >= MAX_WICKETS) {
      throw new Error('Cannot record a wicket when the innings is already all out.');
    }
    return;
  }

  if (outcome.kind === 'wide') {
    if (outcome.runsOffBat !== 0 || outcome.penaltyRuns !== 1) {
      throw new Error('Invalid wide delivery: requires runsOffBat=0 and penaltyRuns=1.');
    }
    return;
  }

  if (outcome.kind === 'no_ball') {
    if (outcome.penaltyRuns !== 1) {
      throw new Error('Invalid no-ball delivery: requires penaltyRuns=1.');
    }
    if (outcome.boundary === 4 && (outcome.runsOffBat !== 4 || outcome.runsRun !== 0)) {
      throw new Error('No-ball boundary 4 must have runsOffBat=4 and runsRun=0.');
    }
    if (outcome.boundary === 6 && (outcome.runsOffBat !== 6 || outcome.runsRun !== 0)) {
      throw new Error('No-ball boundary 6 must have runsOffBat=6 and runsRun=0.');
    }
    if (outcome.boundary === null && outcome.runsRun !== outcome.runsOffBat) {
      throw new Error(
        'Unsupported combined no-ball extras: non-boundary no-ball must match runsOffBat and runsRun.',
      );
    }
    return;
  }

  if (outcome.kind === 'bye' || outcome.kind === 'leg_bye') {
    const kind = outcome.kind;
    if (outcome.boundary === null && outcome.runsRun === 0) {
      throw new Error(`Non-boundary ${kind} requires completed runs.`);
    }
    if (outcome.runsOffBat !== 0 || outcome.penaltyRuns !== 0) {
      throw new Error(`Invalid ${kind}: requires runsOffBat=0 and penaltyRuns=0.`);
    }
    if (outcome.boundary === 4 && outcome.runsRun !== 0) {
      throw new Error(`Boundary ${kind} must have runsRun=0.`);
    }
    return;
  }

  const exhaustiveCheck: never = outcome;
  throw new Error(`Unsupported delivery outcome: ${String(exhaustiveCheck)}`);
}

function getExtrasMeta(outcome: DeliveryOutcome): {
  extras: number;
  extrasType: ExtrasType | null;
  totalRuns: number;
  isLegal: boolean;
  countsBallFaced: boolean;
  bowlerRunsConceded: number;
} {
  switch (outcome.kind) {
    case 'legal_runs':
      return {
        extras: 0,
        extrasType: null,
        totalRuns: outcome.runsOffBat,
        isLegal: true,
        countsBallFaced: true,
        bowlerRunsConceded: outcome.runsOffBat,
      };
    case 'wicket':
      return {
        extras: 0,
        extrasType: null,
        totalRuns: 0,
        isLegal: true,
        countsBallFaced: true,
        bowlerRunsConceded: 0,
      };
    case 'wide': {
      const extras = outcome.penaltyRuns + outcome.runsRun;
      return {
        extras,
        extrasType: 'wide',
        totalRuns: extras,
        isLegal: false,
        countsBallFaced: false,
        bowlerRunsConceded: extras,
      };
    }
    case 'no_ball':
      return {
        extras: outcome.penaltyRuns,
        extrasType: 'no_ball',
        totalRuns: outcome.penaltyRuns + outcome.runsOffBat,
        isLegal: false,
        // Simulation convention: no-balls count as a ball faced by the batter.
        countsBallFaced: true,
        bowlerRunsConceded: outcome.penaltyRuns + outcome.runsOffBat,
      };
    case 'bye':
    case 'leg_bye':
      return {
        extras: outcome.boundary ?? outcome.runsRun,
        extrasType: outcome.kind,
        totalRuns: outcome.boundary ?? outcome.runsRun,
        isLegal: true,
        countsBallFaced: true,
        bowlerRunsConceded: 0,
      };
  }
}

function updateExtras(prev: ExtrasBreakdown, outcome: DeliveryOutcome, extras: number): ExtrasBreakdown {
  if (extras === 0) return prev;
  return {
    wides: prev.wides + (outcome.kind === 'wide' ? extras : 0),
    noBalls: prev.noBalls + (outcome.kind === 'no_ball' ? extras : 0),
    byes: prev.byes + (outcome.kind === 'bye' ? extras : 0),
    legByes: prev.legByes + (outcome.kind === 'leg_bye' ? extras : 0),
    penalties: prev.penalties,
    total: prev.total + extras,
  };
}

/**
 * Pure cricket scoring engine. Never mutates `previousState`, never reads random
 * values or the clock, and never performs I/O. Identical inputs yield identical outputs.
 */
export function applyDelivery(
  previousState: MatchState,
  proposed: DeliveryOutcome,
  tracking: SimulatedTracking | null = null,
  config: MatchConfig = DEMO_MATCH_CONFIG,
): DeliveryResult {
  if (previousState.status !== 'in_progress') {
    throw new Error('Cannot apply a delivery to a completed match.');
  }

  const innings = previousState.currentInningsState;
  const maxLegalBalls = config.oversPerInnings * config.legalBallsPerOver;

  if (innings.legalBalls >= maxLegalBalls || innings.wickets >= config.maxWickets) {
    throw new Error('Cannot apply a delivery to an already completed innings.');
  }

  assertValidOutcome(proposed, innings);
  const outcome = creditWinningRuns(innings, proposed);

  const meta = getExtrasMeta(outcome);
  const { over, ball, label } = getDeliveryLabel(innings.legalBalls);
  const isFreeHit = innings.freeHitPending;

  const strikerStats = innings.battingStats[innings.strikerId];
  const bowlerStats = innings.bowlingStats[innings.currentBowlerId];
  if (!strikerStats || !bowlerStats) {
    throw new Error('Active striker or bowler missing from innings statistics.');
  }
  if (strikerStats.isOut) {
    throw new Error(`Dismissed batter ${innings.strikerId} cannot face a delivery.`);
  }
  if (innings.strikerId === innings.nonStrikerId) {
    throw new Error('Striker and non-striker cannot be the same player.');
  }

  const nextRuns = innings.runs + meta.totalRuns;
  const nextWickets = innings.wickets + (outcome.kind === 'wicket' ? 1 : 0);
  const nextLegalBalls = innings.legalBalls + (meta.isLegal ? 1 : 0);
  const nextTotalDeliveries = innings.totalDeliveries + 1;
  const nextExtras = updateExtras(innings.extras, outcome, meta.extras);

  // Free-hit state transition:
  // - No-ball grants or renews a free hit.
  // - Wide does NOT consume a pending free hit.
  // - Any legal delivery consumes a pending free hit.
  const nextFreeHitPending =
    outcome.kind === 'no_ball' ? true : meta.isLegal ? false : innings.freeHitPending;

  // Update striker stats
  const updatedStriker: BatterStats = {
    ...strikerStats,
    runs: strikerStats.runs + outcome.runsOffBat,
    ballsFaced: strikerStats.ballsFaced + (meta.countsBallFaced ? 1 : 0),
    fours: strikerStats.fours + (outcome.runsOffBat === 4 ? 1 : 0),
    sixes: strikerStats.sixes + (outcome.boundary === 6 ? 1 : 0),
    isOut: outcome.kind === 'wicket' ? true : strikerStats.isOut,
    dismissalType: outcome.kind === 'wicket' ? outcome.wicket.type : strikerStats.dismissalType,
    dismissedByBowlerId:
      outcome.kind === 'wicket' ? innings.currentBowlerId : strikerStats.dismissedByBowlerId,
  };

  // Update bowler stats
  const updatedBowler: BowlerStats = {
    ...bowlerStats,
    legalBalls: bowlerStats.legalBalls + (meta.isLegal ? 1 : 0),
    runsConceded: bowlerStats.runsConceded + meta.bowlerRunsConceded,
    wickets: bowlerStats.wickets + (outcome.kind === 'wicket' ? 1 : 0),
    wides: bowlerStats.wides + (outcome.kind === 'wide' ? 1 : 0),
    noBalls: bowlerStats.noBalls + (outcome.kind === 'no_ball' ? 1 : 0),
  };

  const nextBattingStats: Readonly<Record<string, BatterStats>> = {
    ...innings.battingStats,
    [innings.strikerId]: updatedStriker,
  };
  const nextBowlingStats: Readonly<Record<string, BowlerStats>> = {
    ...innings.bowlingStats,
    [innings.currentBowlerId]: updatedBowler,
  };

  // Handle strike rotation from physically completed runs (never from totalRuns parity).
  let nextStrikerId = innings.strikerId;
  let nextNonStrikerId = innings.nonStrikerId;
  let nextBatterIndex = innings.nextBatterIndex;
  let nextPartnership = {
    batterIds: innings.currentPartnership.batterIds,
    runs: innings.currentPartnership.runs + meta.totalRuns,
    balls: innings.currentPartnership.balls + (meta.countsBallFaced ? 1 : 0),
  };
  let nextFallOfWickets = innings.fallOfWickets;

  if (outcome.kind === 'wicket') {
    nextFallOfWickets = [
      ...innings.fallOfWickets,
      {
        wicketNumber: nextWickets,
        runs: nextRuns,
        overs: formatOvers(nextLegalBalls),
        legalBalls: nextLegalBalls,
        dismissedBatterId: innings.strikerId,
        wicketType: outcome.wicket.type,
      },
    ];

    if (nextWickets < config.maxWickets) {
      const battingTeam = getTeam(innings.battingTeamId);
      const incomingBatter = battingTeam.players[nextBatterIndex];
      if (!incomingBatter) {
        throw new Error('Cannot introduce a twelfth batter.');
      }
      if (incomingBatter.id === nextNonStrikerId || nextBattingStats[incomingBatter.id]?.isOut) {
        throw new Error(`Invalid replacement batter: ${incomingBatter.id}`);
      }
      nextStrikerId = incomingBatter.id;
      nextBatterIndex += 1;
      nextPartnership = {
        batterIds: [nextStrikerId, nextNonStrikerId],
        runs: 0,
        balls: 0,
      };
    }
  } else if (outcome.runsRun % 2 === 1) {
    [nextStrikerId, nextNonStrikerId] = [nextNonStrikerId, nextStrikerId];
  }

  const nextOverRuns = innings.currentOverRuns + meta.totalRuns;
  const nextOverDeliveries = [
    ...innings.currentOverDeliveries,
    {
      label,
      isLegal: meta.isLegal,
      totalRuns: meta.totalRuns,
      extrasType: meta.extrasType,
      isWicket: outcome.kind === 'wicket',
    },
  ];

  // Build provisional post-delivery innings state before over/innings transitions
  // so lifecycle completion checks see the exact post-ball score.
  let updatedInnings: InningsState = {
    ...innings,
    runs: nextRuns,
    wickets: nextWickets,
    legalBalls: nextLegalBalls,
    totalDeliveries: nextTotalDeliveries,
    extras: nextExtras,
    strikerId: nextStrikerId,
    nonStrikerId: nextNonStrikerId,
    nextBatterIndex,
    freeHitPending: nextFreeHitPending,
    currentOverRuns: nextOverRuns,
    currentOverDeliveries: nextOverDeliveries,
    battingStats: nextBattingStats,
    bowlingStats: nextBowlingStats,
    currentPartnership: nextPartnership,
    fallOfWickets: nextFallOfWickets,
  };

  // Capture finalized delivery score BEFORE any innings transition resets the scoreboard.
  const delivery: FinalizedDelivery = {
    innings: innings.inningsNumber,
    over,
    ball,
    label,
    batterId: innings.strikerId,
    nonStrikerId: innings.nonStrikerId,
    bowlerId: innings.currentBowlerId,
    runsOffBat: outcome.runsOffBat,
    extras: meta.extras,
    extrasType: meta.extrasType,
    penaltyRuns: outcome.penaltyRuns,
    boundary: outcome.boundary,
    runsRun: outcome.runsRun,
    totalRuns: meta.totalRuns,
    isLegal: meta.isLegal,
    isWicket: outcome.kind === 'wicket',
    wicketType: outcome.kind === 'wicket' ? outcome.wicket.type : null,
    isFreeHit,
    scoreAfter: {
      runs: nextRuns,
      wickets: nextWickets,
      legalBalls: nextLegalBalls,
      overs: formatOvers(nextLegalBalls),
    },
    tracking,
  };

  const events: DomainEvent[] = [];
  const overCompleted = meta.isLegal && nextLegalBalls % LEGAL_BALLS_PER_OVER === 0;
  const endReason = resolveInningsEndReason(updatedInnings, maxLegalBalls, config.maxWickets);

  if (overCompleted) {
    const nextOverIndex = Math.floor(nextLegalBalls / LEGAL_BALLS_PER_OVER);
    const nextBowlerId =
      endReason === null ? (innings.bowlingSchedule[nextOverIndex] ?? null) : null;

    events.push({
      type: 'over_completed',
      innings: innings.inningsNumber,
      overNumber: over,
      runsInOver: nextOverRuns,
      nextBowlerId,
    });

    if (endReason === null) {
      if (!nextBowlerId) {
        throw new Error(`Missing bowler for over ${nextOverIndex + 1}.`);
      }
      // End-of-over swap: odd run on the 6th ball swaps twice, leaving the same batter on strike.
      [nextStrikerId, nextNonStrikerId] = [nextNonStrikerId, nextStrikerId];
      updatedInnings = {
        ...updatedInnings,
        strikerId: nextStrikerId,
        nonStrikerId: nextNonStrikerId,
        currentBowlerId: nextBowlerId,
        currentOverRuns: 0,
        currentOverDeliveries: [],
      };
    }
  }

  if (endReason === null) {
    return {
      state: {
        ...previousState,
        currentInningsState: updatedInnings,
      },
      delivery,
      events,
      inningsCompleted: null,
      matchCompleted: null,
    };
  }

  const inningsSummary: CompletedInningsSummary = buildCompletedInningsSummary(
    updatedInnings,
    endReason,
  );
  events.push({
    type: 'innings_completed',
    innings: innings.inningsNumber,
    battingTeamId: innings.battingTeamId,
    runs: updatedInnings.runs,
    wickets: updatedInnings.wickets,
    legalBalls: updatedInnings.legalBalls,
    endReason,
  });

  if (innings.inningsNumber === 1) {
    const target = updatedInnings.runs + 1;
    const secondInnings = createInningsState({
      inningsNumber: 2,
      battingTeamId: innings.bowlingTeamId,
      bowlingTeamId: innings.battingTeamId,
      cycleNumber: previousState.cycleNumber,
      target,
    });

    events.push({
      type: 'innings_started',
      innings: 2,
      battingTeamId: secondInnings.battingTeamId,
      bowlingTeamId: secondInnings.bowlingTeamId,
      target,
    });

    return {
      state: {
        ...previousState,
        currentInnings: 2,
        battingTeamId: secondInnings.battingTeamId,
        bowlingTeamId: secondInnings.bowlingTeamId,
        currentInningsState: secondInnings,
        completedInnings: [inningsSummary],
      },
      delivery,
      events,
      inningsCompleted: inningsSummary,
      matchCompleted: null,
    };
  }

  const firstInnings = previousState.completedInnings[0];
  if (!firstInnings) {
    throw new Error('Missing first-innings summary when completing second innings.');
  }

  const result = computeMatchResult(firstInnings, inningsSummary, config.maxWickets);
  events.push({
    type: 'match_completed',
    result,
  });

  return {
    state: {
      ...previousState,
      status: 'completed',
      currentInningsState: updatedInnings,
      completedInnings: [firstInnings, inningsSummary],
      result,
    },
    delivery,
    events,
    inningsCompleted: inningsSummary,
    matchCompleted: result,
  };
}
