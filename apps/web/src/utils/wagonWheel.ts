import type { CycleBallsPageResponse, PublicBall } from '../types/liveMatch';

export const MAX_TRACKED_DISTANCE_METRES = 96;
export const BOUNDARY_DISTANCE_METRES = 68;
export const WAGON_ROPE_RADIUS = 224;
export const WAGON_MAX_RADIUS = 252;
export const WAGON_CENTER_X = 320;
export const WAGON_CENTER_Y = 300;

export type WagonDirection = 'Straight' | 'Off side' | 'Behind' | 'Leg side';
export type WagonResultFilter =
  | 'all'
  | 'singles'
  | 'twos_threes'
  | 'fours'
  | 'sixes'
  | 'boundaries';

export interface WagonPoint {
  readonly x: number;
  readonly y: number;
}

export interface WagonShot extends WagonPoint {
  readonly ball: PublicBall;
  readonly angle: number;
  readonly distance: number;
  readonly direction: WagonDirection;
  readonly category: 'single' | 'running' | 'four' | 'six' | 'other';
}

export interface WagonDirectionSummary {
  readonly direction: WagonDirection;
  readonly runs: number;
  readonly shots: number;
}

export interface WagonDeliverySummary {
  readonly runsOffBat: number;
  readonly scoringShots: number;
  readonly fours: number;
  readonly sixes: number;
}

export type WagonEmptyState =
  | 'no-scoring-deliveries'
  | 'no-filter-matches'
  | 'tracking-unavailable'
  | 'has-mapped-shots';

export interface CycleHistoryLoad {
  readonly balls: readonly PublicBall[];
  readonly firstSeq: number | null;
  readonly highWaterSeq: number;
  readonly complete: boolean;
  readonly error: string | null;
}

export type CycleBallPageFetcher = (
  matchId: string,
  cycleId: string,
  options: {
    readonly since: number;
    readonly through?: number;
    readonly limit: number;
    readonly signal: AbortSignal;
  },
) => Promise<CycleBallsPageResponse>;

const DIRECTIONS: readonly WagonDirection[] = [
  'Straight',
  'Off side',
  'Behind',
  'Leg side',
];

export function getWagonPoint(
  angleDegrees: number,
  distanceMetres: number,
  centerX = WAGON_CENTER_X,
  centerY = WAGON_CENTER_Y,
): WagonPoint | null {
  if (
    !Number.isFinite(angleDegrees) ||
    angleDegrees < 0 ||
    angleDegrees >= 360 ||
    !Number.isFinite(distanceMetres) ||
    distanceMetres < 0 ||
    distanceMetres > MAX_TRACKED_DISTANCE_METRES
  ) {
    return null;
  }

  const radius =
    distanceMetres <= BOUNDARY_DISTANCE_METRES
      ? (distanceMetres / BOUNDARY_DISTANCE_METRES) * WAGON_ROPE_RADIUS
      : WAGON_ROPE_RADIUS +
        ((distanceMetres - BOUNDARY_DISTANCE_METRES) /
          (MAX_TRACKED_DISTANCE_METRES - BOUNDARY_DISTANCE_METRES)) *
          (WAGON_MAX_RADIUS - WAGON_ROPE_RADIUS);
  const radians = (angleDegrees * Math.PI) / 180;
  return {
    x: centerX + radius * Math.sin(radians),
    y: centerY - radius * Math.cos(radians),
  };
}

export function getWagonDirection(angleDegrees: number): WagonDirection | null {
  if (!Number.isFinite(angleDegrees) || angleDegrees < 0 || angleDegrees >= 360) {
    return null;
  }
  if (angleDegrees >= 315 || angleDegrees < 45) return 'Straight';
  if (angleDegrees < 135) return 'Off side';
  if (angleDegrees < 225) return 'Behind';
  return 'Leg side';
}

export function isScoringDelivery(ball: PublicBall): boolean {
  return Number.isFinite(ball.runsOffBat) && ball.runsOffBat > 0;
}

export function getShotCategory(ball: PublicBall): WagonShot['category'] {
  if (ball.boundary === 4) return 'four';
  if (ball.boundary === 6) return 'six';
  if (ball.runsOffBat === 1) return 'single';
  if (ball.runsOffBat === 2 || ball.runsOffBat === 3) return 'running';
  return 'other';
}

export function isEligibleWagonShot(ball: PublicBall): boolean {
  const angle = ball.tracking?.shotAngle;
  const distance = ball.tracking?.distance;
  return (
    isScoringDelivery(ball) &&
    angle !== null &&
    angle !== undefined &&
    distance !== null &&
    distance !== undefined &&
    getWagonPoint(angle, distance) !== null &&
    getWagonDirection(angle) !== null
  );
}

export function mapWagonShots(balls: readonly PublicBall[]): WagonShot[] {
  const shots: WagonShot[] = [];
  for (const ball of balls) {
    if (!isScoringDelivery(ball) || !ball.tracking) continue;
    const angle = ball.tracking.shotAngle;
    const distance = ball.tracking.distance;
    if (angle === null || distance === null) continue;
    const point = getWagonPoint(angle, distance);
    const direction = getWagonDirection(angle);
    if (!point || !direction) continue;
    shots.push({
      ...point,
      ball,
      angle,
      distance,
      direction,
      category: getShotCategory(ball),
    });
  }
  return shots;
}

export function filterWagonDeliveries(
  balls: readonly PublicBall[],
  innings: 1 | 2,
  batterId: string | null,
  result: WagonResultFilter,
): PublicBall[] {
  return balls.filter((ball) => {
    if (ball.innings !== innings || !isScoringDelivery(ball)) return false;
    if (batterId !== null && ball.batterId !== batterId) return false;
    switch (result) {
      case 'singles':
        return ball.runsOffBat === 1 && ball.boundary === null;
      case 'twos_threes':
        return (ball.runsOffBat === 2 || ball.runsOffBat === 3) && ball.boundary === null;
      case 'fours':
        return ball.boundary === 4;
      case 'sixes':
        return ball.boundary === 6;
      case 'boundaries':
        return ball.boundary === 4 || ball.boundary === 6;
      case 'all':
        return true;
    }
  });
}

export function summarizeWagonDeliveries(
  deliveries: readonly PublicBall[],
): WagonDeliverySummary {
  return {
    runsOffBat: deliveries.reduce((sum, ball) => sum + ball.runsOffBat, 0),
    scoringShots: deliveries.length,
    fours: deliveries.filter((ball) => ball.boundary === 4).length,
    sixes: deliveries.filter((ball) => ball.boundary === 6).length,
  };
}

export function getAdjacentWagonShot(
  shots: readonly WagonShot[],
  selectedSeq: number | null,
  direction: -1 | 1,
): WagonShot | null {
  if (selectedSeq === null) return null;
  const index = shots.findIndex((shot) => shot.ball.seq === selectedSeq);
  if (index < 0) return null;
  return shots[index + direction] ?? null;
}

export function getWagonEmptyState(
  inningScoringDeliveries: number,
  filteredScoringDeliveries: number,
  mappedShots: number,
): WagonEmptyState {
  if (inningScoringDeliveries === 0) return 'no-scoring-deliveries';
  if (filteredScoringDeliveries === 0) return 'no-filter-matches';
  if (mappedShots === 0) return 'tracking-unavailable';
  return 'has-mapped-shots';
}

export function summarizeWagonShots(shots: readonly WagonShot[]): WagonDirectionSummary[] {
  return DIRECTIONS.map((direction) => {
    const inDirection = shots.filter((shot) => shot.direction === direction);
    return {
      direction,
      runs: inDirection.reduce((total, shot) => total + shot.ball.runsOffBat, 0),
      shots: inDirection.length,
    };
  });
}

export function getMostProductiveDirections(
  summaries: readonly WagonDirectionSummary[],
): readonly WagonDirection[] {
  const positive = summaries.filter((summary) => summary.shots > 0);
  if (positive.length === 0) return [];
  const maximum = Math.max(...positive.map((summary) => summary.runs));
  return positive.filter((summary) => summary.runs === maximum).map((summary) => summary.direction);
}

export function isCycleHistoryContiguous(
  balls: readonly PublicBall[],
  firstSeq: number | null,
  throughSeq: number,
): boolean {
  if (!Number.isSafeInteger(throughSeq) || throughSeq < 0) return false;
  if (firstSeq === null) return throughSeq === 0 && balls.length === 0;
  if (!Number.isSafeInteger(firstSeq) || firstSeq < 1 || firstSeq > throughSeq) return false;
  const ordered = [...balls].sort((a, b) => a.seq - b.seq);
  if (ordered.length !== throughSeq - firstSeq + 1) return false;
  return ordered.every((ball, index) => ball.seq === firstSeq + index);
}

export function mergeCycleBalls(
  existing: readonly PublicBall[],
  incoming: readonly PublicBall[],
  matchId: string,
  cycleId: string,
): PublicBall[] {
  const bySequence = new Map<string, PublicBall>();
  for (const ball of [...existing, ...incoming]) {
    if (ball.matchId !== matchId || ball.cycleId !== cycleId) continue;
    const key = `${ball.matchId}:${ball.cycleId}:${ball.seq}`;
    if (!bySequence.has(key)) bySequence.set(key, ball);
  }
  return [...bySequence.values()].sort((a, b) => a.seq - b.seq);
}

export async function loadCycleBallPages(
  fetchPage: CycleBallPageFetcher,
  params: {
    readonly matchId: string;
    readonly cycleId: string;
    readonly since?: number;
    readonly pageSize?: number;
    readonly signal: AbortSignal;
  },
): Promise<CycleHistoryLoad> {
  const since = params.since ?? 0;
  const pageSize = params.pageSize ?? 200;
  const balls: PublicBall[] = [];
  let firstSeq: number | null = null;
  let highWaterSeq = since;
  let cursor = since;
  let snapshotThrough: number | undefined;
  let initialized = false;

  try {
    while (true) {
      if (params.signal.aborted) {
        throw new DOMException('Cycle history request was cancelled.', 'AbortError');
      }
      const page = await fetchPage(params.matchId, params.cycleId, {
        since: cursor,
        ...(snapshotThrough === undefined ? {} : { through: snapshotThrough }),
        limit: pageSize,
        signal: params.signal,
      });
      if (
        page.matchId !== params.matchId ||
        page.cycleId !== params.cycleId ||
        !Number.isSafeInteger(page.highWaterSeq) ||
        page.highWaterSeq < cursor ||
        (page.firstSeq === null && page.highWaterSeq !== 0) ||
        (page.firstSeq !== null &&
          (!Number.isSafeInteger(page.firstSeq) ||
            page.firstSeq < 1 ||
            page.firstSeq > page.highWaterSeq))
      ) {
        throw new Error('Cycle history returned invalid match, cycle, or sequence metadata.');
      }

      if (!initialized) {
        firstSeq = page.firstSeq;
        highWaterSeq = page.highWaterSeq;
        snapshotThrough = page.highWaterSeq;
        initialized = true;
      } else if (page.firstSeq !== firstSeq || page.highWaterSeq !== snapshotThrough) {
        throw new Error('Cycle history snapshot changed while its pages were loading.');
      }

      let previousSeq = cursor;
      for (const ball of page.balls) {
        if (
          ball.matchId !== params.matchId ||
          ball.cycleId !== params.cycleId ||
          !Number.isSafeInteger(ball.seq) ||
          firstSeq === null ||
          ball.seq < firstSeq ||
          ball.seq <= previousSeq ||
          ball.seq > highWaterSeq
        ) {
          throw new Error('Cycle history page contained an out-of-range or unordered delivery.');
        }
        balls.push(ball);
        previousSeq = ball.seq;
      }

      if (!page.pagination.hasMore) break;
      if (
        page.balls.length === 0 ||
        page.pagination.nextSince <= cursor ||
        page.pagination.nextSince !== page.balls[page.balls.length - 1]!.seq
      ) {
        throw new Error('Cycle history pagination did not advance.');
      }
      cursor = page.pagination.nextSince;
    }
  } catch (error) {
    if (params.signal.aborted) throw error;
    return {
      balls,
      firstSeq,
      highWaterSeq,
      complete: false,
      error: error instanceof Error ? error.message : 'Cycle history could not be verified.',
    };
  }

  const rangeStart = firstSeq === null ? highWaterSeq + 1 : Math.max(firstSeq, since + 1);
  const requestedRangeComplete =
    firstSeq === null
      ? highWaterSeq === 0
      : highWaterSeq < rangeStart ||
        balls.length === highWaterSeq - Math.max(since, firstSeq - 1);
  const complete =
    requestedRangeComplete &&
    (since > 0 || isCycleHistoryContiguous(balls, firstSeq, highWaterSeq));
  return {
    balls,
    firstSeq,
    highWaterSeq,
    complete,
    error: complete ? null : 'Cycle history has missing delivery sequences.',
  };
}

