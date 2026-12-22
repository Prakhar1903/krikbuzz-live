import { creditWinningRuns } from './chase.js';
import { DEFAULT_GENERATOR_CONFIG } from './constants.js';
import { pickWeighted } from './random.js';
import { calculateRequiredRunRate } from './statistics.js';
import type {
  DeliveryOutcome,
  GeneratorConfig,
  InningsPhase,
  InningsState,
  MatchState,
  OutcomeWeights,
  RandomSource,
  WicketType,
} from './types.js';

type OutcomeBucket = keyof OutcomeWeights;

export interface GeneratorContext {
  /** Number of consecutive illegal deliveries immediately preceding this ball. */
  readonly consecutiveIllegalDeliveries?: number;
}

export function getInningsPhase(legalBalls: number): InningsPhase {
  const overNumber = Math.floor(legalBalls / 6);
  if (overNumber < 6) return 'powerplay';
  if (overNumber < 15) return 'middle';
  return 'death';
}

function getPhaseAdjustedWeights(
  base: OutcomeWeights,
  innings: InningsState,
  consecutiveIllegal: number,
  maxConsecutiveIllegal: number,
): OutcomeWeights {
  const phase = getInningsPhase(innings.legalBalls);
  let dot = base.dot;
  let single = base.single;
  let double = base.double;
  const triple = base.triple;
  let four = base.four;
  let six = base.six;
  let wicket = base.wicket;
  let wide = base.wide;
  let noBall = base.noBall;
  const bye = base.bye;
  const legBye = base.legBye;

  if (phase === 'powerplay') {
    four *= 1.18;
    six *= 1.05;
    dot *= 1.04;
    single *= 0.92;
  } else if (phase === 'middle') {
    single *= 1.12;
    double *= 1.15;
    four *= 0.88;
    six *= 0.85;
    wicket *= 0.92;
  } else {
    // Death overs: more aggressive hitting and higher wicket risk.
    four *= 1.18;
    six *= 1.38;
    double *= 1.08;
    dot *= 0.78;
    single *= 0.9;
    wicket *= 1.32;
    wide *= 1.18;
    noBall *= 1.2;
  }

  // Balanced chase-pressure adjustment (never forces a result):
  // climbing required rates raise attacking intent *and* dismissal risk.
  if (innings.inningsNumber === 2 && innings.target !== null) {
    const rrr = calculateRequiredRunRate(innings.target, innings.runs, innings.legalBalls);
    if (rrr !== null) {
      if (rrr >= 10.5) {
        six *= 1.14;
        four *= 1.05;
        wicket *= 1.48;
      } else if (rrr >= 8.5) {
        four *= 1.03;
        six *= 1.05;
        wicket *= 1.16;
      } else if (rrr <= 6.0) {
        single *= 1.1;
        six *= 0.85;
        wicket *= 0.84;
      }
    }
  }

  // Free hit: suppress ordinary wickets completely in this simulation subset.
  if (innings.freeHitPending) {
    four *= 1.18;
    six *= 1.32;
    dot += wicket * 0.35;
    single += wicket * 0.35;
    double += wicket * 0.3;
    wicket = 0;
  }

  // Prevent unrealistic infinite streaks of consecutive illegal deliveries.
  if (consecutiveIllegal >= maxConsecutiveIllegal) {
    wide = 0;
    noBall = 0;
  }

  return { dot, single, double, triple, four, six, wicket, wide, noBall, bye, legBye };
}

function buildOutcomeFromBucket(bucket: OutcomeBucket, rng: RandomSource): DeliveryOutcome {
  switch (bucket) {
    case 'dot':
      return {
        kind: 'legal_runs',
        runsOffBat: 0,
        penaltyRuns: 0,
        runsRun: 0,
        boundary: null,
        wicket: null,
      };
    case 'single':
      return {
        kind: 'legal_runs',
        runsOffBat: 1,
        penaltyRuns: 0,
        runsRun: 1,
        boundary: null,
        wicket: null,
      };
    case 'double':
      return {
        kind: 'legal_runs',
        runsOffBat: 2,
        penaltyRuns: 0,
        runsRun: 2,
        boundary: null,
        wicket: null,
      };
    case 'triple':
      return {
        kind: 'legal_runs',
        runsOffBat: 3,
        penaltyRuns: 0,
        runsRun: 3,
        boundary: null,
        wicket: null,
      };
    case 'four':
      return {
        kind: 'legal_runs',
        runsOffBat: 4,
        penaltyRuns: 0,
        runsRun: 0,
        boundary: 4,
        wicket: null,
      };
    case 'six':
      return {
        kind: 'legal_runs',
        runsOffBat: 6,
        penaltyRuns: 0,
        runsRun: 0,
        boundary: 6,
        wicket: null,
      };
    case 'wicket': {
      const wicketType = pickWeighted<WicketType>(
        [
          { value: 'caught', weight: 62 },
          { value: 'bowled', weight: 22 },
          { value: 'lbw', weight: 16 },
        ],
        rng,
      );
      return {
        kind: 'wicket',
        runsOffBat: 0,
        penaltyRuns: 0,
        runsRun: 0,
        boundary: null,
        wicket: { type: wicketType },
      };
    }
    case 'wide': {
      const runsRun = pickWeighted<0 | 1 | 2 | 3>(
        [
          { value: 0, weight: 86 },
          { value: 1, weight: 10 },
          { value: 2, weight: 3 },
          { value: 3, weight: 1 },
        ],
        rng,
      );
      return {
        kind: 'wide',
        runsOffBat: 0,
        penaltyRuns: 1,
        runsRun,
        boundary: null,
        wicket: null,
      };
    }
    case 'noBall': {
      const nbRuns = pickWeighted<0 | 1 | 2 | 4 | 6>(
        [
          { value: 0, weight: 30 },
          { value: 1, weight: 36 },
          { value: 2, weight: 10 },
          { value: 4, weight: 16 },
          { value: 6, weight: 8 },
        ],
        rng,
      );
      return {
        kind: 'no_ball',
        runsOffBat: nbRuns,
        penaltyRuns: 1,
        runsRun: nbRuns === 4 || nbRuns === 6 ? 0 : nbRuns,
        boundary: nbRuns === 4 || nbRuns === 6 ? nbRuns : null,
        wicket: null,
      };
    }
    case 'bye':
    case 'legBye': {
      const runs = pickWeighted<1 | 2 | 4>(
        [
          { value: 1, weight: bucket === 'bye' ? 76 : 78 },
          { value: 2, weight: bucket === 'bye' ? 16 : 14 },
          { value: 4, weight: 8 },
        ],
        rng,
      );
      return {
        kind: bucket === 'bye' ? 'bye' : 'leg_bye',
        runsOffBat: 0,
        penaltyRuns: 0,
        runsRun: runs === 4 ? 0 : runs,
        boundary: runs === 4 ? 4 : null,
        wicket: null,
      };
    }
  }
}

export function generateDeliveryOutcome(
  matchState: MatchState,
  rng: RandomSource,
  config: GeneratorConfig = DEFAULT_GENERATOR_CONFIG,
  context: GeneratorContext = {},
): DeliveryOutcome {
  if (matchState.status !== 'in_progress') {
    throw new Error('Cannot generate a delivery for a completed match.');
  }

  const weights = getPhaseAdjustedWeights(
    config.baseWeights,
    matchState.currentInningsState,
    context.consecutiveIllegalDeliveries ?? 0,
    config.maxConsecutiveIllegalDeliveries,
  );

  const bucket = pickWeighted<OutcomeBucket>(
    [
      { value: 'dot', weight: weights.dot },
      { value: 'single', weight: weights.single },
      { value: 'double', weight: weights.double },
      { value: 'triple', weight: weights.triple },
      { value: 'four', weight: weights.four },
      { value: 'six', weight: weights.six },
      { value: 'wicket', weight: weights.wicket },
      { value: 'wide', weight: weights.wide },
      { value: 'noBall', weight: weights.noBall },
      { value: 'bye', weight: weights.bye },
      { value: 'legBye', weight: weights.legBye },
    ],
    rng,
  );

  return creditWinningRuns(matchState.currentInningsState, buildOutcomeFromBucket(bucket, rng));
}
