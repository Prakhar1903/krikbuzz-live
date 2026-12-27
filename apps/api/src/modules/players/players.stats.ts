import { formatOvers, getPlayer, getTeam } from '../cricket/index.js';
import type {
  BatterStats,
  BowlerStats,
  CompletedInningsSummary,
  MatchResult,
  MatchState,
  Player,
  TeamId,
} from '../cricket/types.js';
import type {
  PlayerBattingSummary,
  PlayerBestBowlingFigures,
  PlayerBowlingSummary,
  PlayerCurrentMatchRecord,
  PlayerInningsBattingRecord,
  PlayerInningsBowlingRecord,
  PlayerMatchHistoryRow,
} from './players.types.js';

export interface CompletedCycleRecord {
  readonly id: string;
  readonly cycleNumber: number;
  readonly endedAt: string | null;
  readonly result: MatchResult | null;
  readonly innings: readonly CompletedInningsSummary[];
}

function safePlayerName(playerId: string | null): string | null {
  if (!playerId) return null;
  try {
    return getPlayer(playerId).name;
  } catch {
    return null;
  }
}

export function computeStrikeRate(runs: number, ballsFaced: number): number | null {
  if (ballsFaced <= 0) return null;
  return (runs * 100) / ballsFaced;
}

export function computeAverage(runs: number, dismissals: number): number | null {
  if (dismissals <= 0) return null;
  return runs / dismissals;
}

export function computeEconomy(runsConceded: number, legalBalls: number): number | null {
  if (legalBalls <= 0) return null;
  return (runsConceded * 6) / legalBalls;
}

export function rankBestBowling(
  current: PlayerBestBowlingFigures | null,
  wickets: number,
  runsConceded: number,
): PlayerBestBowlingFigures {
  const candidate: PlayerBestBowlingFigures = {
    wickets,
    runsConceded,
    label: `${wickets}/${runsConceded}`,
  };
  if (!current) return candidate;
  if (candidate.wickets > current.wickets) return candidate;
  if (candidate.wickets === current.wickets && candidate.runsConceded < current.runsConceded) {
    return candidate;
  }
  return current;
}

function buildBattingRecord(
  stat: BatterStats | undefined,
  forceDidBat: boolean,
): PlayerInningsBattingRecord {
  const didBat = Boolean(
    forceDidBat ||
      (stat && (stat.ballsFaced > 0 || stat.runs > 0 || stat.isOut)),
  );
  if (!didBat || !stat) {
    return {
      didBat: false,
      runs: 0,
      ballsFaced: 0,
      fours: 0,
      sixes: 0,
      isOut: false,
      dismissalType: null,
      dismissedByBowlerId: null,
      dismissedByBowlerName: null,
      strikeRate: null,
    };
  }
  return {
    didBat: true,
    runs: stat.runs,
    ballsFaced: stat.ballsFaced,
    fours: stat.fours,
    sixes: stat.sixes,
    isOut: stat.isOut,
    dismissalType: stat.dismissalType,
    dismissedByBowlerId: stat.dismissedByBowlerId,
    dismissedByBowlerName: safePlayerName(stat.dismissedByBowlerId),
    strikeRate: computeStrikeRate(stat.runs, stat.ballsFaced),
  };
}

function buildBowlingRecord(
  stat: BowlerStats | undefined,
  forceDidBowl: boolean,
): PlayerInningsBowlingRecord {
  const didBowl = Boolean(
    forceDidBowl ||
      (stat && (stat.legalBalls > 0 || stat.wides > 0 || stat.noBalls > 0 || stat.runsConceded > 0 || stat.wickets > 0)),
  );
  if (!didBowl || !stat) {
    return {
      didBowl: false,
      legalBalls: 0,
      overs: '0.0',
      runsConceded: 0,
      wickets: 0,
      wides: 0,
      noBalls: 0,
      economy: null,
    };
  }
  return {
    didBowl: true,
    legalBalls: stat.legalBalls,
    overs: formatOvers(stat.legalBalls),
    runsConceded: stat.runsConceded,
    wickets: stat.wickets,
    wides: stat.wides,
    noBalls: stat.noBalls,
    economy: computeEconomy(stat.runsConceded, stat.legalBalls),
  };
}

function getOpponentTeamId(teamId: TeamId): TeamId {
  return teamId === 'india' ? 'australia' : 'india';
}

export function buildCurrentMatchRecord(
  player: Player,
  state: MatchState,
  cycleId: string | null,
): PlayerCurrentMatchRecord {
  const opponentTeamId = getOpponentTeamId(player.teamId);
  const opponentTeamName = getTeam(opponentTeamId).name;

  let battingStat: BatterStats | undefined;
  let bowlingStat: BowlerStats | undefined;
  let battingInningsNumber: 1 | 2 | null = null;
  let bowlingInningsNumber: 1 | 2 | null = null;

  for (const inn of state.completedInnings) {
    if (inn.battingTeamId === player.teamId) {
      battingStat = inn.battingStats[player.id];
      battingInningsNumber = inn.inningsNumber;
    }
    if (inn.bowlingTeamId === player.teamId) {
      bowlingStat = inn.bowlingStats[player.id];
      bowlingInningsNumber = inn.inningsNumber;
    }
  }

  const cur = state.currentInningsState;
  const isOnStrike =
    state.status === 'in_progress' &&
    cur.battingTeamId === player.teamId &&
    cur.strikerId === player.id;
  const isAtCrease =
    state.status === 'in_progress' &&
    cur.battingTeamId === player.teamId &&
    (cur.strikerId === player.id || cur.nonStrikerId === player.id);
  const isCurrentBowler =
    state.status === 'in_progress' &&
    cur.bowlingTeamId === player.teamId &&
    cur.currentBowlerId === player.id;

  if (cur.battingTeamId === player.teamId) {
    battingStat = cur.battingStats[player.id];
    battingInningsNumber = state.currentInnings;
  }
  if (cur.bowlingTeamId === player.teamId) {
    bowlingStat = cur.bowlingStats[player.id];
    bowlingInningsNumber = state.currentInnings;
  }

  return {
    cycleId,
    cycleNumber: state.cycleNumber,
    inningsNumber: battingInningsNumber ?? bowlingInningsNumber,
    opponentTeamId,
    opponentTeamName,
    isOnStrike,
    isAtCrease,
    isCurrentBowler,
    batting: buildBattingRecord(battingStat, isAtCrease),
    bowling: buildBowlingRecord(bowlingStat, isCurrentBowler),
  };
}

export function buildRecentForm(
  player: Player,
  completedCyclesNewestFirst: readonly CompletedCycleRecord[],
): {
  readonly matches: readonly PlayerMatchHistoryRow[];
  readonly totals: {
    readonly batting: PlayerBattingSummary;
    readonly bowling: PlayerBowlingSummary;
  };
} {
  const opponentTeamId = getOpponentTeamId(player.teamId);
  const opponentTeamName = getTeam(opponentTeamId).name;

  // Present chronologically (oldest -> newest) for form charts & readable progression.
  const ordered = [...completedCyclesNewestFirst].sort(
    (a, b) => a.cycleNumber - b.cycleNumber,
  );

  const matches: PlayerMatchHistoryRow[] = ordered.map((cycle) => {
    let battingStat: BatterStats | undefined;
    let bowlingStat: BowlerStats | undefined;
    let inningsNumber: 1 | 2 | null = null;

    for (const inn of cycle.innings) {
      if (inn.battingTeamId === player.teamId) {
        battingStat = inn.battingStats[player.id];
        inningsNumber = inn.inningsNumber;
      }
      if (inn.bowlingTeamId === player.teamId) {
        bowlingStat = inn.bowlingStats[player.id];
        if (inningsNumber === null) inningsNumber = inn.inningsNumber;
      }
    }

    return {
      cycleId: cycle.id,
      cycleNumber: cycle.cycleNumber,
      endedAt: cycle.endedAt,
      opponentTeamId,
      opponentTeamName,
      resultDescription: cycle.result?.description ?? null,
      inningsNumber,
      batting: buildBattingRecord(battingStat, false),
      bowling: buildBowlingRecord(bowlingStat, false),
    };
  });

  let batInnings = 0;
  let batRuns = 0;
  let batBalls = 0;
  let batFours = 0;
  let batSixes = 0;
  let batDismissals = 0;
  let batNotOuts = 0;
  let highestScore: number | null = null;
  let highestScoreNotOut = false;

  let bowlInnings = 0;
  let bowlLegalBalls = 0;
  let bowlRunsConceded = 0;
  let bowlWickets = 0;
  let bowlWides = 0;
  let bowlNoBalls = 0;
  let bestFigures: PlayerBestBowlingFigures | null = null;

  for (const row of matches) {
    if (row.batting.didBat) {
      batInnings += 1;
      batRuns += row.batting.runs;
      batBalls += row.batting.ballsFaced;
      batFours += row.batting.fours;
      batSixes += row.batting.sixes;
      if (row.batting.isOut) batDismissals += 1;
      else batNotOuts += 1;

      if (
        highestScore === null ||
        row.batting.runs > highestScore ||
        (row.batting.runs === highestScore && !row.batting.isOut && !highestScoreNotOut)
      ) {
        highestScore = row.batting.runs;
        highestScoreNotOut = !row.batting.isOut;
      }
    }

    if (row.bowling.didBowl) {
      bowlInnings += 1;
      bowlLegalBalls += row.bowling.legalBalls;
      bowlRunsConceded += row.bowling.runsConceded;
      bowlWickets += row.bowling.wickets;
      bowlWides += row.bowling.wides;
      bowlNoBalls += row.bowling.noBalls;
      bestFigures = rankBestBowling(
        bestFigures,
        row.bowling.wickets,
        row.bowling.runsConceded,
      );
    }
  }

  return {
    matches,
    totals: {
      batting: {
        appearances: matches.length,
        innings: batInnings,
        runs: batRuns,
        ballsFaced: batBalls,
        fours: batFours,
        sixes: batSixes,
        dismissals: batDismissals,
        notOuts: batNotOuts,
        highestScore,
        highestScoreNotOut,
        strikeRate: computeStrikeRate(batRuns, batBalls),
        average: computeAverage(batRuns, batDismissals),
      },
      bowling: {
        appearances: matches.length,
        innings: bowlInnings,
        legalBalls: bowlLegalBalls,
        overs: formatOvers(bowlLegalBalls),
        runsConceded: bowlRunsConceded,
        wickets: bowlWickets,
        wides: bowlWides,
        noBalls: bowlNoBalls,
        economy: computeEconomy(bowlRunsConceded, bowlLegalBalls),
        bestFigures,
      },
    },
  };
}
