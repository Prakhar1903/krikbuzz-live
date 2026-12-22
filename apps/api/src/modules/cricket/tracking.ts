import { BOUNDARY_RADIUS_METRES } from './constants.js';
import { pickWeighted, randomIntInclusive } from './random.js';
import type {
  BowlingStyle,
  DeliveryLength,
  DeliveryOutcome,
  RandomSource,
  ShotType,
  SimulatedTracking,
} from './types.js';

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

function getSpeedRange(style: BowlingStyle | null): [number, number] {
  switch (style) {
    case 'right_arm_fast':
      return [134, 152];
    case 'left_arm_fast':
      return [132, 148];
    case 'right_arm_medium':
      return [120, 135];
    case 'off_spin':
      return [82, 96];
    case 'leg_spin':
      return [78, 92];
    default:
      return [120, 138];
  }
}

function pickLength(outcome: DeliveryOutcome, rng: RandomSource): DeliveryLength {
  if (outcome.kind === 'wicket') {
    if (outcome.wicket.type === 'bowled' || outcome.wicket.type === 'lbw') {
      return pickWeighted<DeliveryLength>(
        [
          { value: 'yorker', weight: 30 },
          { value: 'full', weight: 40 },
          { value: 'good', weight: 30 },
        ],
        rng,
      );
    }
    return pickWeighted<DeliveryLength>(
      [
        { value: 'short', weight: 30 },
        { value: 'good', weight: 45 },
        { value: 'full', weight: 25 },
      ],
      rng,
    );
  }

  if (outcome.boundary === 6) {
    return pickWeighted<DeliveryLength>(
      [
        { value: 'full', weight: 45 },
        { value: 'short', weight: 35 },
        { value: 'good', weight: 20 },
      ],
      rng,
    );
  }

  return pickWeighted<DeliveryLength>(
    [
      { value: 'yorker', weight: 10 },
      { value: 'full', weight: 28 },
      { value: 'good', weight: 42 },
      { value: 'short', weight: 20 },
    ],
    rng,
  );
}

function getPitchY(length: DeliveryLength, rng: RandomSource): number {
  switch (length) {
    case 'yorker':
      return round2(0.4 + rng.next() * 1.4);
    case 'full':
      return round2(1.8 + rng.next() * 2.4);
    case 'good':
      return round2(4.2 + rng.next() * 3.0);
    case 'short':
      return round2(7.2 + rng.next() * 3.2);
  }
}

function pickShotType(outcome: DeliveryOutcome, rng: RandomSource): ShotType | null {
  if (outcome.kind === 'wide' || outcome.kind === 'bye' || outcome.kind === 'leg_bye') {
    return null;
  }
  if (outcome.kind === 'wicket' && outcome.wicket.type === 'bowled') {
    return null;
  }
  if (outcome.runsOffBat === 0) {
    return outcome.kind === 'wicket' && outcome.wicket.type === 'caught'
      ? pickWeighted<ShotType>(
          [
            { value: 'lofted', weight: 40 },
            { value: 'pull', weight: 25 },
            { value: 'cut', weight: 20 },
            { value: 'cover_drive', weight: 15 },
          ],
          rng,
        )
      : 'defensive';
  }
  if (outcome.boundary === 6) {
    return pickWeighted<ShotType>(
      [
        { value: 'lofted', weight: 50 },
        { value: 'pull', weight: 25 },
        { value: 'straight_drive', weight: 15 },
        { value: 'sweep', weight: 10 },
      ],
      rng,
    );
  }
  return pickWeighted<ShotType>(
    [
      { value: 'straight_drive', weight: 18 },
      { value: 'cover_drive', weight: 22 },
      { value: 'cut', weight: 16 },
      { value: 'pull', weight: 16 },
      { value: 'flick', weight: 18 },
      { value: 'sweep', weight: 10 },
    ],
    rng,
  );
}

function getShotDistance(outcome: DeliveryOutcome, rng: RandomSource): number | null {
  if (outcome.kind === 'wide' || outcome.kind === 'bye' || outcome.kind === 'leg_bye') {
    return null;
  }
  if (outcome.kind === 'wicket') {
    if (outcome.wicket.type === 'bowled' || outcome.wicket.type === 'lbw') return null;
    return randomIntInclusive(14, 58, rng);
  }
  if (outcome.boundary === 6) {
    return randomIntInclusive(BOUNDARY_RADIUS_METRES + 4, BOUNDARY_RADIUS_METRES + 28, rng);
  }
  if (outcome.boundary === 4) {
    return randomIntInclusive(BOUNDARY_RADIUS_METRES, BOUNDARY_RADIUS_METRES + 8, rng);
  }
  if (outcome.runsOffBat === 0) return randomIntInclusive(0, 4, rng);
  if (outcome.runsOffBat === 1) return randomIntInclusive(8, 32, rng);
  if (outcome.runsOffBat === 2) return randomIntInclusive(30, 52, rng);
  return randomIntInclusive(48, 62, rng);
}

function getShotAngle(shotType: ShotType | null, rng: RandomSource): number | null {
  if (shotType === null) return null;
  // 0 deg = straight down the ground; clockwise: off-side (0..180), leg-side (180..360).
  const ranges: Record<ShotType, [number, number]> = {
    straight_drive: [340, 380],
    cover_drive: [35, 85],
    cut: [85, 130],
    defensive: [320, 400],
    lofted: [0, 359],
    pull: [230, 290],
    flick: [260, 325],
    sweep: [215, 265],
  };
  const [min, max] = ranges[shotType];
  return randomIntInclusive(min, max, rng) % 360;
}

/**
 * Generates internally consistent *simulated* tracking metadata for future SVG/3D
 * analytics. Wide deliveries, byes/leg-byes, and bowled/lbw dismissals omit shot data.
 */
export function generateSimulatedTracking(
  outcome: DeliveryOutcome,
  bowlingStyle: BowlingStyle | null,
  rng: RandomSource,
): SimulatedTracking {
  const [minSpeed, maxSpeed] = getSpeedRange(bowlingStyle);
  const speedKmh = round2(minSpeed + rng.next() * (maxSpeed - minSpeed));
  const length = pickLength(outcome, rng);
  const pitchY = getPitchY(length, rng);
  const pitchX =
    outcome.kind === 'wide'
      ? round2((rng.next() < 0.5 ? -1 : 1) * (0.45 + rng.next() * 0.45))
      : round2((rng.next() - 0.5) * 0.56);

  const shotType = pickShotType(outcome, rng);
  const distance = getShotDistance(outcome, rng);
  const shotAngle = getShotAngle(shotType, rng);

  return {
    shotAngle,
    distance,
    pitchX,
    pitchY,
    speedKmh,
    length,
    shotType,
  };
}
