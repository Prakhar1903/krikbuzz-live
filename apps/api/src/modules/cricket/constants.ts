import { DEMO_MATCH_ID } from '@krikbuzz/shared';
import type { GeneratorConfig, MatchConfig } from './types.js';

export const OVERS_PER_INNINGS = 20;
export const LEGAL_BALLS_PER_OVER = 6;
export const MAX_LEGAL_BALLS = OVERS_PER_INNINGS * LEGAL_BALLS_PER_OVER;
export const MAX_WICKETS = 10;
export const MAX_OVERS_PER_BOWLER = 4;
export const PLAYERS_PER_TEAM = 11;
export const MIN_BOWLERS_PER_TEAM = 5;

export const DEMO_MATCH_CONFIG: MatchConfig = {
  matchId: DEMO_MATCH_ID,
  format: 'T20',
  venue: 'Wankhede Stadium, Mumbai',
  oversPerInnings: OVERS_PER_INNINGS,
  legalBallsPerOver: LEGAL_BALLS_PER_OVER,
  maxWickets: MAX_WICKETS,
  maxOversPerBowler: MAX_OVERS_PER_BOWLER,
  battingFirstTeamId: 'india',
  chasingTeamId: 'australia',
};

/**
 * Initial T20 outcome weights (sum to 100.0).
 * Tuned to produce realistic T20 first-innings averages (~150-170) with natural spread.
 * Separated from scoring rules so probabilities can be adjusted independently.
 */
export const DEFAULT_GENERATOR_CONFIG: GeneratorConfig = {
  baseWeights: {
    dot: 31.0,
    single: 35.0,
    double: 9.5,
    triple: 0.8,
    four: 10.2,
    six: 5.2,
    wicket: 5.3,
    wide: 1.5,
    noBall: 0.5,
    bye: 0.5,
    legBye: 0.5,
  },
  maxConsecutiveIllegalDeliveries: 3,
};

/**
 * Simulated tracking conventions:
 * - shotAngle: degrees in [0, 360), 0 straight down the ground, clockwise.
 * - distance: estimated metres from the batter.
 * - pitchX: lateral offset in metres from middle stump (negative leg, positive off).
 * - pitchY: distance in metres from batter's stumps.
 */
export const BOUNDARY_RADIUS_METRES = 68;
export const MAX_BALL_SIMULATION_DELIVERIES = 450;
