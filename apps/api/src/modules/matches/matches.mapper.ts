import type { MatchFormat, MatchStatus, PublicMatch } from '@krikbuzz/shared';
import {
  deriveBatterStats,
  deriveBowlerStats,
  deriveTeamSummary,
  formatOvers,
  getPlayer,
  getTeam,
  type BatterDerivedStats,
  type BowlerDerivedStats,
  type CompletedInningsSummary,
  type ExtrasBreakdown,
  type FallOfWicket,
  type MatchResult,
  type MatchState,
  type Partnership,
  type CurrentOverDelivery,
} from '../cricket/index.js';
import {
  parsePgBigIntToSafeNumber,
  unwrapAndValidateSnapshot,
} from '../simulator/simulator.mapper.js';
import type { PublicBall } from '../simulator/simulator.types.js';

export interface MatchSummaryRow {
  readonly id: string;
  readonly team_a: string;
  readonly team_b: string;
  readonly match_format: MatchFormat;
  readonly venue: string;
  readonly status: MatchStatus;
  readonly last_seq: string | number;
  readonly updated_at: Date | string;
  readonly cycle_number: number | null;
  readonly state_json: unknown | null;
}

export interface PublicMatchWithSummary extends PublicMatch {
  readonly latestSeq?: number;
  readonly cycleNumber?: number | null;
  readonly currentInnings?: 1 | 2 | null;
  readonly battingTeam?: string | null;
  readonly runs?: number | null;
  readonly wickets?: number | null;
  readonly overs?: string | null;
  readonly runRate?: number | null;
  readonly target?: number | null;
  readonly lastUpdatedAt?: string | null;
}

export interface ScorecardPlayerRef {
  readonly id: string;
  readonly name: string;
}

export interface ScorecardInningsView {
  readonly inningsNumber: 1 | 2;
  readonly battingTeam: string;
  readonly bowlingTeam: string;
  readonly runs: number;
  readonly wickets: number;
  readonly legalBalls: number;
  readonly overs: string;
  readonly totalDeliveries: number;
  readonly currentRunRate: number;
  readonly target: number | null;
  readonly runsRequired: number | null;
  readonly ballsRemaining: number;
  readonly requiredRunRate: number | null;
  readonly freeHitPending: boolean;
  readonly currentPartnership: Partnership;
  readonly currentOverDeliveries: readonly CurrentOverDelivery[];
  readonly striker: ScorecardPlayerRef;
  readonly nonStriker: ScorecardPlayerRef;
  readonly currentBowler: ScorecardPlayerRef;
  readonly extras: ExtrasBreakdown;
  readonly battingScorecard: ReadonlyArray<BatterDerivedStats & { readonly name: string }>;
  readonly bowlingScorecard: ReadonlyArray<BowlerDerivedStats & { readonly name: string }>;
  readonly fallOfWickets: ReadonlyArray<
    FallOfWicket & { readonly dismissedBatterName: string }
  >;
}

export interface ScorecardResponse {
  readonly latestCommentarySeq?: number;
  readonly match: {
    readonly id: string;
    readonly teamA: string;
    readonly teamB: string;
    readonly format: MatchFormat;
    readonly venue: string;
    readonly status: MatchStatus;
    readonly cycleId: string | null;
    readonly cycleNumber: number | null;
    readonly latestSeq: number;
    readonly lastUpdatedAt: string;
  };
  readonly currentInnings: ScorecardInningsView | null;
  readonly completedInnings: ReadonlyArray<{
    readonly inningsNumber: 1 | 2;
    readonly battingTeam: string;
    readonly bowlingTeam: string;
    readonly runs: number;
    readonly wickets: number;
    readonly legalBalls: number;
    readonly overs: string;
    readonly totalDeliveries: number;
    readonly extras: ExtrasBreakdown;
    readonly target: number | null;
    readonly endReason: CompletedInningsSummary['endReason'];
    readonly battingScorecard: ReadonlyArray<BatterDerivedStats & { readonly name: string }>;
    readonly bowlingScorecard: ReadonlyArray<BowlerDerivedStats & { readonly name: string }>;
    readonly fallOfWickets: ReadonlyArray<
      FallOfWicket & { readonly dismissedBatterName: string }
    >;
  }>;
  /** Oldest-first ordering of up to the latest 12 deliveries in the current cycle. */
  readonly recentDeliveries: readonly PublicBall[];
  readonly result: MatchResult | null;
}

function roundRate(rate: number | null): number | null {
  if (rate === null) return null;
  return Math.round(rate * 100) / 100;
}

function toIso(value: Date | string): string {
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

export function mapMatchSummaryRow(row: MatchSummaryRow): PublicMatchWithSummary {
  const base: PublicMatch = {
    id: row.id,
    teamA: row.team_a,
    teamB: row.team_b,
    format: row.match_format,
    venue: row.venue,
    status: row.status,
  };

  if (row.state_json === null) {
    return base;
  }

  let state: MatchState;
  try {
    state = unwrapAndValidateSnapshot(row.state_json, row.id);
  } catch {
    return base;
  }

  const inn = state.currentInningsState;
  const summary = deriveTeamSummary(inn);

  return {
    ...base,
    latestSeq: parsePgBigIntToSafeNumber(row.last_seq, 'matches.last_seq'),
    cycleNumber: row.cycle_number,
    currentInnings: state.currentInnings,
    battingTeam: getTeam(inn.battingTeamId).name,
    runs: summary.runs,
    wickets: summary.wickets,
    overs: summary.overs,
    runRate: roundRate(summary.currentRunRate),
    target: summary.target,
    lastUpdatedAt: toIso(row.updated_at),
  };
}

function mapBattingRows(
  battingTeamId: 'india' | 'australia',
  stats: MatchState['currentInningsState']['battingStats'],
) {
  return getTeam(battingTeamId).players.map((player) => {
    const stat = stats[player.id];
    const derived = deriveBatterStats(
      stat ?? {
        playerId: player.id,
        runs: 0,
        ballsFaced: 0,
        fours: 0,
        sixes: 0,
        isOut: false,
        dismissalType: null,
        dismissedByBowlerId: null,
      },
    );
    return {
      ...derived,
      strikeRate: Math.round(derived.strikeRate * 10) / 10,
      name: player.name,
    };
  });
}

function mapBowlingRows(stats: MatchState['currentInningsState']['bowlingStats']) {
  return Object.values(stats).map((stat) => {
    const derived = deriveBowlerStats(stat);
    return {
      ...derived,
      economy: Math.round(derived.economy * 100) / 100,
      name: getPlayer(stat.playerId).name,
    };
  });
}

function mapFallOfWickets(fows: readonly FallOfWicket[]) {
  return fows.map((fow) => ({
    ...fow,
    dismissedBatterName: getPlayer(fow.dismissedBatterId).name,
  }));
}

export function buildScorecardResponse(params: {
  readonly matchRow: MatchSummaryRow;
  readonly cycleId: string | null;
  readonly cycleNumber: number | null;
  readonly stateJson: unknown | null;
  readonly recentDeliveries: readonly PublicBall[];
}): ScorecardResponse {
  const { matchRow } = params;
  const latestSeq = parsePgBigIntToSafeNumber(matchRow.last_seq, 'matches.last_seq');
  const lastUpdatedAt = toIso(matchRow.updated_at);

  if (params.stateJson === null) {
    return {
      match: {
        id: matchRow.id,
        teamA: matchRow.team_a,
        teamB: matchRow.team_b,
        format: matchRow.match_format,
        venue: matchRow.venue,
        status: matchRow.status,
        cycleId: params.cycleId,
        cycleNumber: params.cycleNumber,
        latestSeq,
        lastUpdatedAt,
      },
      currentInnings: null,
      completedInnings: [],
      recentDeliveries: [],
      result: null,
    };
  }

  const state = unwrapAndValidateSnapshot(params.stateJson, matchRow.id);
  const inn = state.currentInningsState;
  const teamSummary = deriveTeamSummary(inn);

  const currentInnings: ScorecardInningsView = {
    inningsNumber: inn.inningsNumber,
    battingTeam: getTeam(inn.battingTeamId).name,
    bowlingTeam: getTeam(inn.bowlingTeamId).name,
    runs: teamSummary.runs,
    wickets: teamSummary.wickets,
    legalBalls: teamSummary.legalBalls,
    overs: formatOvers(teamSummary.legalBalls),
    totalDeliveries: teamSummary.totalDeliveries,
    currentRunRate: Math.round(teamSummary.currentRunRate * 100) / 100,
    target: teamSummary.target,
    runsRequired: teamSummary.runsRequired,
    ballsRemaining: teamSummary.ballsRemaining,
    requiredRunRate: roundRate(teamSummary.requiredRunRate),
    freeHitPending: inn.freeHitPending,
    currentPartnership: inn.currentPartnership,
    currentOverDeliveries: inn.currentOverDeliveries,
    striker: { id: inn.strikerId, name: getPlayer(inn.strikerId).name },
    nonStriker: { id: inn.nonStrikerId, name: getPlayer(inn.nonStrikerId).name },
    currentBowler: { id: inn.currentBowlerId, name: getPlayer(inn.currentBowlerId).name },
    extras: inn.extras,
    battingScorecard: mapBattingRows(inn.battingTeamId, inn.battingStats),
    bowlingScorecard: mapBowlingRows(inn.bowlingStats),
    fallOfWickets: mapFallOfWickets(inn.fallOfWickets),
  };

  const completedInnings = state.completedInnings.map((summary) => ({
    inningsNumber: summary.inningsNumber,
    battingTeam: getTeam(summary.battingTeamId).name,
    bowlingTeam: getTeam(summary.bowlingTeamId).name,
    runs: summary.runs,
    wickets: summary.wickets,
    legalBalls: summary.legalBalls,
    overs: summary.overs,
    totalDeliveries: summary.totalDeliveries,
    extras: summary.extras,
    target: summary.target,
    endReason: summary.endReason,
    battingScorecard: mapBattingRows(summary.battingTeamId, summary.battingStats),
    bowlingScorecard: mapBowlingRows(summary.bowlingStats),
    fallOfWickets: mapFallOfWickets(summary.fallOfWickets),
  }));

  return {
    match: {
      id: matchRow.id,
      teamA: matchRow.team_a,
      teamB: matchRow.team_b,
      format: matchRow.match_format,
      venue: matchRow.venue,
      status: matchRow.status,
      cycleId: params.cycleId,
      cycleNumber: params.cycleNumber,
      latestSeq,
      lastUpdatedAt,
    },
    currentInnings,
    completedInnings,
    recentDeliveries: params.recentDeliveries,
    result: state.result,
  };
}
