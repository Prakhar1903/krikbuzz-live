import type { DeliveryOutcome, InningsState } from './types.js';

// Apply before generating tracking and again for callers supplying their own delivery.
export function creditWinningRuns(innings: InningsState, outcome: DeliveryOutcome): DeliveryOutcome {
  if (innings.target === null) return outcome;

  const needed = innings.target - innings.runs - outcome.penaltyRuns;
  // An immediate penalty can end the chase before a shot or any running.
  if (needed === 0 && (outcome.kind === 'wide' || outcome.kind === 'no_ball')) {
    return { ...outcome, runsRun: 0, runsOffBat: 0, boundary: null };
  }

  // A winning boundary counts in full. Running stops at the winning run.
  if (outcome.boundary !== null || outcome.runsRun <= needed) return outcome;
  if (needed !== 1 && needed !== 2 && needed !== 3) {
    throw new Error('Invalid remaining runs for a live chase.');
  }
  switch (outcome.kind) {
    case 'legal_runs':
    case 'no_ball':
      return { ...outcome, runsRun: needed, runsOffBat: needed };
    case 'wide':
    case 'bye':
    case 'leg_bye':
      return { ...outcome, runsRun: needed };
    case 'wicket':
      return outcome;
  }
}
