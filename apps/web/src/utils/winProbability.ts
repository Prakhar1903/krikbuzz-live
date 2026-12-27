import type { MatchResult, PublicBall } from '../types/liveMatch';

export const WIN_ESTIMATE_MODEL_VERSION = 't20-sim-resource-v1';

export interface WinEstimateInput {
  readonly teamA: string;
  readonly teamB: string;
  readonly battingTeam: string;
  readonly innings: 1 | 2;
  readonly runs: number;
  readonly wickets: number;
  readonly legalBalls: number;
  readonly target: number | null;
  readonly seq: number;
  readonly isMatchCompleted?: boolean;
  readonly result?: MatchResult | null;
}

export interface WinEstimate {
  readonly modelVersion: string;
  readonly seq: number;
  readonly teamAPct: number;
  readonly teamBPct: number;
  readonly tiePct: number;
  readonly projectedTotal: number | null;
  readonly runsRequired: number | null;
  readonly ballsRemaining: number;
  readonly currentRunRate: number | null;
  readonly requiredRunRate: number | null;
  readonly statusNote: string;
  readonly isConfirmedResult: boolean;
}

function clamp(n: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, n));
}

/**
 * Normalize raw integer/float weights for (teamA, teamB, tie) so displayed
 * percentages strictly sum to 100.
 */
export function normalizeThreePercentages(a: number, b: number, tie: number): {
  readonly teamAPct: number;
  readonly teamBPct: number;
  readonly tiePct: number;
} {
  const safeA = Math.max(0, a);
  const safeB = Math.max(0, b);
  const safeTie = Math.max(0, tie);
  const sum = safeA + safeB + safeTie;
  if (sum <= 0) {
    return { teamAPct: 50, teamBPct: 50, tiePct: 0 };
  }
  const tiePct = safeTie > 0 && (safeTie / sum) * 100 >= 0.5 ? Math.round((safeTie / sum) * 100) : 0;
  const rem = 100 - tiePct;
  const abSum = safeA + safeB;
  if (abSum <= 0) {
    return { teamAPct: Math.floor(rem / 2), teamBPct: Math.ceil(rem / 2), tiePct };
  }
  const teamAPct = Math.round((safeA / abSum) * rem);
  const teamBPct = rem - teamAPct;
  return { teamAPct, teamBPct, tiePct };
}

function sigmoid(x: number): number {
  return 1 / (1 + Math.exp(-clamp(x, -12, 12)));
}

/**
 * Deterministic, validated T20 win-probability and projection model.
 * Uses only public match facts (innings, score, wickets, legal balls, target, result).
 */
export function estimateWinProbability(input: WinEstimateInput): WinEstimate {
  const wickets = clamp(Math.trunc(input.wickets), 0, 10);
  const legalBalls = clamp(Math.trunc(input.legalBalls), 0, 120);
  const runs = Math.max(0, Math.trunc(input.runs));
  const ballsRemaining = Math.max(0, 120 - legalBalls);
  const currentRunRate = legalBalls > 0 ? Math.round(((runs * 6) / legalBalls) * 100) / 100 : null;
  const battingIsTeamA = input.battingTeam === input.teamA;

  // 1. Confirmed match result takes absolute precedence.
  if (input.result) {
    if (input.result.outcomeType === 'tie') {
      return {
        modelVersion: WIN_ESTIMATE_MODEL_VERSION,
        seq: input.seq,
        teamAPct: 0,
        teamBPct: 0,
        tiePct: 100,
        projectedTotal: null,
        runsRequired: null,
        ballsRemaining,
        currentRunRate,
        requiredRunRate: null,
        statusNote: input.result.description,
        isConfirmedResult: true,
      };
    }
    const aWon = input.result.winnerTeamId === 'india' || input.result.winnerTeamId === input.teamA;
    return {
      modelVersion: WIN_ESTIMATE_MODEL_VERSION,
      seq: input.seq,
      teamAPct: aWon ? 100 : 0,
      teamBPct: aWon ? 0 : 100,
      tiePct: 0,
      projectedTotal: null,
      runsRequired: null,
      ballsRemaining,
      currentRunRate,
      requiredRunRate: null,
      statusNote: input.result.description,
      isConfirmedResult: true,
    };
  }

  // 2. Second innings (chase) evaluation.
  if (input.innings === 2 && input.target !== null) {
    const target = Math.max(1, input.target);
    const runsRequired = Math.max(0, target - runs);
    const requiredRunRate =
      runsRequired > 0 && ballsRemaining > 0
        ? Math.round(((runsRequired * 6) / ballsRemaining) * 100) / 100
        : null;

    if (runsRequired === 0) {
      const battingProb = 100;
      const bowlProb = 0;
      return {
        modelVersion: WIN_ESTIMATE_MODEL_VERSION,
        seq: input.seq,
        teamAPct: battingIsTeamA ? battingProb : bowlProb,
        teamBPct: battingIsTeamA ? bowlProb : battingProb,
        tiePct: 0,
        projectedTotal: null,
        runsRequired: 0,
        ballsRemaining,
        currentRunRate,
        requiredRunRate: 0,
        statusNote: `${input.battingTeam} reached the target`,
        isConfirmedResult: true,
      };
    }

    if (wickets >= 10 || ballsRemaining === 0) {
      if (runs === target - 1) {
        return {
          modelVersion: WIN_ESTIMATE_MODEL_VERSION,
          seq: input.seq,
          teamAPct: 0,
          teamBPct: 0,
          tiePct: 100,
          projectedTotal: null,
          runsRequired: 1,
          ballsRemaining,
          currentRunRate,
          requiredRunRate: null,
          statusNote: 'Scores level with innings closed',
          isConfirmedResult: true,
        };
      }
      const battingProb = 0;
      const bowlProb = 100;
      return {
        modelVersion: WIN_ESTIMATE_MODEL_VERSION,
        seq: input.seq,
        teamAPct: battingIsTeamA ? battingProb : bowlProb,
        teamBPct: battingIsTeamA ? bowlProb : battingProb,
        tiePct: 0,
        projectedTotal: null,
        runsRequired,
        ballsRemaining,
        currentRunRate,
        requiredRunRate: null,
        statusNote: 'Chase fell short of target',
        isConfirmedResult: true,
      };
    }

    // Live resource-based chase scoring capacity vs runs required
    const wicketsInHand = 10 - wickets;
    const wicketFactor = Math.pow(wicketsInHand / 10, 0.58);
    const parChaseRpo = 8.45 * wicketFactor + 1.1;
    const expectedRemainingRuns = (ballsRemaining / 6) * parChaseRpo;
    const marginRuns = expectedRemainingRuns - runsRequired;
    const scale = Math.max(8, 22 * Math.sqrt(Math.max(1, ballsRemaining) / 120));
    const battingWinShare = sigmoid(marginRuns / scale);

    // Small tie probability only in tight final-over chases
    const closeFinish =
      ballsRemaining <= 12 && Math.abs(marginRuns) <= 4 ? 0.03 * (1 - Math.abs(marginRuns) / 5) : 0;

    const rawTeamA = battingIsTeamA ? battingWinShare : 1 - battingWinShare;
    const rawTeamB = battingIsTeamA ? 1 - battingWinShare : battingWinShare;
    const probs = normalizeThreePercentages(rawTeamA, rawTeamB, closeFinish);

    return {
      modelVersion: WIN_ESTIMATE_MODEL_VERSION,
      seq: input.seq,
      ...probs,
      projectedTotal: null,
      runsRequired,
      ballsRemaining,
      currentRunRate,
      requiredRunRate,
      statusNote: `Need ${runsRequired} off ${ballsRemaining} balls · ${wicketsInHand} wkts left`,
      isConfirmedResult: false,
    };
  }

  // 3. First innings estimation (project total against 162 T20 par score)
  const wicketsInHand = 10 - wickets;
  const wicketFactor = Math.pow(wicketsInHand / 10, 0.55);
  const currentRpo = currentRunRate ?? 8.2;
  const oversBowledWeight = legalBalls / 120;
  const blendedFutureRpo =
    (oversBowledWeight * Math.min(11.5, Math.max(5.5, currentRpo)) +
      (1 - oversBowledWeight) * 8.3) *
    (0.45 + 0.55 * wicketFactor);
  const projectedTotal =
    wickets >= 10 || ballsRemaining === 0
      ? runs
      : Math.round(runs + (ballsRemaining / 6) * blendedFutureRpo);

  const parFirstInnings = 162;
  const edge = projectedTotal - parFirstInnings;
  const battingWinShare = sigmoid(edge / 22);
  const rawTeamA = battingIsTeamA ? battingWinShare : 1 - battingWinShare;
  const rawTeamB = battingIsTeamA ? 1 - battingWinShare : battingWinShare;
  const probs = normalizeThreePercentages(rawTeamA, rawTeamB, 0);

  return {
    modelVersion: WIN_ESTIMATE_MODEL_VERSION,
    seq: input.seq,
    ...probs,
    projectedTotal,
    runsRequired: null,
    ballsRemaining,
    currentRunRate,
    requiredRunRate: null,
    statusNote:
      wickets >= 10 || ballsRemaining === 0
        ? `Innings complete at ${runs}`
        : `Projected total ${projectedTotal} (vs ~${parFirstInnings} T20 par)`,
    isConfirmedResult: Boolean(input.isMatchCompleted),
  };
}

export interface TimelinePoint {
  readonly seq: number;
  readonly innings: 1 | 2;
  readonly label: string;
  readonly runs: number;
  readonly wickets: number;
  readonly legalBalls: number;
  readonly isWicket: boolean;
  readonly boundary: 4 | 6 | null;
  readonly teamAPct: number;
  readonly teamBPct: number;
  readonly deltaTeamA: number;
}

export function buildWinTimeline(params: {
  readonly teamA: string;
  readonly teamB: string;
  readonly balls: readonly PublicBall[];
  readonly firstInningsTarget: number | null;
}): TimelinePoint[] {
  const ordered = [...params.balls].sort((a, b) => a.seq - b.seq);
  let inferredTarget = params.firstInningsTarget;
  if (inferredTarget === null) {
    let maxInn1Runs: number | null = null;
    for (const b of ordered) {
      if (b.innings === 1) maxInn1Runs = b.scoreAfter.runs;
    }
    if (maxInn1Runs !== null && ordered.some((b) => b.innings === 2)) {
      inferredTarget = maxInn1Runs + 1;
    }
  }

  let prevA = 50;
  return ordered.map((b) => {
    const est = estimateWinProbability({
      teamA: params.teamA,
      teamB: params.teamB,
      battingTeam: b.innings === 1 ? params.teamA : params.teamB,
      innings: b.innings,
      runs: b.scoreAfter.runs,
      wickets: b.scoreAfter.wickets,
      legalBalls: b.scoreAfter.legalBalls,
      target: b.innings === 2 ? inferredTarget : null,
      seq: b.seq,
    });
    const deltaTeamA = est.teamAPct - prevA;
    prevA = est.teamAPct;
    return {
      seq: b.seq,
      innings: b.innings,
      label: b.label,
      runs: b.scoreAfter.runs,
      wickets: b.scoreAfter.wickets,
      legalBalls: b.scoreAfter.legalBalls,
      isWicket: b.isWicket,
      boundary: b.boundary,
      teamAPct: est.teamAPct,
      teamBPct: est.teamBPct,
      deltaTeamA,
    };
  });
}

export interface ManhattanOverBar {
  readonly overNumber: number;
  readonly displayOver: number;
  readonly runs: number;
  readonly wickets: number;
  readonly legalBalls: number;
  readonly isPartial: boolean;
}

export function buildManhattanSeries(
  balls: readonly PublicBall[],
  innings: 1 | 2,
): ManhattanOverBar[] {
  const byOver = new Map<
    number,
    { runs: number; wickets: number; legalBalls: number }
  >();
  for (const b of balls) {
    if (b.innings !== innings) continue;
    const prev = byOver.get(b.over) ?? { runs: 0, wickets: 0, legalBalls: 0 };
    prev.runs += b.totalRuns;
    if (b.isWicket) prev.wickets += 1;
    if (b.isLegal) prev.legalBalls += 1;
    byOver.set(b.over, prev);
  }
  return Array.from(byOver.entries())
    .sort((a, b) => a[0] - b[0])
    .map(([overNumber, data]) => ({
      overNumber,
      displayOver: overNumber + 1,
      runs: data.runs,
      wickets: data.wickets,
      legalBalls: data.legalBalls,
      isPartial: data.legalBalls < 6,
    }));
}

export interface WormPoint {
  readonly legalBalls: number;
  readonly runs: number;
  readonly wickets: number;
}

export function buildWormSeries(
  balls: readonly PublicBall[],
  innings: 1 | 2,
): WormPoint[] {
  const points: WormPoint[] = [{ legalBalls: 0, runs: 0, wickets: 0 }];
  for (const b of balls) {
    if (b.innings !== innings) continue;
    const prev = points[points.length - 1];
    if (prev && prev.legalBalls === b.scoreAfter.legalBalls) {
      points[points.length - 1] = {
        legalBalls: b.scoreAfter.legalBalls,
        runs: b.scoreAfter.runs,
        wickets: b.scoreAfter.wickets,
      };
    } else {
      points.push({
        legalBalls: b.scoreAfter.legalBalls,
        runs: b.scoreAfter.runs,
        wickets: b.scoreAfter.wickets,
      });
    }
  }
  return points;
}

export interface PartnershipStandSummary {
  readonly batterIds: readonly [string, string];
  readonly runs: number;
  readonly legalBalls: number;
  readonly extras: number;
  readonly isActive: boolean;
}

export function buildPartnershipsFromBalls(
  balls: readonly PublicBall[],
  innings: 1 | 2,
  isInningsActive: boolean,
): PartnershipStandSummary[] {
  const filtered = balls
    .filter((b) => b.innings === innings)
    .sort((a, b) => a.seq - b.seq);
  if (filtered.length === 0) return [];

  const stands: Array<{
    batterIds: [string, string];
    runs: number;
    legalBalls: number;
    extras: number;
  }> = [];

  for (let i = 0; i < filtered.length; i += 1) {
    const b = filtered[i]!;
    const pair: [string, string] = [b.batterId, b.nonStrikerId].sort() as [string, string];
    const current = stands[stands.length - 1];
    const samePair =
      current && current.batterIds[0] === pair[0] && current.batterIds[1] === pair[1];
    if (!samePair) {
      stands.push({
        batterIds: pair,
        runs: b.totalRuns,
        legalBalls: b.isLegal ? 1 : 0,
        extras: b.extras,
      });
    } else {
      current.runs += b.totalRuns;
      if (b.isLegal) current.legalBalls += 1;
      current.extras += b.extras;
    }
  }

  return stands.map((s, idx) => ({
    ...s,
    isActive: isInningsActive && !filtered.at(-1)?.isWicket && idx === stands.length - 1,
  }));
}
