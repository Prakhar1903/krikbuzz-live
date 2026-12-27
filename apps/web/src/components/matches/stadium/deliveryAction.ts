import type { PublicBall } from '../../../types/liveMatch';
import type { FieldParticipant } from './fieldPositions';

export const DELIVERY_DURATION_SEC = 2.2;

export interface DeliveryTimeline {
  readonly seq: number;
  readonly startAtSec: number;
  readonly bounceAtSec: number;
  readonly contactAtSec: number;
  readonly bounceApexY: number;
  readonly releasePos: readonly [number, number, number];
  readonly bouncePos: readonly [number, number, number];
  readonly batterPos: readonly [number, number, number];
  readonly outcomePos: readonly [number, number, number];
  readonly isWicket: boolean;
  readonly isCaught: boolean;
  readonly isSix: boolean;
  readonly isFour: boolean;
  readonly runsRun: number;
  readonly shotKind: BatterShotKind;
  readonly nearestFielderId: string | null;
}

export function getBounceHeightsForLength(length: PublicBall['tracking'] extends infer T ? T extends { length: infer L } ? L : never : never): {
  readonly apexY: number;
  readonly batterY: number;
} {
  switch (length) {
    case 'short':
      return { apexY: 1.18, batterY: 1.05 };
    case 'full':
      return { apexY: 0.36, batterY: 0.48 };
    case 'yorker':
      return { apexY: 0.14, batterY: 0.18 };
    case 'good':
    default:
      return { apexY: 0.68, batterY: 0.76 };
  }
}

export function computePitchBouncePoint(ball: PublicBall): readonly [number, number, number] {
  const pitchX = ball.tracking?.pitchX ?? 0;
  const pitchY = ball.tracking?.pitchY ?? 0.5;
  // Map normalized pitchX (-1..1) across pitch width, pitchY (0..1) from batter's crease (-8.9) toward bowler (+8.9)
  const x = Math.max(-1.2, Math.min(1.2, pitchX * 0.75));
  const z = -8.9 + Math.max(0.05, Math.min(0.95, pitchY)) * 12.0;
  return [x, 0.04, z];
}

export function computeOutcomeTarget(ball: PublicBall): readonly [number, number, number] {
  if (ball.isWicket && ball.wicketType !== 'caught') {
    return [0, 0.35, -10.1]; // stumps at batter's end
  }
  const angleDeg = ball.tracking?.shotAngle ?? (ball.wicketType === 'caught' ? 35 : 0);
  const rad = (angleDeg * Math.PI) / 180;
  const rawDist =
    ball.tracking?.distance ??
    (ball.boundary === 6 ? 78 : ball.boundary === 4 ? 66 : ball.wicketType === 'caught' ? 28 : ball.totalRuns * 12);
  const dist =
    ball.boundary === 6
      ? Math.max(72, rawDist)
      : ball.boundary === 4
        ? Math.max(62, rawDist)
        : ball.wicketType === 'caught'
          ? Math.min(54, Math.max(12, rawDist))
          : Math.min(48, Math.max(2, rawDist));

  if (ball.totalRuns === 0 && !ball.isWicket) {
    return [0, 0.85, -12.0]; // straight to wicketkeeper
  }

  const x = Math.sin(rad) * dist;
  const z = -8.9 + Math.cos(rad) * dist;
  const y = ball.boundary === 6 ? 8.5 : ball.wicketType === 'caught' ? 1.25 : 0.08;
  return [x, y, z];
}

export function findNearestFielderId(
  participants: readonly FieldParticipant[],
  targetX: number,
  targetZ: number,
): string | null {
  let bestId: string | null = null;
  let bestDist = Infinity;
  for (const p of participants) {
    if (p.role !== 'fielder') continue;
    const d = Math.hypot(p.position[0] - targetX, p.position[2] - targetZ);
    if (d < bestDist) {
      bestDist = d;
      bestId = p.id;
    }
  }
  return bestId;
}

export function buildDeliveryTimeline(
  ball: PublicBall,
  participants: readonly FieldParticipant[],
  startAtSec: number,
): DeliveryTimeline {
  const bouncePos = computePitchBouncePoint(ball);
  const outcomePos = computeOutcomeTarget(ball);
  const isCaught = ball.isWicket && ball.wicketType === 'caught';
  const nearestFielderId =
    (ball.totalRuns > 0 && ball.boundary !== 6) || isCaught
      ? findNearestFielderId(participants, outcomePos[0], outcomePos[2])
      : null;

  const speedKmh = Math.max(95, Math.min(160, ball.tracking?.speedKmh ?? 132));
  const flightScale = Math.max(0.78, Math.min(1.22, 132 / speedKmh));
  const bounceAtSec = 0.65 + 0.3 * flightScale;
  const contactAtSec = bounceAtSec + 0.2 * flightScale;
  const { apexY, batterY } = getBounceHeightsForLength(ball.tracking?.length ?? 'good');

  return {
    seq: ball.seq,
    startAtSec,
    bounceAtSec,
    contactAtSec,
    bounceApexY: apexY,
    releasePos: [0.65, 2.05, 10.2],
    bouncePos,
    batterPos: [-0.15, batterY, -8.9],
    outcomePos,
    isWicket: ball.isWicket,
    isCaught,
    isSix: ball.boundary === 6,
    isFour: ball.boundary === 4,
    runsRun: ball.isWicket || ball.boundary ? 0 : Math.max(0, Math.min(4, ball.runsRun)),
    shotKind: classifyBatterShot(ball),
    nearestFielderId,
  };
}

export function sampleBallPosition(
  tl: DeliveryTimeline,
  elapsedSec: number,
): { readonly pos: readonly [number, number, number]; readonly visible: boolean } {
  if (elapsedSec < 0 || elapsedSec > DELIVERY_DURATION_SEC) {
    return { pos: tl.outcomePos, visible: false };
  }
  // 0.00 - 0.65s: in bowler's hand during run-up
  if (elapsedSec < 0.65) {
    const t = elapsedSec / 0.65;
    return {
      pos: [tl.releasePos[0], 1.3 + Math.sin(t * Math.PI) * 0.75, 11.8 - t * 1.6],
      visible: true,
    };
  }
  // 0.65 - bounceAtSec: release -> pitch bounce
  if (elapsedSec < tl.bounceAtSec) {
    const t = (elapsedSec - 0.65) / Math.max(0.05, tl.bounceAtSec - 0.65);
    return {
      pos: [
        tl.releasePos[0] + (tl.bouncePos[0] - tl.releasePos[0]) * t,
        tl.releasePos[1] + (tl.bouncePos[1] - tl.releasePos[1]) * (t * t),
        tl.releasePos[2] + (tl.bouncePos[2] - tl.releasePos[2]) * t,
      ],
      visible: true,
    };
  }
  // bounceAtSec - contactAtSec: bounce -> batter with length-dependent apex
  if (elapsedSec < tl.contactAtSec) {
    const t = (elapsedSec - tl.bounceAtSec) / Math.max(0.05, tl.contactAtSec - tl.bounceAtSec);
    const arcLift = Math.sin(t * Math.PI) * Math.max(0, tl.bounceApexY - tl.batterPos[1] * 0.6);
    return {
      pos: [
        tl.bouncePos[0] + (tl.batterPos[0] - tl.bouncePos[0]) * t,
        tl.bouncePos[1] + (tl.batterPos[1] - tl.bouncePos[1]) * t + arcLift,
        tl.bouncePos[2] + (tl.batterPos[2] - tl.bouncePos[2]) * t,
      ],
      visible: true,
    };
  }
  // contactAtSec - 1.95s: batter -> outcome
  if (elapsedSec < 1.95) {
    const t = (elapsedSec - tl.contactAtSec) / Math.max(0.1, 1.95 - tl.contactAtSec);
    // Airborne sixes soar high; caught wickets loop up to fielder; grounded fours skim the turf.
    const arcY = tl.isSix
      ? Math.sin(t * Math.PI) * 11.0
      : tl.isCaught
        ? Math.sin(t * Math.PI) * 3.4
        : tl.isFour
          ? (1 - t) * (1 - t) * 0.28
          : 0;
    const baseY = tl.isFour
      ? tl.batterPos[1] * (1 - t) * (1 - t) + 0.06
      : tl.batterPos[1] + (tl.outcomePos[1] - tl.batterPos[1]) * t;
    return {
      pos: [
        tl.batterPos[0] + (tl.outcomePos[0] - tl.batterPos[0]) * t,
        baseY + arcY,
        tl.batterPos[2] + (tl.outcomePos[2] - tl.batterPos[2]) * t,
      ],
      visible: true,
    };
  }
  // 1.95 - 2.20s: fielder throws ball back toward keeper on non-boundary runs
  if (tl.runsRun > 0 && !tl.isFour && !tl.isSix && !tl.isWicket) {
    const t = (elapsedSec - 1.95) / (DELIVERY_DURATION_SEC - 1.95);
    return {
      pos: [
        tl.outcomePos[0] + (0 - tl.outcomePos[0]) * t,
        0.95 + Math.sin(t * Math.PI) * 1.4,
        tl.outcomePos[2] + (-11.2 - tl.outcomePos[2]) * t,
      ],
      visible: true,
    };
  }
  return { pos: tl.outcomePos, visible: false };
}

export type BatterShotKind = 'drive' | 'pull_cut' | 'loft' | 'block' | 'neutral';

export interface BowlerPose {
  /** Local forward offset along bowler's facing direction (+Z local = -Z world). */
  zOffset: number;
  /** Vertical bob (always >= 0 so feet never sink below pitch). */
  yOffset: number;
  torsoX: number;
  torsoY: number;
  rightArmX: number;
  leftArmX: number;
  leftHipX: number;
  rightHipX: number;
  leftKneeX: number;
  rightKneeX: number;
}

export interface StrikerPose {
  /** Local forward weight-transfer offset (+Z local = toward bowler). */
  zOffset: number;
  torsoX: number;
  torsoY: number;
  rightArmX: number;
  rightArmZ: number;
  leftArmX: number;
  leftHipX: number;
  rightHipX: number;
  leftKneeX: number;
  rightKneeX: number;
}

function clamp01(v: number): number {
  return Math.max(0, Math.min(1, v));
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * clamp01(t);
}

function smoothLerp(a: number, b: number, t: number): number {
  const c = clamp01(t);
  return a + (b - a) * (c * c * (3 - 2 * c));
}

export function classifyBatterShot(ball: Pick<PublicBall, 'tracking' | 'boundary' | 'isWicket' | 'totalRuns'>): BatterShotKind {
  const raw = ball.tracking?.shotType?.toLowerCase() ?? '';
  if (raw.includes('pull') || raw.includes('hook') || raw.includes('cut') || raw.includes('sweep') || raw.includes('flick')) {
    return 'pull_cut';
  }
  if (raw.includes('loft') || raw.includes('slog') || ball.boundary === 6) {
    return 'loft';
  }
  if (raw.includes('drive') || raw.includes('cover') || raw.includes('straight') || ball.boundary === 4) {
    return 'drive';
  }
  if (raw.includes('defen') || raw.includes('block') || raw.includes('leave') || (ball.totalRuns === 0 && !ball.isWicket)) {
    return 'block';
  }
  return 'neutral';
}

export function sampleBowlerPose(elapsedSec: number): BowlerPose {
  if (elapsedSec <= 0 || elapsedSec >= DELIVERY_DURATION_SEC) {
    return {
      zOffset: 0,
      yOffset: 0,
      torsoX: 0.05,
      torsoY: 0,
      rightArmX: 0,
      leftArmX: 0,
      leftHipX: 0,
      rightHipX: 0,
      leftKneeX: 0,
      rightKneeX: 0,
    };
  }

  // 0.00 - 0.50s: run-up
  if (elapsedSec < 0.5) {
    const t = elapsedSec / 0.5;
    const stride = Math.sin(t * Math.PI * 4);
    return {
      zOffset: smoothLerp(0, 1.25, t),
      yOffset: Math.abs(stride) * 0.04,
      torsoX: smoothLerp(0.08, 0.2, t),
      torsoY: -stride * 0.08,
      rightArmX: -stride * 0.55 - 0.2,
      leftArmX: stride * 0.55 - 0.2,
      leftHipX: stride * 0.55,
      rightHipX: -stride * 0.55,
      leftKneeX: Math.max(0, -stride) * 0.75,
      rightKneeX: Math.max(0, stride) * 0.75,
    };
  }

  // 0.50 - 0.60s: side-on gather coil
  if (elapsedSec < 0.6) {
    const t = (elapsedSec - 0.5) / 0.1;
    return {
      zOffset: smoothLerp(1.25, 1.45, t),
      yOffset: Math.sin(t * Math.PI) * 0.06,
      torsoX: smoothLerp(0.2, 0.06, t),
      torsoY: smoothLerp(0, -0.48, t),
      rightArmX: smoothLerp(-0.5, -2.5, t),
      leftArmX: smoothLerp(0.3, -1.15, t),
      leftHipX: smoothLerp(0.2, -0.35, t),
      rightHipX: smoothLerp(-0.2, 0.3, t),
      leftKneeX: smoothLerp(0.2, 0.15, t),
      rightKneeX: smoothLerp(0.2, 0.4, t),
    };
  }

  // 0.60 - 0.65s: front-foot plant & overarm release uncoil
  if (elapsedSec < 0.65) {
    const t = (elapsedSec - 0.6) / 0.05;
    return {
      zOffset: smoothLerp(1.45, 1.6, t),
      yOffset: 0,
      torsoX: smoothLerp(0.06, 0.28, t),
      torsoY: smoothLerp(-0.48, 0.22, t),
      rightArmX: smoothLerp(-2.5, -Math.PI, t),
      leftArmX: smoothLerp(-1.15, 0.35, t),
      leftHipX: smoothLerp(-0.35, -0.55, t),
      rightHipX: smoothLerp(0.3, 0.45, t),
      leftKneeX: 0.2,
      rightKneeX: 0.3,
    };
  }

  // 0.65 - 1.30s: follow-through deceleration
  if (elapsedSec < 1.3) {
    const t = (elapsedSec - 0.65) / 0.65;
    return {
      zOffset: smoothLerp(1.6, 2.0, t),
      yOffset: Math.sin(t * Math.PI) * 0.02,
      torsoX: smoothLerp(0.28, 0.14, t),
      torsoY: smoothLerp(0.22, 0, t),
      rightArmX: smoothLerp(-Math.PI, 0.9, t),
      leftArmX: smoothLerp(0.35, 0.12, t),
      leftHipX: smoothLerp(-0.55, 0.28, t),
      rightHipX: smoothLerp(0.45, -0.35, t),
      leftKneeX: smoothLerp(0.2, 0.1, t),
      rightKneeX: smoothLerp(0.3, 0.2, t),
    };
  }

  // 1.30 - 2.20s: smooth walk back to mark
  const t = (elapsedSec - 1.3) / (DELIVERY_DURATION_SEC - 1.3);
  const walkStride = Math.sin(t * Math.PI * 2) * (1 - t);
  return {
    zOffset: smoothLerp(2.0, 0, t),
    yOffset: 0,
    torsoX: smoothLerp(0.14, 0.05, t),
    torsoY: 0,
    rightArmX: smoothLerp(0.9, 0, t),
    leftArmX: smoothLerp(0.12, 0, t),
    leftHipX: walkStride * 0.25,
    rightHipX: -walkStride * 0.25,
    leftKneeX: smoothLerp(0.1, 0, t),
    rightKneeX: smoothLerp(0.2, 0, t),
  };
}

export function sampleStrikerPose(
  shot: BatterShotKind,
  elapsedSec: number,
  contactAtSec = 1.15,
): StrikerPose {
  const base: StrikerPose = {
    zOffset: 0,
    torsoX: 0.14,
    torsoY: -0.32,
    rightArmX: -0.35,
    rightArmZ: 0,
    leftArmX: -0.35,
    leftHipX: -0.1,
    rightHipX: 0.1,
    leftKneeX: 0.16,
    rightKneeX: 0.16,
  };

  const backliftStart = Math.max(0.65, contactAtSec - 0.4);
  const swingStart = Math.max(0.75, contactAtSec - 0.1);
  const swingEnd = Math.min(1.65, contactAtSec + 0.12);

  if (elapsedSec <= 0 || elapsedSec >= DELIVERY_DURATION_SEC || elapsedSec < backliftStart) {
    return base;
  }

  const peakRightArmX =
    shot === 'loft' ? 1.32 : shot === 'drive' ? 0.84 : shot === 'pull_cut' ? 0.48 : shot === 'block' ? 0.2 : 0.5;
  const peakRightArmZ = shot === 'pull_cut' ? 0.65 : 0;
  const peakTorsoX =
    shot === 'loft' ? -0.06 : shot === 'drive' ? 0.26 : shot === 'block' ? 0.34 : 0.2;
  const peakTorsoY = shot === 'pull_cut' ? 0.72 : shot === 'drive' || shot === 'loft' ? 0.12 : -0.18;
  const peakZOffset = shot === 'pull_cut' || shot === 'neutral' ? 0.08 : 0.22;
  const peakLeftHipX = shot === 'drive' || shot === 'loft' ? -0.38 : -0.24;
  const peakLeftKneeX = shot === 'drive' || shot === 'loft' ? 0.42 : 0.26;

  // Backlift & weight transfer
  if (elapsedSec < swingStart) {
    const t = (elapsedSec - backliftStart) / Math.max(0.05, swingStart - backliftStart);
    return {
      zOffset: smoothLerp(0, peakZOffset * 0.55, t),
      torsoX: smoothLerp(0.14, 0.2, t),
      torsoY: smoothLerp(-0.32, -0.45, t),
      rightArmX: smoothLerp(-0.35, -1.25, t),
      rightArmZ: 0,
      leftArmX: smoothLerp(-0.35, -0.92, t),
      leftHipX: smoothLerp(-0.1, -0.24, t),
      rightHipX: smoothLerp(0.1, 0.18, t),
      leftKneeX: smoothLerp(0.16, 0.28, t),
      rightKneeX: smoothLerp(0.16, 0.2, t),
    };
  }

  // Swing / block timed to contactAtSec
  if (elapsedSec < swingEnd) {
    const t = (elapsedSec - swingStart) / Math.max(0.05, swingEnd - swingStart);
    return {
      zOffset: smoothLerp(peakZOffset * 0.55, peakZOffset, t),
      torsoX: smoothLerp(0.2, peakTorsoX, t),
      torsoY: smoothLerp(-0.45, peakTorsoY, t),
      rightArmX: smoothLerp(-1.25, peakRightArmX, t),
      rightArmZ: smoothLerp(0, peakRightArmZ, t),
      leftArmX: smoothLerp(-0.92, peakRightArmX * 0.72, t),
      leftHipX: smoothLerp(-0.24, peakLeftHipX, t),
      rightHipX: smoothLerp(0.18, 0.24, t),
      leftKneeX: smoothLerp(0.28, peakLeftKneeX, t),
      rightKneeX: 0.2,
    };
  }

  // Recovery to stance
  const t = (elapsedSec - swingEnd) / Math.max(0.1, DELIVERY_DURATION_SEC - swingEnd);
  return {
    zOffset: smoothLerp(peakZOffset, 0, t),
    torsoX: smoothLerp(peakTorsoX, 0.14, t),
    torsoY: smoothLerp(peakTorsoY, -0.32, t),
    rightArmX: smoothLerp(peakRightArmX, -0.35, t),
    rightArmZ: smoothLerp(peakRightArmZ, 0, t),
    leftArmX: smoothLerp(peakRightArmX * 0.72, -0.35, t),
    leftHipX: smoothLerp(peakLeftHipX, -0.1, t),
    rightHipX: smoothLerp(0.24, 0.1, t),
    leftKneeX: smoothLerp(peakLeftKneeX, 0.16, t),
    rightKneeX: smoothLerp(0.2, 0.16, t),
  };
}

export interface KeeperPose {
  readonly torsoX: number;
  readonly armX: number;
}

export function sampleKeeperPose(tl: DeliveryTimeline, elapsedSec: number): KeeperPose | null {
  if (tl.isFour || tl.isSix || tl.isCaught || elapsedSec < tl.contactAtSec || elapsedSec >= DELIVERY_DURATION_SEC) {
    return null;
  }
  const peakAt = tl.contactAtSec + 0.18;
  if (elapsedSec < peakAt) {
    const t = (elapsedSec - tl.contactAtSec) / 0.18;
    return {
      torsoX: smoothLerp(0.52, 0.26, t),
      armX: smoothLerp(-0.65, -1.15, t),
    };
  }
  const t = (elapsedSec - peakAt) / Math.max(0.1, DELIVERY_DURATION_SEC - peakAt);
  return {
    torsoX: smoothLerp(0.26, 0.52, t),
    armX: smoothLerp(-1.15, -0.65, t),
  };
}

export interface FielderActionPose {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly rotationY: number;
  readonly torsoX: number;
  readonly rightArmX: number;
  readonly leftArmX: number;
  readonly leftHipX: number;
  readonly rightHipX: number;
}

export function sampleFielderAction(
  tl: DeliveryTimeline,
  basePos: readonly [number, number, number],
  baseRotationY: number,
  elapsedSec: number,
): FielderActionPose | null {
  if (elapsedSec < tl.contactAtSec || elapsedSec >= DELIVERY_DURATION_SEC) {
    return null;
  }
  if (!tl.isCaught && (tl.runsRun <= 0 || tl.isFour || tl.isSix || tl.isWicket)) {
    return null;
  }

  const targetX = tl.outcomePos[0];
  const targetZ = tl.outcomePos[2];
  const moveStart = tl.contactAtSec;
  const gatherAt = 1.9;
  const faceTarget = Math.atan2(targetX - basePos[0], targetZ - basePos[2]);
  const facePitch = Math.atan2(0 - targetX, -10.1 - targetZ);

  if (elapsedSec < gatherAt) {
    const t = (elapsedSec - moveStart) / Math.max(0.1, gatherAt - moveStart);
    const stride = Math.sin(t * Math.PI * 3);
    const reach = tl.isCaught ? 0.92 : 0.85;
    return {
      x: lerp(basePos[0], basePos[0] + (targetX - basePos[0]) * reach, t),
      y: Math.abs(stride) * 0.03,
      z: lerp(basePos[2], basePos[2] + (targetZ - basePos[2]) * reach, t),
      rotationY: faceTarget,
      torsoX: tl.isCaught ? -0.05 : 0.28,
      rightArmX: tl.isCaught ? -2.2 : -0.45,
      leftArmX: tl.isCaught ? -2.2 : -0.45,
      leftHipX: stride * 0.45,
      rightHipX: -stride * 0.45,
    };
  }

  // 1.90 - 2.20s: throw back (or hold catch) & return toward mark
  const t = (elapsedSec - gatherAt) / (DELIVERY_DURATION_SEC - gatherAt);
  const reach = tl.isCaught ? 0.92 : 0.85;
  const peakX = basePos[0] + (targetX - basePos[0]) * reach;
  const peakZ = basePos[2] + (targetZ - basePos[2]) * reach;
  return {
    x: lerp(peakX, basePos[0], t),
    y: 0,
    z: lerp(peakZ, basePos[2], t),
    rotationY: t < 0.4 ? facePitch : baseRotationY,
    torsoX: lerp(tl.isCaught ? -0.05 : 0.22, 0.06, t),
    rightArmX: tl.isCaught ? lerp(-2.2, -0.3, t) : lerp(-2.1, 0.5, Math.min(1, t * 2)),
    leftArmX: tl.isCaught ? lerp(-2.2, -0.3, t) : 0,
    leftHipX: 0,
    rightHipX: 0,
  };
}

export interface RunnerPose {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly rotationY: number;
  readonly leftHipX: number;
  readonly rightHipX: number;
  readonly rightArmX: number;
  readonly leftArmX: number;
}

export function sampleRunnerPosition(
  tl: DeliveryTimeline,
  role: 'striker' | 'non_striker',
  basePos: readonly [number, number, number],
  elapsedSec: number,
): RunnerPose | null {
  if (tl.runsRun <= 0 || tl.isWicket || tl.isFour || tl.isSix) {
    return null;
  }
  const runStart = tl.contactAtSec + 0.1;
  if (elapsedSec < runStart || elapsedSec >= DELIVERY_DURATION_SEC) {
    return null;
  }
  const t = (elapsedSec - runStart) / Math.max(0.1, DELIVERY_DURATION_SEC - runStart);
  const totalPhase = t * tl.runsRun;
  const legIndex = Math.min(tl.runsRun - 1, Math.floor(totalPhase));
  const legT = totalPhase - legIndex;

  const strikerStartZ = -8.9;
  const nonStrikerStartZ = 8.9;
  const startZ = role === 'striker' ? strikerStartZ : nonStrikerStartZ;
  const endZ = role === 'striker' ? nonStrikerStartZ : strikerStartZ;
  const fromZ = legIndex % 2 === 0 ? startZ : endZ;
  const toZ = legIndex % 2 === 0 ? endZ : startZ;
  const z = lerp(fromZ, toZ, legT);
  const x = role === 'striker' ? -0.65 : 0.65;
  const stride = Math.sin(totalPhase * Math.PI * 3);
  return {
    x: lerp(basePos[0], x, Math.min(1, t * 4)),
    y: Math.abs(stride) * 0.03,
    z,
    rotationY: toZ > fromZ ? 0 : Math.PI,
    leftHipX: stride * 0.55,
    rightHipX: -stride * 0.55,
    rightArmX: -stride * 0.45 - 0.2,
    leftArmX: stride * 0.45 - 0.2,
  };
}

export interface PlaybackClockState {
  elapsedSec: number;
  active: boolean;
  paused: boolean;
  rate: 0.5 | 1;
}

export function advancePlaybackClock(state: PlaybackClockState, deltaSec: number): boolean {
  if (!state.active || state.paused) return false;
  const clampedDelta = Math.max(0, Math.min(0.1, deltaSec));
  state.elapsedSec = Math.min(DELIVERY_DURATION_SEC, state.elapsedSec + clampedDelta * state.rate);
  if (state.elapsedSec >= DELIVERY_DURATION_SEC) {
    state.active = false;
    return true;
  }
  return false;
}

export type CelebrationEvent = 'FOUR' | 'SIX' | 'WICKET';

export function resolveCelebrationEvent(
  ball: Pick<PublicBall, 'isWicket' | 'boundary'> | null | undefined,
): CelebrationEvent | null {
  if (!ball) return null;
  if (ball.isWicket) return 'WICKET';
  if (ball.boundary === 6) return 'SIX';
  if (ball.boundary === 4) return 'FOUR';
  return null;
}
