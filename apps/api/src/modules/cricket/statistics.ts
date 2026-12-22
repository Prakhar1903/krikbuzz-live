import { LEGAL_BALLS_PER_OVER, MAX_LEGAL_BALLS } from './constants.js';
import type {
  BatterStats,
  BowlerStats,
  InningsState,
  Partnership,
} from './types.js';

export function formatOvers(legalBalls: number): string {
  if (!Number.isInteger(legalBalls) || legalBalls < 0) {
    throw new Error(`Invalid legalBalls count: ${legalBalls}`);
  }
  const completedOvers = Math.floor(legalBalls / LEGAL_BALLS_PER_OVER);
  const ballsInOver = legalBalls % LEGAL_BALLS_PER_OVER;
  return `${completedOvers}.${ballsInOver}`;
}

/**
 * Returns the attempted delivery label using the legal ball count BEFORE the delivery.
 * Example: at 16.4 completed (100 legal balls), the next ball is labeled 16.5 (over=16, ball=5).
 * Wides and no-balls share the same attempted label until a legal ball completes the position.
 */
export function getDeliveryLabel(legalBallsBefore: number): {
  over: number;
  ball: number;
  label: string;
} {
  if (!Number.isInteger(legalBallsBefore) || legalBallsBefore < 0) {
    throw new Error(`Invalid legalBallsBefore count: ${legalBallsBefore}`);
  }
  const over = Math.floor(legalBallsBefore / LEGAL_BALLS_PER_OVER);
  const ball = (legalBallsBefore % LEGAL_BALLS_PER_OVER) + 1;
  return { over, ball, label: `${over}.${ball}` };
}

export function calculateStrikeRate(runs: number, ballsFaced: number): number {
  if (ballsFaced <= 0) return 0;
  return (runs * 100) / ballsFaced;
}

export function calculateEconomy(runsConceded: number, legalBallsBowled: number): number {
  if (legalBallsBowled <= 0) return 0;
  return (runsConceded * LEGAL_BALLS_PER_OVER) / legalBallsBowled;
}

export function calculateRunRate(runs: number, legalBalls: number): number {
  if (legalBalls <= 0) return 0;
  return (runs * LEGAL_BALLS_PER_OVER) / legalBalls;
}

export function calculateRequiredRuns(target: number | null, runs: number): number | null {
  if (target === null) return null;
  return Math.max(0, target - runs);
}

export function calculateBallsRemaining(
  legalBalls: number,
  maxLegalBalls: number = MAX_LEGAL_BALLS,
): number {
  return Math.max(0, maxLegalBalls - legalBalls);
}

export function calculateRequiredRunRate(
  target: number | null,
  runs: number,
  legalBalls: number,
  maxLegalBalls: number = MAX_LEGAL_BALLS,
): number | null {
  if (target === null) return null;
  const required = calculateRequiredRuns(target, runs);
  if (required === null || required === 0) return 0;
  const remaining = calculateBallsRemaining(legalBalls, maxLegalBalls);
  if (remaining <= 0) return null;
  return (required * LEGAL_BALLS_PER_OVER) / remaining;
}

export interface BatterDerivedStats extends BatterStats {
  readonly strikeRate: number;
}

export interface BowlerDerivedStats extends BowlerStats {
  readonly overs: string;
  readonly economy: number;
}

export interface TeamDerivedSummary {
  readonly runs: number;
  readonly wickets: number;
  readonly legalBalls: number;
  readonly overs: string;
  readonly totalDeliveries: number;
  readonly currentRunRate: number;
  readonly target: number | null;
  readonly runsRequired: number | null;
  readonly ballsRemaining: number;
  readonly requiredRunRate: number | null;
  readonly currentPartnership: Partnership;
}

export function deriveBatterStats(stat: BatterStats): BatterDerivedStats {
  return {
    ...stat,
    strikeRate: calculateStrikeRate(stat.runs, stat.ballsFaced),
  };
}

export function deriveBowlerStats(stat: BowlerStats): BowlerDerivedStats {
  return {
    ...stat,
    overs: formatOvers(stat.legalBalls),
    economy: calculateEconomy(stat.runsConceded, stat.legalBalls),
  };
}

export function deriveTeamSummary(
  innings: InningsState,
  maxLegalBalls: number = MAX_LEGAL_BALLS,
): TeamDerivedSummary {
  return {
    runs: innings.runs,
    wickets: innings.wickets,
    legalBalls: innings.legalBalls,
    overs: formatOvers(innings.legalBalls),
    totalDeliveries: innings.totalDeliveries,
    currentRunRate: calculateRunRate(innings.runs, innings.legalBalls),
    target: innings.target,
    runsRequired: calculateRequiredRuns(innings.target, innings.runs),
    ballsRemaining: calculateBallsRemaining(innings.legalBalls, maxLegalBalls),
    requiredRunRate: calculateRequiredRunRate(
      innings.target,
      innings.runs,
      innings.legalBalls,
      maxLegalBalls,
    ),
    currentPartnership: innings.currentPartnership,
  };
}

/**
 * Verifies internal accounting consistency of an innings state:
 * - sum(batting runs) + extras.total === team runs
 * - sum(bowler legalBalls) === innings.legalBalls
 * - sum(bowler wickets) === innings.wickets
 * - sum(bowler runsConceded) + byes + legByes + penalties === team runs
 * - sum(bowler wides) + no-ball/other reconciliation
 */
export function getInningsReconciliationErrors(innings: InningsState): string[] {
  const errors: string[] = [];

  const battingRuns = Object.values(innings.battingStats).reduce((sum, b) => sum + b.runs, 0);
  const extrasSum =
    innings.extras.wides +
    innings.extras.noBalls +
    innings.extras.byes +
    innings.extras.legByes +
    innings.extras.penalties;

  if (extrasSum !== innings.extras.total) {
    errors.push(`extras.total (${innings.extras.total}) !== sum of categories (${extrasSum})`);
  }
  if (battingRuns + innings.extras.total !== innings.runs) {
    errors.push(
      `battingRuns (${battingRuns}) + extras (${innings.extras.total}) !== runs (${innings.runs})`,
    );
  }

  let bowlerLegalBalls = 0;
  let bowlerRuns = 0;
  let bowlerWickets = 0;
  let bowlerWides = 0;
  let bowlerNoBalls = 0;
  for (const bowler of Object.values(innings.bowlingStats)) {
    bowlerLegalBalls += bowler.legalBalls;
    bowlerRuns += bowler.runsConceded;
    bowlerWickets += bowler.wickets;
    bowlerWides += bowler.wides;
    bowlerNoBalls += bowler.noBalls;
  }

  if (bowlerLegalBalls !== innings.legalBalls) {
    errors.push(`bowlerLegalBalls (${bowlerLegalBalls}) !== legalBalls (${innings.legalBalls})`);
  }
  if (bowlerWickets !== innings.wickets) {
    errors.push(`bowlerWickets (${bowlerWickets}) !== wickets (${innings.wickets})`);
  }
  if (bowlerWides > innings.extras.wides) {
    errors.push(`bowlerWides (${bowlerWides}) > extras.wides (${innings.extras.wides})`);
  }
  if (bowlerNoBalls !== innings.extras.noBalls) {
    errors.push(`bowlerNoBalls (${bowlerNoBalls}) !== extras.noBalls (${innings.extras.noBalls})`);
  }

  const nonBowlerExtras = innings.extras.byes + innings.extras.legByes + innings.extras.penalties;
  if (bowlerRuns + nonBowlerExtras !== innings.runs) {
    errors.push(
      `bowlerRuns (${bowlerRuns}) + nonBowlerExtras (${nonBowlerExtras}) !== runs (${innings.runs})`,
    );
  }

  if (innings.fallOfWickets.length !== innings.wickets) {
    errors.push(
      `fallOfWickets.length (${innings.fallOfWickets.length}) !== wickets (${innings.wickets})`,
    );
  }

  return errors;
}
