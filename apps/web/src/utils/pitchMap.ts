import type {
  BallTrackingData,
  DeliveryLength,
  PublicBall,
} from '../types/liveMatch';

export const PITCH_SVG_WIDTH = 640;
export const PITCH_SVG_HEIGHT = 600;

// Fixed symmetric landing-zone domain (metres).
// Lateral axis is intentionally enlarged relative to length so line variations
// around the stumps remain legible on mobile and desktop.
export const PITCH_X_MIN_METRES = -1.2;
export const PITCH_X_MAX_METRES = 1.2;
export const PITCH_Y_MIN_METRES = 0;
export const PITCH_Y_MAX_METRES = 11.4;

// SVG plot bounds inside the 640x600 canvas (leaving margins for length labels & bars).
export const PITCH_PLOT_LEFT = 92;
export const PITCH_PLOT_RIGHT = 484;
export const PITCH_PLOT_TOP = 44;
export const PITCH_PLOT_BOTTOM = 532;
export const PITCH_CENTER_X = (PITCH_PLOT_LEFT + PITCH_PLOT_RIGHT) / 2; // 288

export type PitchLengthFilter = 'all' | DeliveryLength;
export type PitchOutcomeFilter =
  | 'all'
  | 'dot'
  | 'scoring'
  | 'four'
  | 'six'
  | 'wicket'
  | 'extra';

export interface PitchLengthBand {
  readonly id: DeliveryLength;
  readonly label: string;
  readonly shortLabel: string;
  readonly rangeLabel: string;
  readonly minMetres: number;
  readonly maxMetres: number;
}

export const PITCH_LENGTH_BANDS: readonly PitchLengthBand[] = [
  { id: 'short', label: 'Short', shortLabel: 'Short', rangeLabel: '7.2–10.4 m', minMetres: 7.2, maxMetres: 10.4 },
  { id: 'good', label: 'Good', shortLabel: 'Good', rangeLabel: '4.2–7.2 m', minMetres: 4.2, maxMetres: 7.2 },
  { id: 'full', label: 'Full', shortLabel: 'Full', rangeLabel: '1.8–4.2 m', minMetres: 1.8, maxMetres: 4.2 },
  { id: 'yorker', label: 'Yorker', shortLabel: 'Yorker', rangeLabel: '0.4–1.8 m', minMetres: 0.4, maxMetres: 1.8 },
];

export interface PitchPoint {
  readonly x: number;
  readonly y: number;
}

export type PitchMarkerCategory = 'dot' | 'scoring' | 'four' | 'six' | 'wicket';

export interface PitchDeliveryPoint extends PitchPoint {
  readonly ball: PublicBall;
  readonly pitchX: number;
  readonly pitchY: number;
  readonly length: DeliveryLength;
  readonly speedKmh: number | null;
  readonly category: PitchMarkerCategory;
  readonly isExtra: boolean;
}

export interface PitchLengthSummary {
  readonly length: DeliveryLength;
  readonly label: string;
  readonly rangeLabel: string;
  readonly count: number;
  readonly runsConceded: number;
  readonly wickets: number;
}

export interface PitchDeliverySummary {
  readonly deliveries: number;
  readonly legalBalls: number;
  readonly dots: number;
  readonly wickets: number;
  readonly fours: number;
  readonly sixes: number;
  readonly extras: number;
  readonly runsConceded: number;
  readonly economy: number | null;
  readonly avgSpeedKmh: number | null;
  readonly fastestSpeedKmh: number | null;
}

export type PitchEmptyState =
  | 'no-deliveries'
  | 'no-filter-matches'
  | 'tracking-unavailable'
  | 'has-mapped-deliveries';

export function isValidPitchLength(value: unknown): value is DeliveryLength {
  return value === 'yorker' || value === 'full' || value === 'good' || value === 'short';
}

export function getPitchLengthLabel(length: DeliveryLength): string {
  switch (length) {
    case 'yorker':
      return 'Yorker';
    case 'full':
      return 'Full';
    case 'good':
      return 'Good';
    case 'short':
      return 'Short';
  }
}

export function getPitchPoint(pitchX: number, pitchY: number): PitchPoint | null {
  if (
    !Number.isFinite(pitchX) ||
    !Number.isFinite(pitchY) ||
    pitchX < PITCH_X_MIN_METRES ||
    pitchX > PITCH_X_MAX_METRES ||
    pitchY < PITCH_Y_MIN_METRES ||
    pitchY > PITCH_Y_MAX_METRES
  ) {
    return null;
  }

  const plotWidth = PITCH_PLOT_RIGHT - PITCH_PLOT_LEFT;
  const plotHeight = PITCH_PLOT_BOTTOM - PITCH_PLOT_TOP;
  const normX = (pitchX - PITCH_X_MIN_METRES) / (PITCH_X_MAX_METRES - PITCH_X_MIN_METRES);
  const normY = (pitchY - PITCH_Y_MIN_METRES) / (PITCH_Y_MAX_METRES - PITCH_Y_MIN_METRES);

  return {
    x: PITCH_PLOT_LEFT + normX * plotWidth,
    // pitchY=0 (stumps) is at the bottom; larger pitchY values sit progressively higher.
    y: PITCH_PLOT_BOTTOM - normY * plotHeight,
  };
}

export function getPitchBandBounds(minMetres: number, maxMetres: number): {
  readonly yTop: number;
  readonly yBottom: number;
  readonly height: number;
} {
  const bottom = getPitchPoint(0, minMetres)!;
  const top = getPitchPoint(0, maxMetres)!;
  return {
    yTop: top.y,
    yBottom: bottom.y,
    height: bottom.y - top.y,
  };
}

export function getValidSpeedKmh(tracking: BallTrackingData | null | undefined): number | null {
  if (!tracking || !Number.isFinite(tracking.speedKmh) || tracking.speedKmh <= 0) {
    return null;
  }
  return tracking.speedKmh;
}

export function isPitchDotDelivery(ball: PublicBall): boolean {
  // Dot = legal zero-team-run delivery (includes zero-run wickets such as bowled/caught/lbw).
  return ball.isLegal && ball.totalRuns === 0;
}

export function isPitchExtraDelivery(ball: PublicBall): boolean {
  return ball.extrasType !== null || ball.extras > 0;
}

export function getBowlerRunsConceded(ball: PublicBall): number {
  if (
    ball.extrasType === 'bye' ||
    ball.extrasType === 'leg_bye' ||
    ball.extrasType === 'penalty'
  ) {
    return 0;
  }
  return ball.totalRuns;
}

export function getPitchMarkerCategory(ball: PublicBall): PitchMarkerCategory {
  if (ball.isWicket) return 'wicket';
  if (ball.boundary === 6) return 'six';
  if (ball.boundary === 4) return 'four';
  if (isPitchDotDelivery(ball)) return 'dot';
  return 'scoring';
}

export function matchesPitchLength(ball: PublicBall, filter: PitchLengthFilter): boolean {
  if (filter === 'all') return true;
  return ball.tracking?.length === filter;
}

export function matchesPitchOutcome(ball: PublicBall, filter: PitchOutcomeFilter): boolean {
  switch (filter) {
    case 'all':
      return true;
    case 'dot':
      return isPitchDotDelivery(ball);
    case 'scoring':
      return ball.runsOffBat >= 1 && ball.runsOffBat <= 3 && ball.boundary === null;
    case 'four':
      return ball.boundary === 4;
    case 'six':
      return ball.boundary === 6;
    case 'wicket':
      return ball.isWicket;
    case 'extra':
      return isPitchExtraDelivery(ball);
  }
}

export function filterPitchDeliveries(
  balls: readonly PublicBall[],
  innings: 1 | 2,
  bowlerId: string | null,
  lengthFilter: PitchLengthFilter,
  outcomeFilter: PitchOutcomeFilter,
): PublicBall[] {
  return balls.filter(
    (ball) =>
      ball.innings === innings &&
      (bowlerId === null || ball.bowlerId === bowlerId) &&
      matchesPitchLength(ball, lengthFilter) &&
      matchesPitchOutcome(ball, outcomeFilter),
  );
}

export function isEligiblePitchDelivery(ball: PublicBall): boolean {
  const tracking = ball.tracking;
  if (!tracking || !isValidPitchLength(tracking.length)) return false;
  return getPitchPoint(tracking.pitchX, tracking.pitchY) !== null;
}

export function mapPitchDeliveries(balls: readonly PublicBall[]): PitchDeliveryPoint[] {
  const mapped: PitchDeliveryPoint[] = [];
  for (const ball of balls) {
    const tracking = ball.tracking;
    if (!tracking || !isValidPitchLength(tracking.length)) continue;
    const point = getPitchPoint(tracking.pitchX, tracking.pitchY);
    if (!point) continue;

    mapped.push({
      ...point,
      ball,
      pitchX: tracking.pitchX,
      pitchY: tracking.pitchY,
      length: tracking.length,
      speedKmh: getValidSpeedKmh(tracking),
      category: getPitchMarkerCategory(ball),
      isExtra: isPitchExtraDelivery(ball),
    });
  }
  return mapped;
}

export function summarizePitchDeliveries(balls: readonly PublicBall[]): PitchDeliverySummary {
  let legalBalls = 0;
  let dots = 0;
  let wickets = 0;
  let fours = 0;
  let sixes = 0;
  let extras = 0;
  let runsConceded = 0;
  let speedSum = 0;
  let speedCount = 0;
  let fastestSpeedKmh: number | null = null;

  for (const ball of balls) {
    if (ball.isLegal) legalBalls += 1;
    if (isPitchDotDelivery(ball)) dots += 1;
    if (ball.isWicket) wickets += 1;
    if (ball.boundary === 4) fours += 1;
    if (ball.boundary === 6) sixes += 1;
    if (isPitchExtraDelivery(ball)) extras += 1;
    runsConceded += getBowlerRunsConceded(ball);

    const speed = getValidSpeedKmh(ball.tracking);
    if (speed !== null) {
      speedSum += speed;
      speedCount += 1;
      fastestSpeedKmh = fastestSpeedKmh === null ? speed : Math.max(fastestSpeedKmh, speed);
    }
  }

  return {
    deliveries: balls.length,
    legalBalls,
    dots,
    wickets,
    fours,
    sixes,
    extras,
    runsConceded,
    economy: legalBalls > 0 ? (6 * runsConceded) / legalBalls : null,
    avgSpeedKmh: speedCount > 0 ? speedSum / speedCount : null,
    fastestSpeedKmh,
  };
}

export function summarizePitchLengths(balls: readonly PublicBall[]): PitchLengthSummary[] {
  const counts = new Map<DeliveryLength, { count: number; runs: number; wickets: number }>();
  for (const band of PITCH_LENGTH_BANDS) {
    counts.set(band.id, { count: 0, runs: 0, wickets: 0 });
  }

  for (const ball of balls) {
    const length = ball.tracking?.length;
    if (!isValidPitchLength(length)) continue;
    const entry = counts.get(length)!;
    entry.count += 1;
    entry.runs += getBowlerRunsConceded(ball);
    if (ball.isWicket) entry.wickets += 1;
  }

  return PITCH_LENGTH_BANDS.map((band) => {
    const entry = counts.get(band.id)!;
    return {
      length: band.id,
      label: band.label,
      rangeLabel: band.rangeLabel,
      count: entry.count,
      runsConceded: entry.runs,
      wickets: entry.wickets,
    };
  });
}

export function getDominantPitchLengths(summaries: readonly PitchLengthSummary[]): DeliveryLength[] {
  let maxCount = 0;
  for (const item of summaries) {
    if (item.count > maxCount) maxCount = item.count;
  }
  if (maxCount === 0) return [];
  return summaries.filter((item) => item.count === maxCount).map((item) => item.length);
}

export function getAdjacentPitchDelivery(
  points: readonly PitchDeliveryPoint[],
  currentSeq: number | null,
  delta: -1 | 1,
): PitchDeliveryPoint | null {
  if (points.length === 0) return null;
  if (currentSeq === null) {
    return delta < 0 ? (points.at(-2) ?? points.at(-1) ?? null) : (points.at(-1) ?? null);
  }
  const index = points.findIndex((item) => item.ball.seq === currentSeq);
  if (index === -1) return points.at(-1) ?? null;
  return points[index + delta] ?? null;
}

export function getPitchEmptyState(
  inningsDeliveryCount: number,
  filteredDeliveryCount: number,
  mappedDeliveryCount: number,
): PitchEmptyState {
  if (inningsDeliveryCount === 0) return 'no-deliveries';
  if (filteredDeliveryCount === 0) return 'no-filter-matches';
  if (mappedDeliveryCount === 0) return 'tracking-unavailable';
  return 'has-mapped-deliveries';
}

export function formatPitchLateralOffset(pitchX: number): string {
  if (!Number.isFinite(pitchX)) return '—';
  if (Math.abs(pitchX) < 0.005) return '0.00 m · Middle';
  const side = pitchX < 0 ? 'Leg' : 'Off';
  return `${Math.abs(pitchX).toFixed(2)} m · ${side}`;
}

export function getInningsBowlerIds(
  balls: readonly PublicBall[],
  innings: 1 | 2,
  scorecardInnings: { readonly bowlingScorecard: readonly { readonly playerId: string }[] } | undefined,
): string[] {
  const ids = new Set<string>([
    ...(scorecardInnings?.bowlingScorecard.map((bowler) => bowler.playerId) ?? []),
    ...balls.filter((ball) => ball.innings === innings).map((ball) => ball.bowlerId),
  ]);
  return [...ids];
}

export function isPitchScorecardCurrentForHistory(params: {
  readonly inningsCompleted: boolean;
  readonly historyComplete: boolean;
  readonly historyHighWaterSeq: number;
  readonly visibleSeq: number;
  readonly scorecardLatestSeq: number;
}): boolean {
  return (
    params.inningsCompleted ||
    (params.historyComplete &&
      params.historyHighWaterSeq <= params.scorecardLatestSeq &&
      params.visibleSeq <= params.scorecardLatestSeq)
  );
}
