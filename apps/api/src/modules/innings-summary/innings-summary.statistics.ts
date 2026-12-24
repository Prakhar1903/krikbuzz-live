import { MAX_LEGAL_BALLS, MAX_WICKETS } from '../cricket/constants.js';
import { formatOvers } from '../cricket/statistics.js';
import { getPlayer } from '../cricket/teams.js';
import type {
  CompletedInningsSummary,
  InningsEndReason,
  InningsPhase,
  MatchResult,
  TeamId,
} from '../cricket/types.js';
import type { PublicBall } from '../simulator/simulator.types.js';
import {
  INNINGS_SUMMARY_SCHEMA_VERSION,
  type InningsBatterHighlightStats,
  type InningsBowlerHighlightStats,
  type InningsOverDeliveryMarker,
  type InningsOverMomentum,
  type InningsPartnershipSummary,
  type InningsPhaseSummary,
  type InningsSummaryFacts,
  type InningsSummaryStatistics,
} from './innings-summary.types.js';

export interface ComputeInningsSummaryInput {
  readonly matchId: string;
  readonly cycleNumber: number;
  readonly innings: 1 | 2;
  readonly battingTeamId: TeamId;
  readonly bowlingTeamId: TeamId;
  readonly battingTeam: string;
  readonly bowlingTeam: string;
  readonly startSeq: number;
  readonly endSeq: number;
  readonly deliveries: readonly PublicBall[];
  readonly endReason?: InningsEndReason;
  readonly target?: number | null;
  readonly completedSummary?: CompletedInningsSummary | null;
  readonly matchResult?: MatchResult | null;
}

function safeRate(numerator: number, denominator: number, multiplier: number): string {
  if (!Number.isFinite(numerator) || !Number.isFinite(denominator) || denominator <= 0) {
    return '0.00';
  }
  return ((numerator * multiplier) / denominator).toFixed(2);
}

function formatOrdinalWicket(wicketNumber: number): string {
  const mod100 = wicketNumber % 100;
  if (mod100 >= 11 && mod100 <= 13) return `${wicketNumber}th wicket`;
  switch (wicketNumber % 10) {
    case 1:
      return `${wicketNumber}st wicket`;
    case 2:
      return `${wicketNumber}nd wicket`;
    case 3:
      return `${wicketNumber}rd wicket`;
    default:
      return `${wicketNumber}th wicket`;
  }
}

function getPhaseForOverIndex(overIndex: number): InningsPhase {
  if (overIndex <= 5) return 'powerplay';
  if (overIndex <= 14) return 'middle';
  return 'death';
}

function formatDeliveryMarker(ball: PublicBall): string {
  if (ball.isWicket) return 'W';
  if (ball.extrasType === 'wide') {
    const extraRun = ball.totalRuns > 1 ? `+${ball.totalRuns - 1}` : '';
    return `Wd${extraRun}`;
  }
  if (ball.extrasType === 'no_ball') {
    const batOrExtra = ball.totalRuns > 1 ? `+${ball.totalRuns - 1}` : '';
    return `Nb${batOrExtra}`;
  }
  if (ball.extrasType === 'bye') {
    return `B${ball.totalRuns}`;
  }
  if (ball.extrasType === 'leg_bye') {
    return `Lb${ball.totalRuns}`;
  }
  return String(ball.totalRuns);
}

export function computeInningsSummaryFacts(input: ComputeInningsSummaryInput): {
  readonly statistics: InningsSummaryStatistics;
  readonly momentum: readonly InningsOverMomentum[];
  readonly facts: InningsSummaryFacts;
} {
  // Enforce strict match, cycle, innings, and sequence boundaries so neither
  // another innings nor another match cycle can ever contaminate the recap.
  const scopedDeliveries = input.deliveries
    .filter(
      (b) =>
        b.matchId === input.matchId &&
        b.cycleNumber === input.cycleNumber &&
        b.innings === input.innings &&
        b.seq >= input.startSeq &&
        b.seq <= input.endSeq,
    )
    .slice()
    .sort((a, b) => a.seq - b.seq);

  interface MutableBatter {
    playerId: string;
    name: string;
    runs: number;
    ballsFaced: number;
    fours: number;
    sixes: number;
    isOut: boolean;
    order: number;
  }

  interface MutableBowler {
    playerId: string;
    name: string;
    wickets: number;
    runsConceded: number;
    legalBalls: number;
    order: number;
  }

  interface MutableOver {
    overNumber: number;
    overIndex: number;
    runs: number;
    wickets: number;
    legalBalls: number;
    cumulativeRuns: number;
    cumulativeWickets: number;
    boundaries: number;
    startSeq: number;
    endSeq: number;
    deliveries: InningsOverDeliveryMarker[];
  }

  const batters = new Map<string, MutableBatter>();
  const bowlers = new Map<string, MutableBowler>();
  const oversMap = new Map<number, MutableOver>();

  let batterOrder = 0;
  let bowlerOrder = 0;

  const ensureBatter = (playerId: string): MutableBatter => {
    const existing = batters.get(playerId);
    if (existing) return existing;
    const created: MutableBatter = {
      playerId,
      name: getPlayer(playerId).name,
      runs: 0,
      ballsFaced: 0,
      fours: 0,
      sixes: 0,
      isOut: false,
      order: batterOrder++,
    };
    batters.set(playerId, created);
    return created;
  };

  const ensureBowler = (playerId: string): MutableBowler => {
    const existing = bowlers.get(playerId);
    if (existing) return existing;
    const created: MutableBowler = {
      playerId,
      name: getPlayer(playerId).name,
      wickets: 0,
      runsConceded: 0,
      legalBalls: 0,
      order: bowlerOrder++,
    };
    bowlers.set(playerId, created);
    return created;
  };

  let totalRuns = 0;
  let totalWickets = 0;
  let totalLegalBalls = 0;
  let fours = 0;
  let sixes = 0;
  let dotBalls = 0;
  let wides = 0;
  let noBalls = 0;
  let byes = 0;
  let legByes = 0;

  // Partnership tracking across wicket falls.
  const partnerships: InningsPartnershipSummary[] = [];
  let activePair: [string, string] | null = null;
  let activePartRuns = 0;
  let activePartBalls = 0;
  let activePartWicketNum = 1;

  for (const ball of scopedDeliveries) {
    const batter = ensureBatter(ball.batterId);
    ensureBatter(ball.nonStrikerId);
    const bowler = ensureBowler(ball.bowlerId);

    // Track partnership pair
    if (!activePair) {
      activePair = [ball.batterId, ball.nonStrikerId];
    }

    totalRuns += ball.totalRuns;
    if (ball.isLegal) {
      totalLegalBalls += 1;
      bowler.legalBalls += 1;
      activePartBalls += 1;
      if (ball.totalRuns === 0 && !ball.isWicket) {
        dotBalls += 1;
      }
    }

    // Batter balls faced: legal balls + no-balls (matches cricket/scoring-engine.ts)
    if (ball.extrasType !== 'wide') {
      batter.ballsFaced += 1;
    }

    batter.runs += ball.runsOffBat;
    if (ball.boundary === 4) {
      fours += 1;
      if (ball.runsOffBat === 4) batter.fours += 1;
    } else if (ball.boundary === 6) {
      sixes += 1;
      if (ball.runsOffBat === 6) batter.sixes += 1;
    }

    if (ball.extrasType === 'wide') {
      wides += ball.extras;
    } else if (ball.extrasType === 'no_ball') {
      noBalls += ball.extras;
    } else if (ball.extrasType === 'bye') {
      byes += ball.extras;
    } else if (ball.extrasType === 'leg_bye') {
      legByes += ball.extras;
    }

    // Byes and leg byes count toward the team, not the bowler's figures.
    bowler.runsConceded += ball.runsOffBat +
      (ball.extrasType === 'wide' || ball.extrasType === 'no_ball' ? ball.extras : 0);
    activePartRuns += ball.totalRuns;

    if (ball.isWicket) {
      totalWickets += 1;
      batter.isOut = true;
      bowler.wickets += 1;

      partnerships.push({
        batterIds: activePair,
        batterNames: [getPlayer(activePair[0]).name, getPlayer(activePair[1]).name],
        runs: activePartRuns,
        legalBalls: activePartBalls,
        positionLabel: formatOrdinalWicket(activePartWicketNum),
      });
      activePartWicketNum += 1;
      activePair = null;
      activePartRuns = 0;
      activePartBalls = 0;
    }

    // Over-by-over momentum
    const overNumber = ball.over + 1;
    let overEntry = oversMap.get(overNumber);
    if (!overEntry) {
      overEntry = {
        overNumber,
        overIndex: ball.over,
        runs: 0,
        wickets: 0,
        legalBalls: 0,
        cumulativeRuns: totalRuns,
        cumulativeWickets: totalWickets,
        boundaries: 0,
        startSeq: ball.seq,
        endSeq: ball.seq,
        deliveries: [],
      };
      oversMap.set(overNumber, overEntry);
    }

    overEntry.runs += ball.totalRuns;
    if (ball.isWicket) overEntry.wickets += 1;
    if (ball.isLegal) overEntry.legalBalls += 1;
    if (ball.boundary === 4 || ball.boundary === 6) overEntry.boundaries += 1;
    overEntry.cumulativeRuns = totalRuns;
    overEntry.cumulativeWickets = totalWickets;
    overEntry.endSeq = ball.seq;
    overEntry.deliveries.push({
      seq: ball.seq,
      label: ball.label,
      marker: formatDeliveryMarker(ball),
      totalRuns: ball.totalRuns,
      isWicket: ball.isWicket,
      isBoundary: ball.boundary === 4 || ball.boundary === 6,
      isLegal: ball.isLegal,
    });
  }

  // Push unbeaten final partnership if deliveries occurred after the last wicket.
  if (activePair && (activePartRuns > 0 || activePartBalls > 0)) {
    partnerships.push({
      batterIds: activePair,
      batterNames: [getPlayer(activePair[0]).name, getPlayer(activePair[1]).name],
      runs: activePartRuns,
      legalBalls: activePartBalls,
      positionLabel: formatOrdinalWicket(activePartWicketNum),
    });
  }

  // Reconcile official completedSummary if provided (authoritative totals).
  const finalRuns = input.completedSummary?.runs ?? totalRuns;
  const finalWickets = input.completedSummary?.wickets ?? totalWickets;
  const finalLegalBalls = input.completedSummary?.legalBalls ?? totalLegalBalls;
  const oversFormatted = input.completedSummary?.overs ?? formatOvers(finalLegalBalls);
  const runRate = safeRate(finalRuns, finalLegalBalls, 6);
  const extrasTotal = wides + noBalls + byes + legByes;
  const target = input.completedSummary?.target ?? input.target ?? null;
  const endReason: InningsEndReason =
    input.completedSummary?.endReason ??
    input.endReason ??
    (target !== null && finalRuns >= target
      ? 'target_reached'
      : finalWickets >= MAX_WICKETS
        ? 'all_out'
        : 'overs_completed');

  // Batting leaderboard
  const allBatters: InningsBatterHighlightStats[] = Array.from(batters.values())
    .sort((a, b) => {
      if (b.runs !== a.runs) return b.runs - a.runs;
      if (a.ballsFaced !== b.ballsFaced) return a.ballsFaced - b.ballsFaced;
      return a.order - b.order;
    })
    .map((b) => ({
      playerId: b.playerId,
      name: b.name,
      runs: b.runs,
      ballsFaced: b.ballsFaced,
      fours: b.fours,
      sixes: b.sixes,
      strikeRate: safeRate(b.runs, b.ballsFaced, 100),
      isOut: b.isOut,
    }));

  const maxBatterRuns = allBatters[0]?.runs ?? 0;
  const topScorers = allBatters.filter((b) => b.runs === maxBatterRuns && maxBatterRuns > 0);
  const notableBatters = allBatters.slice(0, 4);

  // Bowling leaderboard (sort by wickets DESC, runsConceded ASC, legalBalls DESC)
  const allBowlers: InningsBowlerHighlightStats[] = Array.from(bowlers.values())
    .sort((a, b) => {
      if (b.wickets !== a.wickets) return b.wickets - a.wickets;
      if (a.runsConceded !== b.runsConceded) return a.runsConceded - b.runsConceded;
      if (b.legalBalls !== a.legalBalls) return b.legalBalls - a.legalBalls;
      return a.order - b.order;
    })
    .map((bw) => ({
      playerId: bw.playerId,
      name: bw.name,
      wickets: bw.wickets,
      runsConceded: bw.runsConceded,
      legalBalls: bw.legalBalls,
      overs: formatOvers(bw.legalBalls),
      economy: safeRate(bw.runsConceded, bw.legalBalls, 6),
    }));

  const topBowler = allBowlers[0];
  const bestBowlers = topBowler
    ? allBowlers.filter(
        (bw) =>
          bw.wickets === topBowler.wickets &&
          bw.runsConceded === topBowler.runsConceded,
      )
    : [];
  const notableBowlers = allBowlers.slice(0, 4);

  // Highest partnership
  const sortedPartnerships = partnerships.slice().sort((a, b) => {
    if (b.runs !== a.runs) return b.runs - a.runs;
    return a.legalBalls - b.legalBalls;
  });
  const highestPartnership = sortedPartnerships[0] ?? null;

  // Momentum overs
  const momentum: InningsOverMomentum[] = Array.from(oversMap.values())
    .sort((a, b) => a.overNumber - b.overNumber)
    .map((o) => ({
      overNumber: o.overNumber,
      runs: o.runs,
      wickets: o.wickets,
      legalBalls: o.legalBalls,
      cumulativeRuns: o.cumulativeRuns,
      cumulativeWickets: o.cumulativeWickets,
      boundaries: o.boundaries,
      startSeq: o.startSeq,
      endSeq: o.endSeq,
      isCompleted: o.legalBalls >= 6,
      phase: getPhaseForOverIndex(o.overIndex),
      deliveries: o.deliveries,
    }));

  // Phase breakdown (only phases that actually had deliveries)
  const phaseConfigs: ReadonlyArray<{
    phase: InningsPhase;
    label: string;
    startOver: number;
    endOver: number;
    expectedLegalBalls: number;
  }> = [
    { phase: 'powerplay', label: 'Powerplay', startOver: 1, endOver: 6, expectedLegalBalls: 36 },
    { phase: 'middle', label: 'Middle overs', startOver: 7, endOver: 15, expectedLegalBalls: 54 },
    { phase: 'death', label: 'Death overs', startOver: 16, endOver: 20, expectedLegalBalls: 30 },
  ];

  const phases: InningsPhaseSummary[] = [];
  for (const cfg of phaseConfigs) {
    const phaseOvers = momentum.filter((o) => o.phase === cfg.phase);
    if (phaseOvers.length === 0) continue;
    const pRuns = phaseOvers.reduce((sum, o) => sum + o.runs, 0);
    const pWickets = phaseOvers.reduce((sum, o) => sum + o.wickets, 0);
    const pLegalBalls = phaseOvers.reduce((sum, o) => sum + o.legalBalls, 0);
    const pBoundaries = phaseOvers.reduce((sum, o) => sum + o.boundaries, 0);
    const actualStart = phaseOvers[0]!.overNumber;
    const actualEnd = phaseOvers[phaseOvers.length - 1]!.overNumber;
    const isPartial = pLegalBalls < cfg.expectedLegalBalls;
    phases.push({
      phase: cfg.phase,
      label: cfg.label,
      oversRange:
        actualStart === actualEnd
          ? `Over ${actualStart}`
          : `Overs ${actualStart}–${actualEnd}`,
      startOver: actualStart,
      endOver: actualEnd,
      runs: pRuns,
      wickets: pWickets,
      legalBalls: pLegalBalls,
      runRate: safeRate(pRuns, pLegalBalls, 6),
      boundaries: pBoundaries,
      isPartial,
    });
  }

  const lastBall = scopedDeliveries[scopedDeliveries.length - 1];
  const runsBeforeLast = lastBall ? finalRuns - lastBall.totalRuns : finalRuns;
  const runsRequiredBeforeFinalBall =
    input.innings === 2 && target !== null ? Math.max(0, target - runsBeforeLast) : null;
  const ballsRemaining =
    input.innings === 2 ? Math.max(0, MAX_LEGAL_BALLS - finalLegalBalls) : null;
  const wicketsRemaining =
    input.innings === 2 ? Math.max(0, MAX_WICKETS - finalWickets) : null;

  const statistics: InningsSummaryStatistics = {
    matchId: input.matchId,
    cycleNumber: input.cycleNumber,
    innings: input.innings,
    battingTeamId: input.battingTeamId,
    bowlingTeamId: input.bowlingTeamId,
    battingTeam: input.battingTeam,
    bowlingTeam: input.bowlingTeam,
    startSeq: input.startSeq,
    endSeq: input.endSeq,
    endReason,
    runs: finalRuns,
    wickets: finalWickets,
    legalBalls: finalLegalBalls,
    overs: oversFormatted,
    runRate,
    fours,
    sixes,
    boundaryRuns: fours * 4 + sixes * 6,
    dotBalls,
    extras: {
      wides,
      noBalls,
      byes,
      legByes,
      total: extrasTotal,
    },
    topScorers,
    notableBatters,
    bestBowlers,
    notableBowlers,
    highestPartnership,
    phases,
    target,
    runsRequiredBeforeFinalBall,
    ballsRemaining,
    wicketsRemaining,
    result: input.innings === 2 ? (input.matchResult ?? null) : null,
  };

  // Build verified placeholder map + numeric allowlist for Gemini factual guardrails.
  const placeholders: Record<string, string> = {
    BATTING_TEAM: input.battingTeam,
    BOWLING_TEAM: input.bowlingTeam,
    FINAL_SCORE: `${finalRuns}/${finalWickets}`,
    FINAL_OVERS: oversFormatted,
    RUN_RATE: runRate,
    BOUNDARIES_COUNT: String(fours + sixes),
    FOURS_COUNT: String(fours),
    SIXES_COUNT: String(sixes),
    EXTRAS_TOTAL: String(extrasTotal),
  };

  if (topScorers.length === 1) {
    const ts = topScorers[0]!;
    placeholders.TOP_SCORER_NAME = ts.name;
    placeholders.TOP_SCORER_RUNS = String(ts.runs);
    placeholders.TOP_SCORER_BALLS = String(ts.ballsFaced);
    placeholders.TOP_SCORER_SR = ts.strikeRate;
  } else if (topScorers.length > 1) {
    placeholders.TOP_SCORER_NAME = topScorers.map((t) => t.name).join(' and ');
    placeholders.TOP_SCORER_RUNS = String(topScorers[0]!.runs);
  }

  if (bestBowlers.length === 1) {
    const bb = bestBowlers[0]!;
    placeholders.BEST_BOWLER_NAME = bb.name;
    placeholders.BEST_BOWLING_FIGURES = `${bb.wickets}/${bb.runsConceded}`;
    placeholders.BEST_BOWLER_OVERS = bb.overs;
    placeholders.BEST_BOWLER_ECON = bb.economy;
  } else if (bestBowlers.length > 1) {
    placeholders.BEST_BOWLER_NAME = bestBowlers.map((b) => b.name).join(' and ');
    placeholders.BEST_BOWLING_FIGURES = `${bestBowlers[0]!.wickets}/${bestBowlers[0]!.runsConceded}`;
  }

  if (highestPartnership) {
    placeholders.HIGHEST_PARTNERSHIP_RUNS = String(highestPartnership.runs);
    placeholders.HIGHEST_PARTNERSHIP_BALLS = String(highestPartnership.legalBalls);
    placeholders.HIGHEST_PARTNERSHIP_PAIR = `${highestPartnership.batterNames[0]} and ${highestPartnership.batterNames[1]}`;
  }

  const pp = phases.find((p) => p.phase === 'powerplay');
  if (pp) {
    placeholders.POWERPLAY_SCORE = `${pp.runs}/${pp.wickets}`;
  }
  const death = phases.find((p) => p.phase === 'death');
  if (death) {
    placeholders.DEATH_SCORE = `${death.runs}/${death.wickets}`;
  }
  if (target !== null) {
    placeholders.TARGET_RUNS = String(target);
  }
  if (statistics.result) {
    placeholders.MATCH_RESULT = statistics.result.description;
  }

  const approvedPlayerNames = Array.from(
    new Set([
      ...allBatters.map((b) => b.name),
      ...allBowlers.map((bw) => bw.name),
    ]),
  );

  const allowedNumberSet = new Set<string>([
    String(finalRuns),
    String(finalWickets),
    oversFormatted,
    runRate,
    String(fours),
    String(sixes),
    String(fours + sixes),
    String(fours * 4 + sixes * 6),
    String(extrasTotal),
    String(dotBalls),
    String(input.innings),
  ]);

  if (target !== null) allowedNumberSet.add(String(target));
  if (ballsRemaining !== null) allowedNumberSet.add(String(ballsRemaining));
  if (wicketsRemaining !== null) allowedNumberSet.add(String(wicketsRemaining));
  if (statistics.result?.margin !== null && statistics.result?.margin !== undefined) {
    allowedNumberSet.add(String(statistics.result.margin));
  }
  for (const b of allBatters) {
    allowedNumberSet.add(String(b.runs));
    allowedNumberSet.add(String(b.ballsFaced));
    allowedNumberSet.add(String(b.fours));
    allowedNumberSet.add(String(b.sixes));
    allowedNumberSet.add(b.strikeRate);
  }
  for (const bw of allBowlers) {
    allowedNumberSet.add(String(bw.wickets));
    allowedNumberSet.add(String(bw.runsConceded));
    allowedNumberSet.add(bw.overs);
    allowedNumberSet.add(bw.economy);
  }
  for (const o of momentum) {
    allowedNumberSet.add(String(o.overNumber));
    allowedNumberSet.add(String(o.runs));
    allowedNumberSet.add(String(o.wickets));
    allowedNumberSet.add(String(o.cumulativeRuns));
  }
  for (const p of phases) {
    allowedNumberSet.add(String(p.runs));
    allowedNumberSet.add(String(p.wickets));
    allowedNumberSet.add(p.runRate);
  }
  if (highestPartnership) {
    allowedNumberSet.add(String(highestPartnership.runs));
    allowedNumberSet.add(String(highestPartnership.legalBalls));
  }

  const facts: InningsSummaryFacts = {
    schemaVersion: INNINGS_SUMMARY_SCHEMA_VERSION,
    matchId: input.matchId,
    cycleNumber: input.cycleNumber,
    innings: input.innings,
    battingTeam: input.battingTeam,
    bowlingTeam: input.bowlingTeam,
    approvedPlayerNames,
    approvedTeamNames: [input.battingTeam, input.bowlingTeam],
    placeholders,
    allowedNumbers: Array.from(allowedNumberSet),
  };

  return { statistics, momentum, facts };
}
