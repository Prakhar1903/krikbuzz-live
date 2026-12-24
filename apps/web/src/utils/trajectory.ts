import type { PublicBall } from '../types/liveMatch';
import { isEligiblePitchDelivery } from './pitchMap';

export const CRICKET_PITCH_LENGTH_METRES = 20.12;
export const CRICKET_PITCH_WIDTH_METRES = 3.05;
export const TRAJECTORY_SAMPLE_COUNT = 24;
const BATTER_PLANE = 0.6;

export interface WorldPoint {
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

export interface TrajectoryGeometry {
  readonly release: WorldPoint;
  readonly landing: WorldPoint;
  readonly flight: readonly WorldPoint[];
  readonly postBounce: readonly WorldPoint[];
}

export interface CameraState {
  readonly azimuth: number;
  readonly elevation: number;
  readonly zoom: number;
}

export interface ScreenPoint {
  readonly x: number;
  readonly y: number;
}

export const DEFAULT_TRAJECTORY_CAMERA: CameraState = {
  azimuth: 0.35,
  elevation: 0.48,
  zoom: 1,
};

const RELEASE_HEIGHT_METRES = 1.8;
const ILLUSTRATIVE_ARC_LIFT_METRES = 1;


function isFiniteWorldPoint(point: WorldPoint): boolean {
  return Number.isFinite(point.x) && Number.isFinite(point.y) && Number.isFinite(point.z);
}

export function buildTrajectory(ball: PublicBall): TrajectoryGeometry | null {
  const tracking = ball.tracking;
  if (!tracking || !isEligiblePitchDelivery(ball)) return null;

  const release: WorldPoint = {
    x: 0,
    y: CRICKET_PITCH_LENGTH_METRES,
    z: RELEASE_HEIGHT_METRES,
  };
  const landing: WorldPoint = { x: tracking.pitchX, y: tracking.pitchY, z: 0 };
  const flight = Array.from({ length: TRAJECTORY_SAMPLE_COUNT + 1 }, (_, index) => {
    const t = index / TRAJECTORY_SAMPLE_COUNT;
    return {
      x: release.x + (landing.x - release.x) * t,
      y: release.y + (landing.y - release.y) * t,
      z: RELEASE_HEIGHT_METRES * (1 - t) + ILLUSTRATIVE_ARC_LIFT_METRES * 4 * t * (1 - t),
    };
  });
  // Stop near the batter, or closer to the stumps for a very late yorker.
  // Continue the incoming line. Longer lengths leave more distance to rise.
  const travel = landing.y - Math.min(BATTER_PLANE, landing.y * 0.5);
  const slope = landing.x / (release.y - landing.y);
  const postBounce = Array.from({ length: 17 }, (_, index) => {
    const distance = travel * (index / 16);
    return {
      x: landing.x + slope * distance,
      y: landing.y - distance,
      // Illustrative parabolic rebound in metres, with gravity reducing the rise.
      z: distance * (0.16 + 0.005 * landing.y - 0.004 * distance),
    };
  });

  if (
    flight.some((point) => !isFiniteWorldPoint(point)) ||
    postBounce.some((point) => !isFiniteWorldPoint(point))
  ) {
    return null;
  }

  return { release, landing, flight, postBounce };
}

function dot(a: WorldPoint, b: WorldPoint): number {
  return a.x * b.x + a.y * b.y + a.z * b.z;
}

function subtract(a: WorldPoint, b: WorldPoint): WorldPoint {
  return { x: a.x - b.x, y: a.y - b.y, z: a.z - b.z };
}

function cross(a: WorldPoint, b: WorldPoint): WorldPoint {
  return {
    x: a.y * b.z - a.z * b.y,
    y: a.z * b.x - a.x * b.z,
    z: a.x * b.y - a.y * b.x,
  };
}

function normalize(vector: WorldPoint): WorldPoint | null {
  const length = Math.hypot(vector.x, vector.y, vector.z);
  if (!Number.isFinite(length) || length < 1e-8) return null;
  return { x: vector.x / length, y: vector.y / length, z: vector.z / length };
}

export function clampCamera(camera: CameraState): CameraState {
  return {
    azimuth: Math.max(-0.65, Math.min(0.65, camera.azimuth)),
    elevation: Math.max(0.22, Math.min(0.72, camera.elevation)),
    zoom: Math.max(0.8, Math.min(1.3, camera.zoom)),
  };
}

export function projectWorldPoint(
  point: WorldPoint,
  cameraInput: CameraState,
  width: number,
  height: number,
): ScreenPoint | null {
  if (
    !isFiniteWorldPoint(point) ||
    !Number.isFinite(width) ||
    !Number.isFinite(height) ||
    width <= 0 ||
    height <= 0
  ) {
    return null;
  }

  const camera = clampCamera(cameraInput);
  const target: WorldPoint = { x: 0, y: 7, z: 0.3 };
  const distance = 24 / camera.zoom;
  const horizontalDistance = distance * Math.cos(camera.elevation);
  const cameraPosition: WorldPoint = {
    x: Math.sin(camera.azimuth) * horizontalDistance,
    y: target.y - Math.cos(camera.azimuth) * horizontalDistance,
    z: target.z + distance * Math.sin(camera.elevation),
  };
  const forward = normalize(subtract(target, cameraPosition));
  if (!forward) return null;
  const right = normalize(cross(forward, { x: 0, y: 0, z: 1 }));
  if (!right) return null;
  const up = normalize(cross(right, forward));
  if (!up) return null;

  const relative = subtract(point, cameraPosition);
  const depth = dot(relative, forward);
  if (!Number.isFinite(depth) || depth <= 0.1) return null;

  const focalLength = 800;
  const horizontal = (dot(relative, right) * focalLength) / depth;
  const vertical = (dot(relative, up) * focalLength) / depth;
  const projected = { x: width / 2 + horizontal, y: height * 0.54 - vertical };
  return Number.isFinite(projected.x) && Number.isFinite(projected.y) ? projected : null;
}

// Assume 20% horizontal speed loss at impact. Reserve at least 12% of
// playback for the shortest rebounds so even yorkers remain readable.
export function bounceOffset(geometry: TrajectoryGeometry): number {
  const before = geometry.release.y - geometry.landing.y;
  const after = geometry.landing.y - geometry.postBounce.at(-1)!.y;
  return Math.min(0.88, before / (before + after / 0.8));
}

export function projectTrajectoryPoint(geometry: TrajectoryGeometry, progress: number): WorldPoint {
  const normalized = Math.max(0, Math.min(1, progress));
  const flightProgress = bounceOffset(geometry);
  if (normalized === 0) return geometry.release;
  if (normalized === flightProgress) return geometry.landing;
  if (normalized === 1) return geometry.postBounce.at(-1)!;
  if (normalized <= flightProgress) {
    const position = (normalized / flightProgress) * (geometry.flight.length - 1);
    const lower = Math.floor(position);
    const upper = Math.min(geometry.flight.length - 1, lower + 1);
    const fraction = position - lower;
    const a = geometry.flight[lower]!;
    const b = geometry.flight[upper]!;
    return {
      x: a.x + (b.x - a.x) * fraction,
      y: a.y + (b.y - a.y) * fraction,
      z: a.z + (b.z - a.z) * fraction,
    };
  }

  const postBounceProgress = (normalized - flightProgress) / (1 - flightProgress);
  const position = postBounceProgress * (geometry.postBounce.length - 1);
  const lower = Math.floor(position);
  const upper = Math.min(geometry.postBounce.length - 1, lower + 1);
  const fraction = position - lower;
  const a = geometry.postBounce[lower]!;
  const b = geometry.postBounce[upper]!;
  return {
    x: a.x + (b.x - a.x) * fraction,
    y: a.y + (b.y - a.y) * fraction,
    z: a.z + (b.z - a.z) * fraction,
  };
}

export interface LiveTrajectoryCursor {
  readonly cycleId: string | null;
  readonly seq: number | null;
  readonly initialized: boolean;
}

export interface LiveTrajectoryObservation {
  readonly cursor: LiveTrajectoryCursor;
  readonly isNew: boolean;
}

export function shouldAutoPlayTrajectory({
  isFollowing,
  isVisible,
  pageVisible,
  reducedMotion,
  staticView,
  motionAvailable,
  hasGeometry,
}: {
  readonly isFollowing: boolean;
  readonly isVisible: boolean;
  readonly pageVisible: boolean;
  readonly reducedMotion: boolean;
  readonly staticView: boolean;
  readonly motionAvailable: boolean;
  readonly hasGeometry: boolean;
}): boolean {
  return (
    isFollowing &&
    isVisible &&
    pageVisible &&
    !reducedMotion &&
    !staticView &&
    motionAvailable &&
    hasGeometry
  );
}

export function observeLiveTrajectorySequence(
  cursor: LiveTrajectoryCursor,
  cycleId: string | null,
  seq: number | null,
): LiveTrajectoryObservation {
  if (!cursor.initialized || cursor.cycleId !== cycleId) {
    return {
      cursor: { cycleId, seq, initialized: true },
      isNew: false,
    };
  }
  if (seq === null || (cursor.seq !== null && seq <= cursor.seq)) {
    return { cursor, isNew: false };
  }
  return {
    cursor: { cycleId, seq, initialized: true },
    isNew: true,
  };
}
