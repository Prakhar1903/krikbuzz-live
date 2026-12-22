import { DEMO_MATCH_CONFIG, MAX_LEGAL_BALLS, MAX_WICKETS } from './constants.js';
import { formatOvers } from './statistics.js';
import { createBowlingSchedule, getTeam } from './teams.js';
import type {
  BatterStats,
  BowlerStats,
  CompletedInningsSummary,
  ExtrasBreakdown,
  InningsEndReason,
  InningsState,
  MatchConfig,
  MatchResult,
  MatchState,
  TeamId,
} from './types.js';

export function createEmptyExtras(): ExtrasBreakdown {
  return {
    wides: 0,
    noBalls: 0,
    byes: 0,
    legByes: 0,
    penalties: 0,
    total: 0,
  };
}

export function createInitialBattingStats(teamId: TeamId): Readonly<Record<string, BatterStats>> {
  const stats: Record<string, BatterStats> = {};
  for (const player of getTeam(teamId).players) {
    stats[player.id] = {
      playerId: player.id,
      runs: 0,
      ballsFaced: 0,
      fours: 0,
      sixes: 0,
      isOut: false,
      dismissalType: null,
      dismissedByBowlerId: null,
    };
  }
  return stats;
}

export function createInitialBowlingStats(
  bowlingSchedule: readonly string[],
): Readonly<Record<string, BowlerStats>> {
  const stats: Record<string, BowlerStats> = {};
  for (const bowlerId of new Set(bowlingSchedule)) {
    stats[bowlerId] = {
      playerId: bowlerId,
      legalBalls: 0,
      runsConceded: 0,
      wickets: 0,
      wides: 0,
      noBalls: 0,
    };
  }
  return stats;
}

export function createInningsState(params: {
  inningsNumber: 1 | 2;
  battingTeamId: TeamId;
  bowlingTeamId: TeamId;
  cycleNumber: number;
  target: number | null;
}): InningsState {
  const battingTeam = getTeam(params.battingTeamId);
  const opener1 = battingTeam.players[0];
  const opener2 = battingTeam.players[1];
  if (!opener1 || !opener2) {
    throw new Error(`Team ${params.battingTeamId} must have at least two batters.`);
  }

  const bowlingSchedule = createBowlingSchedule(params.bowlingTeamId, params.cycleNumber);
  const openingBowler = bowlingSchedule[0];
  if (!openingBowler) {
    throw new Error(`Bowling schedule for ${params.bowlingTeamId} is empty.`);
  }

  return {
    inningsNumber: params.inningsNumber,
    battingTeamId: params.battingTeamId,
    bowlingTeamId: params.bowlingTeamId,
    runs: 0,
    wickets: 0,
    legalBalls: 0,
    totalDeliveries: 0,
    extras: createEmptyExtras(),
    strikerId: opener1.id,
    nonStrikerId: opener2.id,
    nextBatterIndex: 2,
    currentBowlerId: openingBowler,
    bowlingSchedule,
    freeHitPending: false,
    currentOverRuns: 0,
    currentOverDeliveries: [],
    battingStats: createInitialBattingStats(params.battingTeamId),
    bowlingStats: createInitialBowlingStats(bowlingSchedule),
    currentPartnership: {
      batterIds: [opener1.id, opener2.id],
      runs: 0,
      balls: 0,
    },
    fallOfWickets: [],
    target: params.target,
  };
}

export function createInitialMatchState(
  config: MatchConfig = DEMO_MATCH_CONFIG,
  cycleNumber: number = 1,
): MatchState {
  if (!Number.isInteger(cycleNumber) || cycleNumber < 1) {
    throw new Error(`Invalid cycleNumber: ${cycleNumber}`);
  }

  return {
    matchId: config.matchId,
    cycleNumber,
    status: 'in_progress',
    currentInnings: 1,
    battingTeamId: config.battingFirstTeamId,
    bowlingTeamId: config.chasingTeamId,
    currentInningsState: createInningsState({
      inningsNumber: 1,
      battingTeamId: config.battingFirstTeamId,
      bowlingTeamId: config.chasingTeamId,
      cycleNumber,
      target: null,
    }),
    completedInnings: [],
    result: null,
  };
}

/**
 * Pure helper to initialize the next match cycle after a match finishes.
 * Preserves matchId and increments cycleNumber. Scheduling stays external (Session 2.1B).
 */
export function createNextCycleState(
  completedState: MatchState,
  config: MatchConfig = DEMO_MATCH_CONFIG,
): MatchState {
  if (completedState.status !== 'completed') {
    throw new Error('Cannot start next cycle before the current match is completed.');
  }

  return createInitialMatchState(
    {
      ...config,
      matchId: completedState.matchId,
    },
    completedState.cycleNumber + 1,
  );
}

export function buildCompletedInningsSummary(
  innings: InningsState,
  endReason: InningsEndReason,
): CompletedInningsSummary {
  return {
    inningsNumber: innings.inningsNumber,
    battingTeamId: innings.battingTeamId,
    bowlingTeamId: innings.bowlingTeamId,
    runs: innings.runs,
    wickets: innings.wickets,
    legalBalls: innings.legalBalls,
    overs: formatOvers(innings.legalBalls),
    totalDeliveries: innings.totalDeliveries,
    extras: { ...innings.extras },
    target: innings.target,
    endReason,
    battingStats: innings.battingStats,
    bowlingStats: innings.bowlingStats,
    fallOfWickets: innings.fallOfWickets,
  };
}

export function resolveInningsEndReason(
  innings: InningsState,
  maxLegalBalls: number = MAX_LEGAL_BALLS,
  maxWickets: number = MAX_WICKETS,
): InningsEndReason | null {
  if (innings.inningsNumber === 2 && innings.target !== null && innings.runs >= innings.target) {
    return 'target_reached';
  }
  if (innings.wickets >= maxWickets) {
    return 'all_out';
  }
  if (innings.legalBalls >= maxLegalBalls) {
    return 'overs_completed';
  }
  return null;
}

export function computeMatchResult(
  firstInnings: CompletedInningsSummary,
  secondInnings: CompletedInningsSummary,
  maxWickets: number = MAX_WICKETS,
): MatchResult {
  const chasingTeam = getTeam(secondInnings.battingTeamId);
  const defendingTeam = getTeam(firstInnings.battingTeamId);

  if (secondInnings.runs > firstInnings.runs) {
    const wicketsLeft = Math.max(0, maxWickets - secondInnings.wickets);
    const label = wicketsLeft === 1 ? 'wicket' : 'wickets';
    return {
      outcome: 'win',
      winnerTeamId: secondInnings.battingTeamId,
      loserTeamId: firstInnings.battingTeamId,
      marginType: 'wickets',
      margin: wicketsLeft,
      description: `${chasingTeam.name} won by ${wicketsLeft} ${label}`,
    };
  }

  if (firstInnings.runs > secondInnings.runs) {
    const runMargin = firstInnings.runs - secondInnings.runs;
    const label = runMargin === 1 ? 'run' : 'runs';
    return {
      outcome: 'win',
      winnerTeamId: firstInnings.battingTeamId,
      loserTeamId: secondInnings.battingTeamId,
      marginType: 'runs',
      margin: runMargin,
      description: `${defendingTeam.name} won by ${runMargin} ${label}`,
    };
  }

  return {
    outcome: 'tie',
    winnerTeamId: null,
    loserTeamId: null,
    marginType: null,
    margin: null,
    description: 'Match tied',
  };
}
