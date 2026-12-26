import { formatOvers } from '../cricket/statistics.js';
import { getPlayer, TEAMS } from '../cricket/teams.js';
import type {
  BatterStats,
  BowlerStats,
  CompletedInningsSummary,
  InningsState,
  MatchState,
  Player,
  TeamId,
} from '../cricket/types.js';
import type { PublicBall } from '../simulator/simulator.types.js';
import type { AskMatchSnapshot } from './ask.repository.js';
import type {
  AskContextHint,
  AskEvidenceCard,
  AskIntent,
  AskPlan,
  AskResponseStatus,
} from './ask.types.js';

export interface AskComputedResponse {
  readonly answer: string;
  readonly status: AskResponseStatus;
  readonly intent: AskIntent;
  readonly innings: 1 | 2 | null;
  readonly evidence: readonly AskEvidenceCard[];
  readonly suggestions: readonly string[];
  readonly context?: AskContextHint;
}

type PlayerResolution =
  | { readonly kind: 'resolved'; readonly player: Player }
  | { readonly kind: 'ambiguous'; readonly candidates: readonly Player[] }
  | { readonly kind: 'not_found'; readonly query: string };

export function teamNameForId(snapshot: AskMatchSnapshot, teamId: TeamId): string {
  return teamId === 'india' ? snapshot.teamA : snapshot.teamB;
}

export function getAllMatchPlayers(): readonly Player[] {
  return [...TEAMS.india.players, ...TEAMS.australia.players];
}

export function resolvePlayerQuery(
  rawQuery: string,
  teamFilter: TeamId | null = null,
): PlayerResolution {
  const query = rawQuery.trim().toLowerCase();
  if (!query) return { kind: 'not_found', query: rawQuery };

  const pool = teamFilter ? TEAMS[teamFilter].players : getAllMatchPlayers();

  // 1. Exact ID or exact full name
  const exact = pool.filter(
    (p) => p.id.toLowerCase() === query || p.name.toLowerCase() === query,
  );
  if (exact.length === 1) return { kind: 'resolved', player: exact[0]! };

  // 2. First name or surname exact token match
  const tokenMatches = pool.filter((p) => {
    const parts = p.name.toLowerCase().split(/\s+/);
    return parts.some((part) => part === query);
  });
  if (tokenMatches.length === 1) return { kind: 'resolved', player: tokenMatches[0]! };
  if (tokenMatches.length > 1) return { kind: 'ambiguous', candidates: tokenMatches };

  return { kind: 'not_found', query: rawQuery };
}

export function calcRunRate(runs: number, legalBalls: number): string {
  if (legalBalls <= 0) return '0.00';
  return ((runs * 6) / legalBalls).toFixed(2);
}

export function calcStrikeRate(runs: number, ballsFaced: number): string {
  if (ballsFaced <= 0) return '0.00';
  return ((runs * 100) / ballsFaced).toFixed(2);
}

export function calcEconomy(runsConceded: number, legalBalls: number): string {
  if (legalBalls <= 0) return '0.00';
  return ((runsConceded * 6) / legalBalls).toFixed(2);
}

interface InningsView {
  readonly inningsNumber: 1 | 2;
  readonly battingTeamId: TeamId;
  readonly bowlingTeamId: TeamId;
  readonly runs: number;
  readonly wickets: number;
  readonly legalBalls: number;
  readonly overs: string;
  readonly target: number | null;
  readonly battingStats: Readonly<Record<string, BatterStats>>;
  readonly bowlingStats: Readonly<Record<string, BowlerStats>>;
  readonly extras: InningsState['extras'];
  readonly fallOfWickets: InningsState['fallOfWickets'];
  readonly isComplete: boolean;
}

function toInningsViewList(state: MatchState): InningsView[] {
  const views: InningsView[] = state.completedInnings.map((c: CompletedInningsSummary) => ({
    inningsNumber: c.inningsNumber,
    battingTeamId: c.battingTeamId,
    bowlingTeamId: c.bowlingTeamId,
    runs: c.runs,
    wickets: c.wickets,
    legalBalls: c.legalBalls,
    overs: c.overs,
    target: c.target,
    battingStats: c.battingStats,
    bowlingStats: c.bowlingStats,
    extras: c.extras,
    fallOfWickets: c.fallOfWickets,
    isComplete: true,
  }));

  const cur = state.currentInningsState;
  if (!views.some((v) => v.inningsNumber === cur.inningsNumber)) {
    views.push({
      inningsNumber: cur.inningsNumber,
      battingTeamId: cur.battingTeamId,
      bowlingTeamId: cur.bowlingTeamId,
      runs: cur.runs,
      wickets: cur.wickets,
      legalBalls: cur.legalBalls,
      overs: formatOvers(cur.legalBalls),
      target: cur.target,
      battingStats: cur.battingStats,
      bowlingStats: cur.bowlingStats,
      extras: cur.extras,
      fallOfWickets: cur.fallOfWickets,
      isComplete: state.status === 'completed',
    });
  }
  return views.sort((a, b) => a.inningsNumber - b.inningsNumber);
}

function selectInningsViews(
  all: InningsView[],
  plan: AskPlan,
  activeInnings: 1 | 2,
): InningsView[] {
  if (plan.innings !== null) {
    return all.filter((v) => v.inningsNumber === plan.innings);
  }
  if (plan.team !== null) {
    return all.filter((v) => v.battingTeamId === plan.team);
  }
  if (plan.scope === 'INNINGS') {
    return all.filter((v) => v.inningsNumber === activeInnings);
  }
  return all;
}

function formatNameList(names: readonly string[]): string {
  if (names.length === 0) return '';
  if (names.length === 1) return names[0]!;
  if (names.length === 2) return `${names[0]} and ${names[1]}`;
  return `${names.slice(0, -1).join(', ')}, and ${names[names.length - 1]}`;
}

function computePartnershipsFromBalls(balls: readonly PublicBall[], innings: 1 | 2) {
  const innBalls = balls.filter((b) => b.innings === innings);
  const completed: Array<{ batters: [string, string]; runs: number; balls: number }> = [];
  let currentRuns = 0;
  let currentBalls = 0;
  let batters: [string, string] | null = null;

  for (const b of innBalls) {
    if (!batters) {
      batters = [b.batterId, b.nonStrikerId];
    }
    currentRuns += b.totalRuns;
    if (b.isLegal) currentBalls += 1;
    if (b.isWicket) {
      completed.push({ batters, runs: currentRuns, balls: currentBalls });
      currentRuns = 0;
      currentBalls = 0;
      batters = null;
    }
  }
  return { completed, current: batters ? { batters, runs: currentRuns, balls: currentBalls } : null };
}

function describeBallEvent(ball: PublicBall, snapshot: AskMatchSnapshot): string {
  const bowler = getPlayer(ball.bowlerId)?.name ?? ball.bowlerId;
  const batter = getPlayer(ball.batterId)?.name ?? ball.batterId;
  const team = teamNameForId(snapshot, ball.innings === 1 ? 'india' : 'australia');
  if (ball.isWicket) {
    return `${bowler} dismissed ${batter} (${ball.wicketType ?? 'out'}). ${team} ${ball.scoreAfter.runs}/${ball.scoreAfter.wickets} (${ball.scoreAfter.overs} overs).`;
  }
  if (ball.extrasType === 'wide') {
    return `${bowler} bowled a wide (${ball.totalRuns} ${ball.totalRuns === 1 ? 'extra' : 'extras'}) to ${batter}. ${team} ${ball.scoreAfter.runs}/${ball.scoreAfter.wickets} (${ball.scoreAfter.overs} overs).`;
  }
  if (ball.extrasType === 'no_ball') {
    return `${bowler} bowled a no-ball (${ball.totalRuns} ${ball.totalRuns === 1 ? 'run' : 'runs'}) to ${batter}. ${team} ${ball.scoreAfter.runs}/${ball.scoreAfter.wickets} (${ball.scoreAfter.overs} overs).`;
  }
  if (ball.boundary === 6) {
    return `${batter} hit a six off ${bowler}. ${team} ${ball.scoreAfter.runs}/${ball.scoreAfter.wickets} (${ball.scoreAfter.overs} overs).`;
  }
  if (ball.boundary === 4) {
    return `${batter} hit a four off ${bowler}. ${team} ${ball.scoreAfter.runs}/${ball.scoreAfter.wickets} (${ball.scoreAfter.overs} overs).`;
  }
  if (ball.totalRuns === 0) {
    return `${bowler} bowled a dot ball to ${batter}. ${team} ${ball.scoreAfter.runs}/${ball.scoreAfter.wickets} (${ball.scoreAfter.overs} overs).`;
  }
  return `${batter} scored ${ball.totalRuns} ${ball.totalRuns === 1 ? 'run' : 'runs'} off ${bowler}. ${team} ${ball.scoreAfter.runs}/${ball.scoreAfter.wickets} (${ball.scoreAfter.overs} overs).`;
}

export function computeAskAnswer(
  snapshot: AskMatchSnapshot,
  request: AskPlan,
): AskComputedResponse {
  let plan = request;
  const state = snapshot.matchState;
  const activeInningsNum: 1 | 2 | null = state ? state.currentInnings : null;

  if (plan.intent === 'UNSUPPORTED') {
    let answer =
      plan.unsupportedReason && plan.unsupportedReason !== 'FUTURE_PREDICTION'
        ? plan.unsupportedReason
        : 'I can only answer factual questions about this simulated cricket match.';

    if (plan.unsupportedReason === 'FUTURE_PREDICTION') {
      if (state?.status === 'completed' && state.result) {
        answer = `The match is already complete: ${state.result.description}`;
      } else if (state && state.currentInnings === 2 && state.currentInningsState.target !== null) {
        const cur = state.currentInningsState;
        const needed = Math.max(0, cur.target! - cur.runs);
        const ballsLeft = Math.max(0, 120 - cur.legalBalls);
        const chaseTeam = teamNameForId(snapshot, cur.battingTeamId);
        answer = `I can't determine the winner from the current match data. ${chaseTeam} need ${needed} ${needed === 1 ? 'run' : 'runs'} from ${ballsLeft} ${ballsLeft === 1 ? 'ball' : 'balls'}.`;
      } else {
        answer = "I can't predict the winner from the current match data.";
      }
    }

    return {
      answer,
      status: 'unsupported',
      intent: 'UNSUPPORTED',
      innings: activeInningsNum,
      evidence: [],
      suggestions: ['What is the current score?', 'Who is the top scorer?', 'Who has taken the most wickets?'],
    };
  }

  if (plan.intent === 'AMBIGUOUS') {
    return {
      answer: 'Could you clarify which statistic you mean — for example, top run scorer, highest strike rate, or leading wicket-taker?',
      status: 'clarification_required',
      intent: 'AMBIGUOUS',
      innings: activeInningsNum,
      evidence: [],
      suggestions: ['Who is the top scorer?', 'Who has the highest strike rate?', 'Who has taken the most wickets?'],
    };
  }

  if (!state && snapshot.asOfSeq > 0) {
    return { answer: 'The match statistics are temporarily unavailable.', status: 'unavailable',
      intent: plan.intent, innings: null, evidence: [], suggestions: [] };
  }
  if (!state || snapshot.asOfSeq === 0) {
    return {
      answer: 'The match has not started yet. No deliveries have been bowled in the current cycle.',
      status: 'answered',
      intent: plan.intent,
      innings: null,
      evidence: [],
      suggestions: ['What is the current score?'],
    };
  }

  const allInnings = toInningsViewList(state);
  const cur = state.currentInningsState;
  const curTeam = teamNameForId(snapshot, cur.battingTeamId);
  const curOvers = formatOvers(cur.legalBalls);
  const curCrr = calcRunRate(cur.runs, cur.legalBalls);

  const unavailable = (answer: string): AskComputedResponse => ({
    answer, status: 'unavailable', intent: plan.intent, innings: plan.innings,
    evidence: [], suggestions: ['What is the current score?'],
  });
  // Match a bowling question to the fielding side, not the batting side.
  const bowling = [
    'MOST_WICKETS', 'BEST_ECONOMY', 'MOST_RUNS_CONCEDED', 'MOST_DOT_BALLS_BOWLED',
    'MOST_WIDES_BOWLED', 'MOST_NO_BALLS_BOWLED', 'WIDES_COUNT', 'NO_BALLS_COUNT',
    'LAST_WICKET_BOWLER', 'FASTEST_DELIVERY', 'FASTEST_BOWLER', 'YORKERS_COUNT',
    'SHORT_BALLS_COUNT', 'WHO_IS_BOWLING',
  ].includes(plan.intent);
  if (plan.team && !plan.playerQuery) {
    const teamView = allInnings.find(v => (bowling ? v.bowlingTeamId : v.battingTeamId) === plan.team);
    if (!teamView || (plan.innings && teamView.inningsNumber !== plan.innings)) {
      return unavailable(`No matching ${bowling ? 'bowling' : 'batting'} innings is available for ${teamNameForId(snapshot, plan.team)}.`);
    }
    plan = { ...plan, innings: teamView.inningsNumber };
  } else if (plan.scope === 'INNINGS' && !plan.innings && !plan.playerQuery &&
             !['LAST_BALL', 'LAST_BALL_SPEED'].includes(plan.intent)) {
    plan = { ...plan, innings: state.currentInnings };
  }
  if (plan.innings && !allInnings.some(v => v.inningsNumber === plan.innings)) {
    return unavailable('That innings has not started yet.');
  }
  if (plan.innings && plan.innings !== state.currentInnings && [
    'WHO_IS_BATTING', 'WHO_IS_BOWLING', 'WHO_IS_ON_STRIKE', 'WHO_IS_NON_STRIKER',
    'CURRENT_PARTNERSHIP', 'PARTNERSHIP_BALLS', 'CURRENT_PARTNERS', 'BALLS_REMAINING',
    'RUNS_REQUIRED', 'REQUIRED_RUN_RATE', 'TARGET_RUNS', 'THIS_OVER',
  ].includes(plan.intent)) return unavailable('That question requires the current innings.');
  if (state.status === 'completed' && ['CURRENT_PARTNERSHIP', 'CURRENT_PARTNERS', 'PARTNERSHIP_BALLS'].includes(plan.intent)) {
    return unavailable('The match is complete. There is no current partnership.');
  }

  switch (plan.intent) {
    case 'CURRENT_SCORE': {
      const targetView =
        plan.team !== null
          ? allInnings.find((v) => v.battingTeamId === plan.team)
          : plan.innings !== null
            ? allInnings.find((v) => v.inningsNumber === plan.innings)
            : allInnings.find((v) => v.inningsNumber === state.currentInnings);

      if (!targetView) {
        return {
          answer: `${plan.team === 'australia' ? snapshot.teamB : snapshot.teamA} have not batted yet in this match.`,
          status: 'answered',
          intent: plan.intent,
          innings: state.currentInnings,
          evidence: [],
          suggestions: ['What is the current score?', 'Who is batting?'],
        };
      }
      const tName = teamNameForId(snapshot, targetView.battingTeamId);
      const crr = calcRunRate(targetView.runs, targetView.legalBalls);
      return {
        answer: `${tName} are ${targetView.runs}/${targetView.wickets} after ${targetView.overs} overs (CRR ${crr}).`,
        status: 'answered',
        intent: plan.intent,
        innings: targetView.inningsNumber,
        evidence: [
          {
            type: 'team',
            label: tName,
            sublabel: `Innings ${targetView.inningsNumber}`,
            stats: [
              { label: 'Score', value: `${targetView.runs}/${targetView.wickets}` },
              { label: 'Overs', value: targetView.overs },
              { label: 'CRR', value: crr },
            ],
          },
        ],
        suggestions:
          state.currentInnings === 2
            ? ['How many runs are required?', 'What is the required run rate?', 'Who is batting?']
            : ['Who is batting?', 'Who is the top scorer?', 'Who has taken the most wickets?'],
      };
    }

    case 'MATCH_SITUATION': {
      if (state.status === 'completed' && state.result) {
        return {
          answer: `Match complete: ${state.result.description}`,
          status: 'answered',
          intent: plan.intent,
          innings: state.currentInnings,
          evidence: [
            {
              type: 'stat',
              label: 'Match Result',
              stats: [{ label: 'Result', value: state.result.description }],
            },
          ],
          suggestions: ['Who is the top scorer?', 'Who has taken the most wickets?'],
        };
      }
      if (state.currentInnings === 2 && cur.target !== null) {
        const needed = Math.max(0, cur.target - cur.runs);
        const ballsLeft = Math.max(0, 120 - cur.legalBalls);
        const rrr = calcRunRate(needed, ballsLeft);
        return {
          answer: `${curTeam} are ${cur.runs}/${cur.wickets} in ${curOvers} overs chasing ${cur.target}. They need ${needed} ${needed === 1 ? 'run' : 'runs'} from ${ballsLeft} ${ballsLeft === 1 ? 'ball' : 'balls'} (RRR ${rrr}).`,
          status: 'answered',
          intent: plan.intent,
          innings: 2,
          evidence: [
            {
              type: 'team',
              label: curTeam,
              sublabel: `Target ${cur.target}`,
              stats: [
                { label: 'Score', value: `${cur.runs}/${cur.wickets}` },
                { label: 'Need', value: `${needed} off ${ballsLeft}` },
                { label: 'RRR', value: rrr },
              ],
            },
          ],
          suggestions: ['What is the current partnership?', 'Who is batting?', 'Who is the top scorer?'],
        };
      }
      return {
        answer: `${curTeam} are ${cur.runs}/${cur.wickets} after ${curOvers} overs in the 1st innings (CRR ${curCrr}).`,
        status: 'answered',
        intent: plan.intent,
        innings: 1,
        evidence: [
          {
            type: 'team',
            label: curTeam,
            sublabel: '1st Innings',
            stats: [
              { label: 'Score', value: `${cur.runs}/${cur.wickets}` },
              { label: 'Overs', value: curOvers },
              { label: 'CRR', value: curCrr },
            ],
          },
        ],
        suggestions: ['Who is batting?', 'Who is the top scorer?', 'What happened on the last ball?'],
      };
    }

    case 'WHO_IS_BATTING':
    case 'WHO_IS_ON_STRIKE':
    case 'WHO_IS_NON_STRIKER': {
      if (state.status === 'completed') {
        return {
          answer: `The match is complete (${state.result?.description ?? 'finished'}). No batters are currently at the crease.`,
          status: 'answered',
          intent: plan.intent,
          innings: state.currentInnings,
          evidence: [],
          suggestions: ['Who is the top scorer?', 'Who won the match?'],
        };
      }
      const striker = cur.battingStats[cur.strikerId];
      const nonStriker = cur.battingStats[cur.nonStrikerId];
      const sName = getPlayer(cur.strikerId)?.name ?? cur.strikerId;
      const nsName = getPlayer(cur.nonStrikerId)?.name ?? cur.nonStrikerId;

      if (plan.intent === 'WHO_IS_ON_STRIKE') {
        return {
          answer: `${sName} is on strike with ${striker?.runs ?? 0} runs off ${striker?.ballsFaced ?? 0} balls.`,
          status: 'answered',
          intent: plan.intent,
          innings: state.currentInnings,
          evidence: [
            {
              type: 'player',
              label: sName,
              sublabel: 'On strike',
              stats: [
                { label: 'Runs', value: String(striker?.runs ?? 0) },
                { label: 'Balls', value: String(striker?.ballsFaced ?? 0) },
                { label: 'SR', value: calcStrikeRate(striker?.runs ?? 0, striker?.ballsFaced ?? 0) },
              ],
            },
          ],
          suggestions: ['What is the current partnership?', 'Who is bowling?'],
          context: { cycleNumber: state.cycleNumber, playerId: cur.strikerId, innings: state.currentInnings },
        };
      }
      if (plan.intent === 'WHO_IS_NON_STRIKER') {
        return {
          answer: `${nsName} is at the non-striker's end with ${nonStriker?.runs ?? 0} runs off ${nonStriker?.ballsFaced ?? 0} balls.`,
          status: 'answered',
          intent: plan.intent,
          innings: state.currentInnings,
          evidence: [
            {
              type: 'player',
              label: nsName,
              sublabel: 'Non-striker',
              stats: [
                { label: 'Runs', value: String(nonStriker?.runs ?? 0) },
                { label: 'Balls', value: String(nonStriker?.ballsFaced ?? 0) },
              ],
            },
          ],
          suggestions: ['Who is on strike?', 'What is the current partnership?'],
          context: { cycleNumber: state.cycleNumber, playerId: cur.nonStrikerId, innings: state.currentInnings },
        };
      }
      return {
        answer: `${sName} (${striker?.runs ?? 0}* off ${striker?.ballsFaced ?? 0}) and ${nsName} (${nonStriker?.runs ?? 0} off ${nonStriker?.ballsFaced ?? 0}) are at the crease for ${curTeam}.`,
        status: 'answered',
        intent: plan.intent,
        innings: state.currentInnings,
        evidence: [
          {
            type: 'player',
            label: sName,
            sublabel: 'Striker',
            stats: [
              { label: 'Runs', value: String(striker?.runs ?? 0) },
              { label: 'Balls', value: String(striker?.ballsFaced ?? 0) },
            ],
          },
          {
            type: 'player',
            label: nsName,
            sublabel: 'Non-striker',
            stats: [
              { label: 'Runs', value: String(nonStriker?.runs ?? 0) },
              { label: 'Balls', value: String(nonStriker?.ballsFaced ?? 0) },
            ],
          },
        ],
        suggestions: ['What is the current partnership?', 'Who is bowling?'],
      };
    }

    case 'WHO_IS_BOWLING': {
      if (state.status === 'completed') {
        return {
          answer: 'The match is complete. No bowler is currently bowling.',
          status: 'answered',
          intent: plan.intent,
          innings: state.currentInnings,
          evidence: [],
          suggestions: ['Who has taken the most wickets?'],
        };
      }
      const bStat = cur.bowlingStats[cur.currentBowlerId];
      const bName = getPlayer(cur.currentBowlerId)?.name ?? cur.currentBowlerId;
      const bOvers = formatOvers(bStat?.legalBalls ?? 0);
      return {
        answer: `${bName} is the current bowler (${bStat?.wickets ?? 0}/${bStat?.runsConceded ?? 0} in ${bOvers} overs).`,
        status: 'answered',
        intent: plan.intent,
        innings: state.currentInnings,
        evidence: [
          {
            type: 'player',
            label: bName,
            sublabel: 'Current bowler',
            stats: [
              { label: 'Overs', value: bOvers },
              { label: 'Runs', value: String(bStat?.runsConceded ?? 0) },
              { label: 'Wickets', value: String(bStat?.wickets ?? 0) },
            ],
          },
        ],
        suggestions: ['What happened on the last ball?', 'Who has taken the most wickets?'],
        context: { cycleNumber: state.cycleNumber, playerId: cur.currentBowlerId, innings: state.currentInnings },
      };
    }

    case 'WICKETS_FALLEN':
    case 'OVERS_COMPLETED':
    case 'CURRENT_INNINGS': {
      const view = allInnings.find((v) => v.inningsNumber === (plan.innings ?? state.currentInnings)) ?? allInnings[0]!;
      const tName = teamNameForId(snapshot, view.battingTeamId);
      if (plan.intent === 'WICKETS_FALLEN') {
        return {
          answer: `${view.wickets} ${view.wickets === 1 ? 'wicket has' : 'wickets have'} fallen in ${tName}'s innings (${view.runs}/${view.wickets} in ${view.overs} overs).`,
          status: 'answered',
          intent: plan.intent,
          innings: view.inningsNumber,
          evidence: [],
          suggestions: ['Who has taken the most wickets?', 'Who got out most recently?'],
        };
      }
      if (plan.intent === 'OVERS_COMPLETED') {
        const completedOvers = Math.floor(view.legalBalls / 6);
        return {
          answer: `${completedOvers} full ${completedOvers === 1 ? 'over has' : 'overs have'} been completed (${view.overs} overs bowled, ${tName} ${view.runs}/${view.wickets}).`,
          status: 'answered',
          intent: plan.intent,
          innings: view.inningsNumber,
          evidence: [],
          suggestions: ['What is the current run rate?', 'How many balls are left?'],
        };
      }
      return {
        answer: `Innings ${state.currentInnings} is currently underway with ${curTeam} batting (${cur.runs}/${cur.wickets} in ${curOvers} overs).`,
        status: 'answered',
        intent: plan.intent,
        innings: state.currentInnings,
        evidence: [],
        suggestions: ['What is the current score?', 'Give me the current match situation.'],
      };
    }

    case 'BALLS_REMAINING':
    case 'TARGET_RUNS':
    case 'RUNS_REQUIRED':
    case 'REQUIRED_RUN_RATE': {
      if (state.status === 'completed' && state.result) {
        return {
          answer: `The match is already complete: ${state.result.description}`,
          status: 'answered',
          intent: plan.intent,
          innings: state.currentInnings,
          evidence: [],
          suggestions: ['Who won the match?', 'Who is the top scorer?'],
        };
      }
      const ballsLeft = Math.max(0, 120 - cur.legalBalls);
      if (plan.intent === 'BALLS_REMAINING') {
        return {
          answer: `${ballsLeft} legal ${ballsLeft === 1 ? 'ball remains' : 'balls remain'} in the ${state.currentInnings === 1 ? '1st' : '2nd'} innings (${curTeam} ${cur.runs}/${cur.wickets}).`,
          status: 'answered',
          intent: plan.intent,
          innings: state.currentInnings,
          evidence: [{ type: 'stat', label: 'Balls Remaining', stats: [{ label: 'Balls', value: String(ballsLeft) }] }],
          suggestions: state.currentInnings === 2 ? ['How many runs are required?', 'What is the required run rate?'] : ['What is the current run rate?'],
        };
      }
      if (state.currentInnings === 1 || cur.target === null) {
        return {
          answer: `The 1st innings is still in progress (${curTeam} ${cur.runs}/${cur.wickets} in ${curOvers} overs), so a target has not been set yet.`,
          status: 'answered',
          intent: plan.intent,
          innings: 1,
          evidence: [],
          suggestions: ['What is the current run rate?', 'How many balls are left?'],
        };
      }
      const needed = Math.max(0, cur.target - cur.runs);
      const rrr = calcRunRate(needed, ballsLeft);
      if (plan.intent === 'TARGET_RUNS') {
        return {
          answer: `The target for ${curTeam} is ${cur.target} runs.`,
          status: 'answered',
          intent: plan.intent,
          innings: 2,
          evidence: [{ type: 'stat', label: 'Target', stats: [{ label: 'Target', value: String(cur.target) }, { label: 'Need', value: String(needed) }] }],
          suggestions: ['How many runs are required?', 'What is the required run rate?'],
        };
      }
      if (plan.intent === 'RUNS_REQUIRED') {
        return {
          answer: `${curTeam} need ${needed} ${needed === 1 ? 'run' : 'runs'} from ${ballsLeft} ${ballsLeft === 1 ? 'ball' : 'balls'} at a required rate of ${rrr} per over.`,
          status: 'answered',
          intent: plan.intent,
          innings: 2,
          evidence: [
            {
              type: 'stat',
              label: 'Chase Equation',
              stats: [
                { label: 'Need', value: `${needed} runs` },
                { label: 'Balls', value: String(ballsLeft) },
                { label: 'RRR', value: rrr },
              ],
            },
          ],
          suggestions: ['What is the current partnership?', 'Who is batting?'],
        };
      }
      return {
        answer: `The required run rate for ${curTeam} is ${rrr} per over (need ${needed} from ${ballsLeft} balls).`,
        status: 'answered',
        intent: plan.intent,
        innings: 2,
        evidence: [{ type: 'stat', label: 'Required Run Rate', stats: [{ label: 'RRR', value: rrr }, { label: 'CRR', value: curCrr }] }],
        suggestions: ['What is the current run rate?', 'Who is batting?'],
      };
    }

    case 'CURRENT_RUN_RATE': {
      const view = allInnings.find((v) => v.inningsNumber === (plan.innings ?? state.currentInnings)) ?? allInnings[0]!;
      const tName = teamNameForId(snapshot, view.battingTeamId);
      if (!view.legalBalls) return unavailable('Run rate is available after the first legal ball.');
      const crr = calcRunRate(view.runs, view.legalBalls);
      return {
        answer: `${tName}'s current run rate is ${crr} runs per over (${view.runs}/${view.wickets} in ${view.overs} overs).`,
        status: 'answered',
        intent: plan.intent,
        innings: view.inningsNumber,
        evidence: [{ type: 'stat', label: 'Current Run Rate', stats: [{ label: 'CRR', value: crr }, { label: 'Overs', value: view.overs }] }],
        suggestions: state.currentInnings === 2 ? ['What is the required run rate?', 'How many runs are required?'] : ['Who is the top scorer?'],
      };
    }

    case 'MATCH_WINNER': {
      if (state.status === 'completed' && state.result) {
        return {
          answer: state.result.description,
          status: 'answered',
          intent: plan.intent,
          innings: state.currentInnings,
          evidence: [{ type: 'stat', label: 'Match Result', stats: [{ label: 'Result', value: state.result.description }] }],
          suggestions: ['Who is the top scorer?', 'Who has taken the most wickets?'],
        };
      }
      return {
        answer: `The match is still in progress (${curTeam} ${cur.runs}/${cur.wickets} in ${curOvers} overs), so there is no winner yet.`,
        status: 'answered',
        intent: plan.intent,
        innings: state.currentInnings,
        evidence: [],
        suggestions: ['Give me the current match situation.', 'Who is the top scorer?'],
      };
    }

    case 'FIRST_INNINGS_SCORE': {
      const first = allInnings.find((v) => v.inningsNumber === 1);
      if (!first) {
        return {
          answer: 'The 1st innings has not started yet.',
          status: 'answered',
          intent: plan.intent,
          innings: null,
          evidence: [],
          suggestions: ['What is the current score?'],
        };
      }
      const tName = teamNameForId(snapshot, first.battingTeamId);
      const statusNote = first.isComplete ? 'finished on' : 'are currently';
      return {
        answer: `${tName} ${statusNote} ${first.runs}/${first.wickets} in ${first.overs} overs in the 1st innings.`,
        status: 'answered',
        intent: plan.intent,
        innings: 1,
        evidence: [
          {
            type: 'team',
            label: tName,
            sublabel: '1st Innings',
            stats: [
              { label: 'Score', value: `${first.runs}/${first.wickets}` },
              { label: 'Overs', value: first.overs },
              { label: 'CRR', value: calcRunRate(first.runs, first.legalBalls) },
            ],
          },
        ],
        suggestions: ['Who was the top scorer in the 1st innings?', 'What is the current score?'],
      };
    }

    case 'TOP_SCORER':
    case 'MOST_FOURS':
    case 'MOST_SIXES':
    case 'HIGHEST_STRIKE_RATE':
    case 'FIFTY_SCORERS':
    case 'HUNDRED_SCORERS': {
      const scoped = selectInningsViews(allInnings, plan, state.currentInnings).filter(
        (v) => plan.team === null || v.battingTeamId === plan.team,
      );
      const eligible: Array<{ playerId: string; name: string; team: string; stats: BatterStats; innings: 1 | 2 }> = [];
      for (const view of scoped) {
        const tName = teamNameForId(snapshot, view.battingTeamId);
        for (const [playerId, st] of Object.entries(view.battingStats)) {
          if (st.ballsFaced > 0 || st.runs > 0 || st.isOut) {
            eligible.push({
              playerId,
              name: getPlayer(playerId)?.name ?? playerId,
              team: tName,
              stats: st,
              innings: view.inningsNumber,
            });
          }
        }
      }

      if (eligible.length === 0) {
        return {
          answer: 'No batter has faced a delivery yet in this scope.',
          status: 'answered',
          intent: plan.intent,
          innings: plan.innings ?? state.currentInnings,
          evidence: [],
          suggestions: ['What is the current score?'],
        };
      }

      if (plan.intent === 'FIFTY_SCORERS') {
        const fifties = eligible.filter((e) => e.stats.runs >= 50 && e.stats.runs < 100);
        if (fifties.length === 0) {
          return {
            answer: 'No batter has scored a fifty in this match cycle yet.',
            status: 'answered',
            intent: plan.intent,
            innings: plan.innings ?? state.currentInnings,
            evidence: [],
            suggestions: ['Who is the top scorer?'],
          };
        }
        return {
          answer: `${formatNameList(fifties.map((f) => `${f.name} (${f.stats.runs} off ${f.stats.ballsFaced})`))} ${fifties.length === 1 ? 'has' : 'have'} scored a fifty.`,
          status: 'answered',
          intent: plan.intent,
          innings: plan.innings ?? state.currentInnings,
          evidence: fifties.map((f) => ({
            type: 'player',
            label: f.name,
            sublabel: f.team,
            stats: [{ label: 'Runs', value: String(f.stats.runs) }, { label: 'Balls', value: String(f.stats.ballsFaced) }],
          })),
          suggestions: ['Who is the top scorer?'],
        };
      }

      if (plan.intent === 'HUNDRED_SCORERS') {
        const hundreds = eligible.filter((e) => e.stats.runs >= 100);
        if (hundreds.length === 0) {
          return {
            answer: 'No batter has scored a hundred in this match cycle yet.',
            status: 'answered',
            intent: plan.intent,
            innings: plan.innings ?? state.currentInnings,
            evidence: [],
            suggestions: ['Who has scored a fifty?', 'Who is the top scorer?'],
          };
        }
        return {
          answer: `${formatNameList(hundreds.map((h) => `${h.name} (${h.stats.runs} off ${h.stats.ballsFaced})`))} ${hundreds.length === 1 ? 'has' : 'have'} scored a century.`,
          status: 'answered',
          intent: plan.intent,
          innings: plan.innings ?? state.currentInnings,
          evidence: hundreds.map((h) => ({
            type: 'player',
            label: h.name,
            sublabel: h.team,
            stats: [{ label: 'Runs', value: String(h.stats.runs) }, { label: 'Balls', value: String(h.stats.ballsFaced) }],
          })),
          suggestions: ['Who is the top scorer?'],
        };
      }

      const metricOf = (e: (typeof eligible)[number]) => {
        if (plan.intent === 'MOST_FOURS') return e.stats.fours;
        if (plan.intent === 'MOST_SIXES') return e.stats.sixes;
        if (plan.intent === 'HIGHEST_STRIKE_RATE') return e.stats.ballsFaced > 0 ? (e.stats.runs * 100) / e.stats.ballsFaced : -1;
        return e.stats.runs;
      };

      const maxVal = Math.max(...eligible.map(metricOf));
      if (maxVal <= 0 && (plan.intent === 'MOST_FOURS' || plan.intent === 'MOST_SIXES')) {
        const label = plan.intent === 'MOST_SIXES' ? 'sixes' : 'fours';
        return {
          answer: `No ${label} have been hit yet in this scope.`,
          status: 'answered',
          intent: plan.intent,
          innings: plan.innings ?? state.currentInnings,
          evidence: [],
          suggestions: ['Who is the top scorer?', 'What is the current score?'],
        };
      }

      const leaders = eligible.filter((e) => Math.abs(metricOf(e) - maxVal) < 1e-9);
      const leaderNames = formatNameList(leaders.map((l) => l.name));
      const first = leaders[0]!;

      let answer = '';
      if (plan.intent === 'TOP_SCORER') {
        answer =
          leaders.length === 1
            ? `${first.name} leads the scoring with ${first.stats.runs} ${first.stats.runs === 1 ? 'run' : 'runs'} from ${first.stats.ballsFaced} ${first.stats.ballsFaced === 1 ? 'ball' : 'balls'}, including ${first.stats.fours} ${first.stats.fours === 1 ? 'four' : 'fours'} and ${first.stats.sixes} ${first.stats.sixes === 1 ? 'six' : 'sixes'} (ranked by most runs).`
            : `${leaderNames} are tied as top scorers with ${first.stats.runs} ${first.stats.runs === 1 ? 'run' : 'runs'} each (ranked by most runs).`;
      } else if (plan.intent === 'MOST_FOURS') {
        answer =
          leaders.length === 1
            ? `${first.name} has hit the most fours with ${first.stats.fours}.`
            : `${leaderNames} are tied with ${first.stats.fours} ${first.stats.fours === 1 ? 'four' : 'fours'} each.`;
      } else if (plan.intent === 'MOST_SIXES') {
        answer =
          leaders.length === 1
            ? `${first.name} has hit the most sixes with ${first.stats.sixes}.`
            : `${leaderNames} are tied with ${first.stats.sixes} ${first.stats.sixes === 1 ? 'six' : 'sixes'} each.`;
      } else {
        const sr = calcStrikeRate(first.stats.runs, first.stats.ballsFaced);
        answer =
          leaders.length === 1
            ? `${first.name} has the highest strike rate at ${sr} (${first.stats.runs} off ${first.stats.ballsFaced} balls; minimum 1 ball faced).`
            : `${leaderNames} share the highest strike rate at ${sr} (minimum 1 ball faced).`;
      }

      return {
        answer,
        status: 'answered',
        intent: plan.intent,
        innings: leaders.length === 1 ? first.innings : activeInningsNum,
        evidence: leaders.map((l) => ({
          type: 'player',
          label: l.name,
          sublabel: l.team,
          stats: [
            { label: 'Runs', value: String(l.stats.runs) },
            { label: 'Balls', value: String(l.stats.ballsFaced) },
            { label: 'SR', value: calcStrikeRate(l.stats.runs, l.stats.ballsFaced) },
            { label: '4s/6s', value: `${l.stats.fours}/${l.stats.sixes}` },
          ],
        })),
        suggestions: ['What is his strike rate?', 'Who has hit the most sixes?', 'Who has taken the most wickets?'],
        context:
          leaders.length === 1
            ? { cycleNumber: state.cycleNumber, playerId: first.playerId, innings: first.innings }
            : undefined,
      };
    }

    case 'BATTER_RUNS':
    case 'BATTER_BALLS':
    case 'BATTER_STRIKE_RATE':
    case 'BATTER_DISMISSAL':
    case 'BATTER_STATS': {
      if (!plan.playerQuery) {
        return {
          answer: 'Which batter would you like to check?',
          status: 'clarification_required',
          intent: plan.intent,
          innings: activeInningsNum,
          evidence: [],
          suggestions: ['Who is the top scorer?', 'Who is batting?'],
        };
      }
      const res = resolvePlayerQuery(plan.playerQuery, plan.team);
      if (res.kind === 'not_found') {
        return {
          answer: 'I could not find that player in the selected match roster.',
          status: 'unavailable',
          intent: plan.intent,
          innings: activeInningsNum,
          evidence: [],
          suggestions: ['Who is the top scorer?', 'Who is batting?'],
        };
      }
      if (res.kind === 'ambiguous') {
        return {
          answer: `Multiple players match "${plan.playerQuery}": ${formatNameList(res.candidates.map((c) => c.name))}. Which one did you mean?`,
          status: 'clarification_required',
          intent: plan.intent,
          innings: activeInningsNum,
          evidence: [],
          suggestions: res.candidates.slice(0, 3).map((c) => `How many runs has ${c.name} scored?`),
        };
      }

      const player = res.player;
      const view = allInnings.find((v) => v.battingTeamId === player.teamId);
      if (plan.innings && view?.inningsNumber !== plan.innings) return unavailable('That batter has no batting figures in that innings.');
      const stat = view?.battingStats[player.id];
      if (!view || !stat || (stat.ballsFaced === 0 && stat.runs === 0 && !stat.isOut)) {
        return {
          answer: `${player.name} has not batted yet in this match.`,
          status: 'answered',
          intent: plan.intent,
          innings: view?.inningsNumber ?? activeInningsNum,
          evidence: [],
          suggestions: ['Who is batting?', 'Who is the top scorer?'],
        };
      }

      if (!stat.ballsFaced && plan.intent === 'BATTER_STRIKE_RATE') {
        return unavailable('Strike rate is available after the batter faces a ball.');
      }
      const sr = calcStrikeRate(stat.runs, stat.ballsFaced);
      let answer = `${player.name} has scored ${stat.runs} ${stat.runs === 1 ? 'run' : 'runs'} off ${stat.ballsFaced} ${stat.ballsFaced === 1 ? 'ball' : 'balls'} (SR ${sr}, ${stat.fours} fours, ${stat.sixes} sixes).`;
      if (plan.intent === 'BATTER_STRIKE_RATE') {
        answer = `${player.name}'s strike rate is ${sr} (${stat.runs} runs from ${stat.ballsFaced} balls).`;
      } else if (plan.intent === 'BATTER_BALLS') {
        answer = `${player.name} has faced ${stat.ballsFaced} ${stat.ballsFaced === 1 ? 'ball' : 'balls'} for ${stat.runs} ${stat.runs === 1 ? 'run' : 'runs'}.`;
      } else if (plan.intent === 'BATTER_DISMISSAL') {
        answer = stat.isOut
          ? `${player.name} was dismissed (${stat.dismissalType ?? 'out'}) for ${stat.runs} runs off ${stat.ballsFaced} balls.`
          : `${player.name} is not out on ${stat.runs} runs off ${stat.ballsFaced} balls.`;
      }

      return {
        answer,
        status: 'answered',
        intent: plan.intent,
        innings: view.inningsNumber,
        evidence: [
          {
            type: 'player',
            label: player.name,
            sublabel: teamNameForId(snapshot, player.teamId),
            stats: [
              { label: 'Runs', value: String(stat.runs) },
              { label: 'Balls', value: String(stat.ballsFaced) },
              { label: 'SR', value: sr },
              { label: '4s/6s', value: `${stat.fours}/${stat.sixes}` },
            ],
          },
        ],
        suggestions: ['What is his strike rate?', 'Who is the top scorer?'],
        context: { cycleNumber: state.cycleNumber, playerId: player.id, innings: view.inningsNumber },
      };
    }

    case 'RECENT_DISMISSAL':
    case 'LAST_WICKET':
    case 'LAST_WICKET_BOWLER': {
      const wicketBalls = snapshot.balls.filter(
        (b) => b.isWicket && (plan.innings === null || b.innings === plan.innings),
      );
      const lastW = wicketBalls.at(-1);
      if (!lastW) {
        return {
          answer: plan.innings ? 'No wickets have fallen in that innings yet.' : 'No wickets have fallen in this match yet.',
          status: 'answered',
          intent: plan.intent,
          innings: plan.innings ?? activeInningsNum,
          evidence: [],
          suggestions: ['What is the current score?', 'Who is bowling?'],
        };
      }
      const batter = getPlayer(lastW.batterId)?.name ?? lastW.batterId;
      const bowler = getPlayer(lastW.bowlerId)?.name ?? lastW.bowlerId;
      const answer =
        plan.intent === 'LAST_WICKET_BOWLER'
          ? `${bowler} took the last wicket, dismissing ${batter} (${lastW.wicketType ?? 'out'}) on ${lastW.label}.`
          : `The most recent wicket was ${batter}, dismissed (${lastW.wicketType ?? 'out'}) by ${bowler} on ${lastW.label} (${lastW.scoreAfter.runs}/${lastW.scoreAfter.wickets}).`;

      return {
        answer,
        status: 'answered',
        intent: plan.intent,
        innings: lastW.innings,
        evidence: [
          {
            type: 'delivery',
            label: `Over ${lastW.label}`,
            sublabel: `${bowler} to ${batter}`,
            stats: [
              { label: 'Dismissal', value: lastW.wicketType ?? 'Out' },
              { label: 'Score', value: `${lastW.scoreAfter.runs}/${lastW.scoreAfter.wickets}` },
            ],
          },
        ],
        suggestions: ['Who has taken the most wickets?', 'What is the current partnership?'],
      };
    }

    case 'MOST_WICKETS':
    case 'BEST_ECONOMY':
    case 'MOST_RUNS_CONCEDED':
    case 'MOST_DOT_BALLS_BOWLED':
    case 'MOST_WIDES_BOWLED':
    case 'MOST_NO_BALLS_BOWLED': {
      const scoped = selectInningsViews(allInnings, plan, state.currentInnings);
      const eligible: Array<{
        playerId: string;
        name: string;
        team: string;
        stats: BowlerStats;
        innings: 1 | 2;
        dots: number;
        wides: number;
        noBalls: number;
      }> = [];

      for (const view of scoped) {
        const bTeam = teamNameForId(snapshot, view.bowlingTeamId);
        for (const [playerId, st] of Object.entries(view.bowlingStats)) {
          if (st.legalBalls > 0 || st.wides > 0 || st.noBalls > 0) {
            const pBalls = snapshot.balls.filter(
              (b) => b.innings === view.inningsNumber && b.bowlerId === playerId,
            );
            const dots = pBalls.filter((b) => b.totalRuns === 0 && b.isLegal).length;
            const wides = pBalls.filter((b) => b.extrasType === 'wide').length;
            const noBalls = pBalls.filter((b) => b.extrasType === 'no_ball').length;
            eligible.push({
              playerId,
              name: getPlayer(playerId)?.name ?? playerId,
              team: bTeam,
              stats: st,
              innings: view.inningsNumber,
              dots,
              wides,
              noBalls,
            });
          }
        }
      }

      if (eligible.length === 0) {
        return {
          answer: 'No deliveries have been bowled in this scope yet.',
          status: 'answered',
          intent: plan.intent,
          innings: plan.innings ?? activeInningsNum,
          evidence: [],
          suggestions: ['What is the current score?'],
        };
      }

      if (plan.intent === 'BEST_ECONOMY') {
        const withLegal = eligible.filter((e) => e.stats.legalBalls > 0);
        if (withLegal.length === 0) {
          return {
            answer: 'No bowler has delivered a legal ball yet.',
            status: 'answered',
            intent: plan.intent,
            innings: activeInningsNum,
            evidence: [],
            suggestions: ['Who is bowling?'],
          };
        }
        const minEcon = Math.min(...withLegal.map((e) => (e.stats.runsConceded * 6) / e.stats.legalBalls));
        const leaders = withLegal.filter(
          (e) => Math.abs((e.stats.runsConceded * 6) / e.stats.legalBalls - minEcon) < 1e-9,
        );
        const first = leaders[0]!;
        const econStr = calcEconomy(first.stats.runsConceded, first.stats.legalBalls);
        return {
          answer:
            leaders.length === 1
              ? `${first.name} has the best economy rate at ${econStr} (${first.stats.runsConceded} runs in ${formatOvers(first.stats.legalBalls)} overs; minimum 1 legal ball).`
              : `${formatNameList(leaders.map((l) => l.name))} share the best economy rate at ${econStr}.`,
          status: 'answered',
          intent: plan.intent,
          innings: first.innings,
          evidence: leaders.map((l) => ({
            type: 'player',
            label: l.name,
            sublabel: l.team,
            stats: [
              { label: 'Econ', value: calcEconomy(l.stats.runsConceded, l.stats.legalBalls) },
              { label: 'Overs', value: formatOvers(l.stats.legalBalls) },
              { label: 'Wickets', value: String(l.stats.wickets) },
            ],
          })),
          suggestions: ['Who has taken the most wickets?'],
        };
      }

      const metricOf = (e: (typeof eligible)[number]) => {
        if (plan.intent === 'MOST_RUNS_CONCEDED') return e.stats.runsConceded;
        if (plan.intent === 'MOST_DOT_BALLS_BOWLED') return e.dots;
        if (plan.intent === 'MOST_WIDES_BOWLED') return e.wides;
        if (plan.intent === 'MOST_NO_BALLS_BOWLED') return e.noBalls;
        return e.stats.wickets;
      };

      const maxVal = Math.max(...eligible.map(metricOf));
      if (maxVal === 0 && plan.intent === 'MOST_WICKETS') {
        return {
          answer: plan.innings ? 'No wickets have fallen in that innings yet.' : 'No wickets have fallen in this match yet.',
          status: 'answered',
          intent: plan.intent,
          innings: plan.innings ?? activeInningsNum,
          evidence: [],
          suggestions: ['Who has the best economy rate?', 'What is the current score?'],
        };
      }
      if (maxVal === 0 && (plan.intent === 'MOST_WIDES_BOWLED' || plan.intent === 'MOST_NO_BALLS_BOWLED')) {
        const label = plan.intent === 'MOST_WIDES_BOWLED' ? 'wides' : 'no-balls';
        return {
          answer: `No ${label} have been bowled in this scope yet.`,
          status: 'answered',
          intent: plan.intent,
          innings: plan.innings ?? activeInningsNum,
          evidence: [],
          suggestions: ['Who has taken the most wickets?'],
        };
      }

      const leaders = eligible.filter((e) => metricOf(e) === maxVal);
      const first = leaders[0]!;
      const names = formatNameList(leaders.map((l) => l.name));
      let answer = '';
      if (plan.intent === 'MOST_WICKETS') {
        answer =
          leaders.length === 1
            ? `${first.name} leads the bowling with ${first.stats.wickets} ${first.stats.wickets === 1 ? 'wicket' : 'wickets'} for ${first.stats.runsConceded} runs in ${formatOvers(first.stats.legalBalls)} overs.`
            : `${names} are tied for the most wickets with ${first.stats.wickets} ${first.stats.wickets === 1 ? 'wicket' : 'wickets'} each.`;
      } else if (plan.intent === 'MOST_RUNS_CONCEDED') {
        answer =
          leaders.length === 1
            ? `${first.name} has conceded the most runs with ${first.stats.runsConceded} runs in ${formatOvers(first.stats.legalBalls)} overs.`
            : `${names} have conceded ${first.stats.runsConceded} runs each.`;
      } else if (plan.intent === 'MOST_DOT_BALLS_BOWLED') {
        answer = `${names} ${leaders.length === 1 ? 'has' : 'have'} bowled the most dot balls (${maxVal}).`;
      } else if (plan.intent === 'MOST_WIDES_BOWLED') {
        answer = `${names} ${leaders.length === 1 ? 'has' : 'have'} bowled the most wides (${maxVal}).`;
      } else {
        answer = `${names} ${leaders.length === 1 ? 'has' : 'have'} bowled the most no-balls (${maxVal}).`;
      }

      return {
        answer,
        status: 'answered',
        intent: plan.intent,
        innings: leaders.length === 1 ? first.innings : activeInningsNum,
        evidence: leaders.map((l) => ({
          type: 'player',
          label: l.name,
          sublabel: l.team,
          stats: [
            { label: 'Wickets', value: String(l.stats.wickets) },
            { label: 'Runs', value: String(l.stats.runsConceded) },
            { label: 'Overs', value: formatOvers(l.stats.legalBalls) },
            { label: 'Econ', value: calcEconomy(l.stats.runsConceded, l.stats.legalBalls) },
          ],
        })),
        suggestions: ['Who has the best economy rate?', 'Who is the top scorer?'],
        context:
          leaders.length === 1
            ? { cycleNumber: state.cycleNumber, playerId: first.playerId, innings: first.innings }
            : undefined,
      };
    }

    case 'BOWLER_WICKETS':
    case 'BOWLER_RUNS':
    case 'BOWLER_OVERS':
    case 'BOWLER_ECONOMY':
    case 'BOWLER_STATS': {
      if (!plan.playerQuery) {
        return {
          answer: 'Which bowler would you like to check?',
          status: 'clarification_required',
          intent: plan.intent,
          innings: activeInningsNum,
          evidence: [],
          suggestions: ['Who has taken the most wickets?', 'Who is bowling?'],
        };
      }
      const res = resolvePlayerQuery(plan.playerQuery, plan.team);
      if (res.kind === 'not_found') {
        return {
          answer: 'I could not find that player in the selected match roster.',
          status: 'unavailable',
          intent: plan.intent,
          innings: activeInningsNum,
          evidence: [],
          suggestions: ['Who has taken the most wickets?', 'Who is bowling?'],
        };
      }
      if (res.kind === 'ambiguous') {
        return {
          answer: `Multiple players match "${plan.playerQuery}": ${formatNameList(res.candidates.map((c) => c.name))}. Which one did you mean?`,
          status: 'clarification_required',
          intent: plan.intent,
          innings: activeInningsNum,
          evidence: [],
          suggestions: res.candidates.slice(0, 3).map((c) => `How many wickets has ${c.name} taken?`),
        };
      }

      const player = res.player;
      const view = allInnings.find((v) => v.bowlingTeamId === player.teamId);
      if (plan.innings && view?.inningsNumber !== plan.innings) return unavailable('That bowler has no bowling figures in that innings.');
      const stat = view?.bowlingStats[player.id];
      if (!view || !stat || (stat.legalBalls === 0 && stat.wides === 0 && stat.noBalls === 0)) {
        return {
          answer: `${player.name} has not bowled yet in this match.`,
          status: 'answered',
          intent: plan.intent,
          innings: view?.inningsNumber ?? activeInningsNum,
          evidence: [],
          suggestions: ['Who has taken the most wickets?', 'Who is bowling?'],
        };
      }

      const overs = formatOvers(stat.legalBalls);
      const econ = calcEconomy(stat.runsConceded, stat.legalBalls);
      let answer = `${player.name} has figures of ${stat.wickets}/${stat.runsConceded} in ${overs} overs (economy ${econ}).`;
      if (plan.intent === 'BOWLER_ECONOMY') {
        answer =
          stat.legalBalls > 0
            ? `${player.name}'s economy rate is ${econ} (${stat.runsConceded} runs in ${overs} overs).`
            : `${player.name} has not bowled a legal ball yet.`;
      } else if (plan.intent === 'BOWLER_OVERS') {
        answer = `${player.name} has bowled ${overs} overs.`;
      }

      return {
        answer,
        status: 'answered',
        intent: plan.intent,
        innings: view.inningsNumber,
        evidence: [
          {
            type: 'player',
            label: player.name,
            sublabel: teamNameForId(snapshot, player.teamId),
            stats: [
              { label: 'Overs', value: overs },
              { label: 'Runs', value: String(stat.runsConceded) },
              { label: 'Wickets', value: String(stat.wickets) },
              { label: 'Econ', value: econ },
            ],
          },
        ],
        suggestions: ['Who has taken the most wickets?', 'What is the current score?'],
        context: { cycleNumber: state.cycleNumber, playerId: player.id, innings: view.inningsNumber },
      };
    }

    case 'TEAM_FOURS':
    case 'TEAM_SIXES':
    case 'TEAM_BOUNDARIES':
    case 'BOUNDARY_RUNS':
    case 'EXTRAS_COUNT':
    case 'WIDES_COUNT':
    case 'NO_BALLS_COUNT':
    case 'DOT_BALLS_COUNT': {
      const scopedBalls = snapshot.balls.filter((b) => {
        if (plan.innings !== null && b.innings !== plan.innings) return false;
        return true;
      });
      const fours = scopedBalls.filter((b) => b.boundary === 4).length;
      const sixes = scopedBalls.filter((b) => b.boundary === 6).length;
      const boundaryRuns = fours * 4 + sixes * 6;
      const widesDeliveries = scopedBalls.filter((b) => b.extrasType === 'wide').length;
      const noBallDeliveries = scopedBalls.filter((b) => b.extrasType === 'no_ball').length;
      const totalExtras = scopedBalls.reduce((acc, b) => acc + b.extras, 0);
      const dots = scopedBalls.filter((b) => b.isLegal && b.totalRuns === 0).length;

      let answer = '';
      if (plan.intent === 'TEAM_FOURS') answer = `${fours} ${fours === 1 ? 'four has' : 'fours have'} been hit.`;
      else if (plan.intent === 'TEAM_SIXES') answer = `${sixes} ${sixes === 1 ? 'six has' : 'sixes have'} been hit.`;
      else if (plan.intent === 'TEAM_BOUNDARIES') answer = `${fours + sixes} boundaries (${fours} fours, ${sixes} sixes) have been hit.`;
      else if (plan.intent === 'BOUNDARY_RUNS') answer = `${boundaryRuns} runs have come from boundaries (${fours} fours, ${sixes} sixes).`;
      else if (plan.intent === 'WIDES_COUNT') answer = `${widesDeliveries} wide ${widesDeliveries === 1 ? 'delivery has' : 'deliveries have'} been bowled.`;
      else if (plan.intent === 'NO_BALLS_COUNT') answer = `${noBallDeliveries} ${noBallDeliveries === 1 ? 'no-ball has' : 'no-balls have'} been bowled.`;
      else if (plan.intent === 'EXTRAS_COUNT') answer = `${totalExtras} extra ${totalExtras === 1 ? 'run has' : 'runs have'} been conceded.`;
      else answer = `${dots} dot ${dots === 1 ? 'ball has' : 'balls have'} been bowled.`;

      return {
        answer,
        status: 'answered',
        intent: plan.intent,
        innings: plan.innings ?? activeInningsNum,
        evidence: [
          {
            type: 'stat',
            label: 'Innings Breakdown',
            stats: [
              { label: '4s', value: String(fours) },
              { label: '6s', value: String(sixes) },
              { label: 'Extras', value: String(totalExtras) },
              { label: 'Dots', value: String(dots) },
            ],
          },
        ],
        suggestions: ['Who has hit the most sixes?', 'What is the current score?'],
      };
    }

    case 'POWERPLAY_RUNS':
    case 'POWERPLAY_WICKETS': {
      const innNum =
        plan.innings ??
        (plan.team ? allInnings.find((v) => v.battingTeamId === plan.team)?.inningsNumber : undefined) ??
        state.currentInnings;
      const ppBalls = snapshot.balls.filter((b) => b.innings === innNum && b.over < 6);
      if (ppBalls.length === 0) {
        return {
          answer: `No powerplay deliveries have been bowled in innings ${innNum} yet.`,
          status: 'answered',
          intent: plan.intent,
          innings: innNum,
          evidence: [],
          suggestions: ['What is the current score?'],
        };
      }
      const runs = ppBalls.reduce((acc, b) => acc + b.totalRuns, 0);
      const wickets = ppBalls.reduce((acc, b) => acc + (b.isWicket ? 1 : 0), 0);
      const legal = ppBalls.filter((b) => b.isLegal).length;
      const inProgress = legal < 36 && allInnings.find((v) => v.inningsNumber === innNum)?.isComplete !== true;
      const phaseNote = inProgress ? ` (powerplay in progress, ${formatOvers(legal)} overs)` : ' (overs 1–6)';
      const answer =
        plan.intent === 'POWERPLAY_WICKETS'
          ? `${wickets} ${wickets === 1 ? 'wicket' : 'wickets'} fell in the powerplay${phaseNote}, with ${runs} runs scored.`
          : `${runs} runs were scored for ${wickets} ${wickets === 1 ? 'wicket' : 'wickets'} in the powerplay${phaseNote}.`;

      return {
        answer,
        status: 'answered',
        intent: plan.intent,
        innings: innNum,
        evidence: [
          {
            type: 'stat',
            label: `Innings ${innNum} Powerplay`,
            stats: [
              { label: 'Runs', value: String(runs) },
              { label: 'Wickets', value: String(wickets) },
              { label: 'Overs', value: formatOvers(legal) },
            ],
          },
        ],
        suggestions: ['What is the current score?', 'Who is the top scorer?'],
      };
    }

    case 'LAST_BALL': {
      const last = snapshot.balls.filter(b => !plan.innings || b.innings === plan.innings).at(-1);
      if (!last) {
        return {
          answer: 'No deliveries have been bowled yet.',
          status: 'answered',
          intent: plan.intent,
          innings: activeInningsNum,
          evidence: [],
          suggestions: ['What is the current score?'],
        };
      }
      return {
        answer: describeBallEvent(last, snapshot),
        status: 'answered',
        intent: plan.intent,
        innings: last.innings,
        evidence: [
          {
            type: 'delivery',
            label: `Over ${last.label}`,
            stats: [
              { label: 'Runs', value: String(last.totalRuns) },
              { label: 'Score', value: `${last.scoreAfter.runs}/${last.scoreAfter.wickets}` },
            ],
          },
        ],
        suggestions: ['What is the current score?', 'How many runs in this over?'],
      };
    }

    case 'THIS_OVER':
    case 'LAST_OVER':
    case 'OVER_SUMMARY':
    case 'MOST_EXPENSIVE_OVER':
    case 'MOST_WICKETS_OVER': {
      const innNum = plan.innings ?? state.currentInnings;
      const innBalls = snapshot.balls.filter((b) => b.innings === innNum);
      if (innBalls.length === 0) {
        return {
          answer: `No deliveries have been bowled in innings ${innNum} yet.`,
          status: 'answered',
          intent: plan.intent,
          innings: innNum,
          evidence: [],
          suggestions: ['What is the current score?'],
        };
      }

      const byOver = new Map<number, PublicBall[]>();
      for (const b of innBalls) {
        const list = byOver.get(b.over) ?? [];
        list.push(b);
        byOver.set(b.over, list);
      }

      if (plan.intent === 'MOST_EXPENSIVE_OVER' || plan.intent === 'MOST_WICKETS_OVER') {
        const oversList = Array.from(byOver.entries()).map(([overIdx, list]) => ({
          displayOver: overIdx + 1,
          runs: list.reduce((a, b) => a + b.totalRuns, 0),
          wickets: list.reduce((a, b) => a + (b.isWicket ? 1 : 0), 0),
        }));
        const metric = (o: (typeof oversList)[number]) =>
          plan.intent === 'MOST_EXPENSIVE_OVER' ? o.runs : o.wickets;
        const maxVal = Math.max(...oversList.map(metric));
        if (maxVal === 0 && plan.intent === 'MOST_WICKETS_OVER') {
          return {
            answer: `No wickets have fallen in innings ${innNum} yet.`,
            status: 'answered',
            intent: plan.intent,
            innings: innNum,
            evidence: [],
            suggestions: ['Which over was the most expensive?'],
          };
        }
        const leaders = oversList.filter((o) => metric(o) === maxVal);
        const label = formatNameList(leaders.map((o) => `Over ${o.displayOver}`));
        return {
          answer:
            plan.intent === 'MOST_EXPENSIVE_OVER'
              ? `${label} ${leaders.length === 1 ? 'was' : 'were'} the most expensive with ${maxVal} runs.`
              : `${label} had the most wickets (${maxVal}).`,
          status: 'answered',
          intent: plan.intent,
          innings: innNum,
          evidence: leaders.map((o) => ({
            type: 'over',
            label: `Over ${o.displayOver}`,
            stats: [{ label: 'Runs', value: String(o.runs) }, { label: 'Wickets', value: String(o.wickets) }],
          })),
          suggestions: ['Who has taken the most wickets?', 'What is the current score?'],
        };
      }

      let targetOverIdx: number;
      if (plan.intent === 'OVER_SUMMARY' && plan.over !== null) {
        targetOverIdx = plan.over - 1;
      } else if (plan.intent === 'THIS_OVER') {
        targetOverIdx = innBalls[innBalls.length - 1]!.over;
      } else {
        // LAST_OVER: most recently completed over (6 legal balls)
        const completedOvers = Array.from(byOver.entries())
          .filter(([, list]) => list.filter((b) => b.isLegal).length === 6)
          .map(([idx]) => idx);
        if (completedOvers.length === 0) {
          return {
            answer: `No over has been completed in innings ${innNum} yet.`,
            status: 'answered',
            intent: plan.intent,
            innings: innNum,
            evidence: [],
            suggestions: ['How many runs have been scored in this over?'],
          };
        }
        targetOverIdx = Math.max(...completedOvers);
      }

      const list = byOver.get(targetOverIdx);
      if (!list || list.length === 0) {
        return {
          answer: `Over ${targetOverIdx + 1} has not been bowled in innings ${innNum} yet.`,
          status: 'answered',
          intent: plan.intent,
          innings: innNum,
          evidence: [],
          suggestions: ['What is the current score?'],
        };
      }
      const runs = list.reduce((a, b) => a + b.totalRuns, 0);
      const wickets = list.reduce((a, b) => a + (b.isWicket ? 1 : 0), 0);
      return {
        answer: `Over ${targetOverIdx + 1} produced ${runs} ${runs === 1 ? 'run' : 'runs'} and ${wickets} ${wickets === 1 ? 'wicket' : 'wickets'}.`,
        status: 'answered',
        intent: plan.intent,
        innings: innNum,
        evidence: [
          {
            type: 'over',
            label: `Over ${targetOverIdx + 1}`,
            stats: [
              { label: 'Runs', value: String(runs) },
              { label: 'Wickets', value: String(wickets) },
              { label: 'Deliveries', value: String(list.length) },
            ],
          },
        ],
        suggestions: ['Which over was the most expensive?', 'What happened on the last ball?'],
      };
    }

    case 'LAST_N_BALLS':
    case 'WICKETS_IN_LAST_OVERS':
    case 'LAST_BOUNDARY':
    case 'LAST_SIX': {
      const innBalls = snapshot.balls.filter((b) => b.innings === (plan.innings ?? state.currentInnings));
      if (plan.intent === 'LAST_BOUNDARY' || plan.intent === 'LAST_SIX') {
        const matchBall = [...innBalls]
          .reverse()
          .find((b) => (plan.intent === 'LAST_SIX' ? b.boundary === 6 : b.boundary === 4 || b.boundary === 6));
        if (!matchBall) {
          return {
            answer: `No ${plan.intent === 'LAST_SIX' ? 'six' : 'boundary'} has been hit in this innings yet.`,
            status: 'answered',
            intent: plan.intent,
            innings: plan.innings ?? state.currentInnings,
            evidence: [],
            suggestions: ['What is the current score?'],
          };
        }
        const batter = getPlayer(matchBall.batterId)?.name ?? matchBall.batterId;
        const bowler = getPlayer(matchBall.bowlerId)?.name ?? matchBall.bowlerId;
        return {
          answer: `The last ${matchBall.boundary === 6 ? 'six' : 'four'} was hit by ${batter} off ${bowler} on ${matchBall.label}.`,
          status: 'answered',
          intent: plan.intent,
          innings: matchBall.innings,
          evidence: [],
          suggestions: ['Who has hit the most sixes?', 'What happened on the last ball?'],
        };
      }

      if (plan.intent === 'WICKETS_IN_LAST_OVERS') {
        const oversWindow = Math.min(20, Math.max(1, plan.window ?? 5));
        const latestOver = innBalls.at(-1)?.over ?? 0;
        const minOver = Math.max(0, latestOver - oversWindow + 1);
        const wickets = innBalls.filter((b) => b.over >= minOver && b.isWicket).length;
        return {
          answer: `${wickets} ${wickets === 1 ? 'wicket has' : 'wickets have'} fallen in the last ${oversWindow} overs (overs ${minOver + 1}–${latestOver + 1}).`,
          status: 'answered',
          intent: plan.intent,
          innings: plan.innings ?? state.currentInnings,
          evidence: [],
          suggestions: ['Who has taken the most wickets?'],
        };
      }

      // LAST_N_BALLS: last N legal balls + any intervening extras after the first included legal ball
      const n = Math.min(30, Math.max(1, plan.window ?? 6));
      let legalSeen = 0;
      let startIndex = innBalls.length;
      for (let i = innBalls.length - 1; i >= 0; i -= 1) {
        if (innBalls[i]!.isLegal) {
          legalSeen += 1;
        }
        startIndex = i;
        if (legalSeen >= n) break;
      }
      const slice = innBalls.slice(startIndex);
      const runs = slice.reduce((a, b) => a + b.totalRuns, 0);
      const wickets = slice.reduce((a, b) => a + (b.isWicket ? 1 : 0), 0);
      return {
        answer: `The last ${legalSeen} legal ${legalSeen === 1 ? 'ball' : 'balls'} yielded ${runs} ${runs === 1 ? 'run' : 'runs'} and ${wickets} ${wickets === 1 ? 'wicket' : 'wickets'} (including intervening extras).`,
        status: 'answered',
        intent: plan.intent,
        innings: plan.innings ?? state.currentInnings,
        evidence: [
          {
            type: 'stat',
            label: `Last ${legalSeen} Legal Balls`,
            stats: [{ label: 'Runs', value: String(runs) }, { label: 'Wickets', value: String(wickets) }],
          },
        ],
        suggestions: ['What is the current run rate?', 'What happened on the last ball?'],
      };
    }

    case 'CURRENT_PARTNERSHIP':
    case 'PARTNERSHIP_BALLS':
    case 'CURRENT_PARTNERS':
    case 'HIGHEST_PARTNERSHIP':
    case 'PREVIOUS_PARTNERSHIP': {
      const p1 = getPlayer(cur.currentPartnership.batterIds[0])?.name ?? cur.currentPartnership.batterIds[0];
      const p2 = getPlayer(cur.currentPartnership.batterIds[1])?.name ?? cur.currentPartnership.batterIds[1];
      if (plan.intent === 'CURRENT_PARTNERSHIP' || plan.intent === 'PARTNERSHIP_BALLS' || plan.intent === 'CURRENT_PARTNERS') {
        const answer =
          plan.intent === 'PARTNERSHIP_BALLS'
            ? `The current partnership between ${p1} and ${p2} has lasted ${cur.currentPartnership.balls} legal ${cur.currentPartnership.balls === 1 ? 'ball' : 'balls'} for ${cur.currentPartnership.runs} runs.`
            : `${p1} and ${p2} have added ${cur.currentPartnership.runs} ${cur.currentPartnership.runs === 1 ? 'run' : 'runs'} from ${cur.currentPartnership.balls} legal ${cur.currentPartnership.balls === 1 ? 'ball' : 'balls'}.`;
        return {
          answer,
          status: 'answered',
          intent: plan.intent,
          innings: state.currentInnings,
          evidence: [
            {
              type: 'partnership',
              label: `${p1} & ${p2}`,
              stats: [
                { label: 'Runs', value: String(cur.currentPartnership.runs) },
                { label: 'Balls', value: String(cur.currentPartnership.balls) },
              ],
            },
          ],
          suggestions: ['Who is on strike?', 'What is the highest partnership so far?'],
        };
      }

      const { completed, current } = computePartnershipsFromBalls(
        snapshot.balls,
        plan.innings ?? state.currentInnings,
      );
      if (plan.intent === 'PREVIOUS_PARTNERSHIP') {
        const prev = completed.at(-1);
        if (!prev) {
          return {
            answer: 'No previous completed partnership has ended with a wicket in this innings yet.',
            status: 'answered',
            intent: plan.intent,
            innings: plan.innings ?? state.currentInnings,
            evidence: [],
            suggestions: ['What is the current partnership?'],
          };
        }
        const n1 = getPlayer(prev.batters[0])?.name ?? prev.batters[0];
        const n2 = getPlayer(prev.batters[1])?.name ?? prev.batters[1];
        return {
          answer: `The previous partnership between ${n1} and ${n2} scored ${prev.runs} runs in ${prev.balls} legal balls.`,
          status: 'answered',
          intent: plan.intent,
          innings: plan.innings ?? state.currentInnings,
          evidence: [],
          suggestions: ['What is the current partnership?'],
        };
      }

      const allP = [...completed, ...(current ? [current] : [])];
      if (allP.length === 0) {
        return {
          answer: 'No partnership has started yet in this innings.',
          status: 'answered',
          intent: plan.intent,
          innings: plan.innings ?? state.currentInnings,
          evidence: [],
          suggestions: ['What is the current score?'],
        };
      }
      const best = allP.reduce((a, b) => (b.runs > a.runs ? b : a));
      const b1 = getPlayer(best.batters[0])?.name ?? best.batters[0];
      const b2 = getPlayer(best.batters[1])?.name ?? best.batters[1];
      return {
        answer: `The highest partnership so far is ${best.runs} runs in ${best.balls} legal balls between ${b1} and ${b2}.`,
        status: 'answered',
        intent: plan.intent,
        innings: plan.innings ?? state.currentInnings,
        evidence: [
          {
            type: 'partnership',
            label: `${b1} & ${b2}`,
            stats: [{ label: 'Runs', value: String(best.runs) }, { label: 'Balls', value: String(best.balls) }],
          },
        ],
        suggestions: ['What is the current partnership?'],
      };
    }

    case 'COMPARE_BATTERS':
    case 'COMPARE_BOWLERS': {
      if (!plan.playerQuery || !plan.secondPlayerQuery) {
        return {
          answer: 'Please name both players you want to compare.',
          status: 'clarification_required',
          intent: plan.intent,
          innings: activeInningsNum,
          evidence: [],
          suggestions: ['Who is the top scorer?', 'Who has taken the most wickets?'],
        };
      }
      const r1 = resolvePlayerQuery(plan.playerQuery);
      const r2 = resolvePlayerQuery(plan.secondPlayerQuery);
      if (r1.kind !== 'resolved' || r2.kind !== 'resolved') {
        const missing = r1.kind === 'not_found' ? plan.playerQuery : r2.kind === 'not_found' ? plan.secondPlayerQuery : null;
        return {
          answer: missing
            ? 'I could not find both players in this simulated match roster.'
            : 'One of the player names is ambiguous. Please use their full name.',
          status: missing ? 'unavailable' : 'clarification_required',
          intent: plan.intent,
          innings: activeInningsNum,
          evidence: [],
          suggestions: ['Who is the top scorer?', 'Who has taken the most wickets?'],
        };
      }

      if (plan.intent === 'COMPARE_BATTERS') {
        const s1 = allInnings.find((v) => v.battingTeamId === r1.player.teamId)?.battingStats[r1.player.id];
        const s2 = allInnings.find((v) => v.battingTeamId === r2.player.teamId)?.battingStats[r2.player.id];
        if (!s1?.ballsFaced || !s2?.ballsFaced) {
          return unavailable('Both batters must face a ball before comparing their batting figures.');
        }
        const run1 = s1?.runs ?? 0;
        const run2 = s2?.runs ?? 0;
        const balls1 = s1?.ballsFaced ?? 0;
        const balls2 = s2?.ballsFaced ?? 0;
        return {
          answer: `${r1.player.name} has ${run1} runs (${balls1} balls, SR ${calcStrikeRate(run1, balls1)}), while ${r2.player.name} has ${run2} runs (${balls2} balls, SR ${calcStrikeRate(run2, balls2)}).`,
          status: 'answered',
          intent: plan.intent,
          innings: activeInningsNum,
          evidence: [
            {
              type: 'comparison',
              label: `${r1.player.name} vs ${r2.player.name}`,
              stats: [
                { label: r1.player.name, value: `${run1} (${balls1})` },
                { label: r2.player.name, value: `${run2} (${balls2})` },
              ],
            },
          ],
          suggestions: ['Who is the top scorer?'],
        };
      }

      const b1 = allInnings.find((v) => v.bowlingTeamId === r1.player.teamId)?.bowlingStats[r1.player.id];
      const b2 = allInnings.find((v) => v.bowlingTeamId === r2.player.teamId)?.bowlingStats[r2.player.id];
      if (!b1?.legalBalls || !b2?.legalBalls) {
        return unavailable('Both bowlers must bowl a legal delivery before comparing their figures.');
      }
      return {
        answer: `${r1.player.name} has ${b1?.wickets ?? 0}/${b1?.runsConceded ?? 0} (${formatOvers(b1?.legalBalls ?? 0)} ov), while ${r2.player.name} has ${b2?.wickets ?? 0}/${b2?.runsConceded ?? 0} (${formatOvers(b2?.legalBalls ?? 0)} ov).`,
        status: 'answered',
        intent: plan.intent,
        innings: activeInningsNum,
        evidence: [
          {
            type: 'comparison',
            label: `${r1.player.name} vs ${r2.player.name}`,
            stats: [
              { label: r1.player.name, value: `${b1?.wickets ?? 0}/${b1?.runsConceded ?? 0}` },
              { label: r2.player.name, value: `${b2?.wickets ?? 0}/${b2?.runsConceded ?? 0}` },
            ],
          },
        ],
        suggestions: ['Who has taken the most wickets?'],
      };
    }

    case 'COMPARE_TEAMS_SIXES':
    case 'COMPARE_TEAMS_POWERPLAY':
    case 'COMPARE_TEAMS_AFTER_OVERS': {
      const inn1 = allInnings.find((v) => v.inningsNumber === 1);
      const inn2 = allInnings.find((v) => v.inningsNumber === 2);
      if (!inn1 || !inn2) {
        return {
          answer: `${snapshot.teamB} have not batted yet, so both teams cannot be compared yet.`,
          status: 'answered',
          intent: plan.intent,
          innings: state.currentInnings,
          evidence: [],
          suggestions: ['What is the current score?'],
        };
      }
      if (plan.intent === 'COMPARE_TEAMS_SIXES') {
        const s1 = snapshot.balls.filter((b) => b.innings === 1 && b.boundary === 6).length;
        const s2 = snapshot.balls.filter((b) => b.innings === 2 && b.boundary === 6).length;
        const note = inn2.isComplete ? '' : ` (${snapshot.teamB}'s innings is still in progress)`;
        return {
          answer: `${snapshot.teamA} hit ${s1} sixes and ${snapshot.teamB} have hit ${s2} sixes${note}.`,
          status: 'answered',
          intent: plan.intent,
          innings: state.currentInnings,
          evidence: [
            {
              type: 'comparison',
              label: 'Sixes Comparison',
              stats: [
                { label: snapshot.teamA, value: String(s1) },
                { label: snapshot.teamB, value: String(s2) },
              ],
            },
          ],
          suggestions: ['Who has hit the most sixes?'],
        };
      }
      const cutoffOvers = plan.intent === 'COMPARE_TEAMS_POWERPLAY' ? 6 : Math.min(20, Math.max(1, plan.over ?? 10));
      const b1 = snapshot.balls.filter((b) => b.innings === 1 && b.over < cutoffOvers);
      const b2 = snapshot.balls.filter((b) => b.innings === 2 && b.over < cutoffOvers);
      const r1 = b1.reduce((a, b) => a + b.totalRuns, 0);
      const w1 = b1.reduce((a, b) => a + (b.isWicket ? 1 : 0), 0);
      const r2 = b2.reduce((a, b) => a + b.totalRuns, 0);
      const w2 = b2.reduce((a, b) => a + (b.isWicket ? 1 : 0), 0);
      if (inn1.legalBalls < cutoffOvers * 6 || inn2.legalBalls < cutoffOvers * 6) {
        return unavailable(`Both teams must complete ${cutoffOvers} overs for that comparison.`);
      }
      return {
        answer: `After ${cutoffOvers} overs, ${snapshot.teamA} were ${r1}/${w1} and ${snapshot.teamB} are ${r2}/${w2}.`,
        status: 'answered',
        intent: plan.intent,
        innings: state.currentInnings,
        evidence: [
          {
            type: 'comparison',
            label: `After ${cutoffOvers} Overs`,
            stats: [
              { label: snapshot.teamA, value: `${r1}/${w1}` },
              { label: snapshot.teamB, value: `${r2}/${w2}` },
            ],
          },
        ],
        suggestions: ['What is the current score?'],
      };
    }

    case 'LAST_BALL_SPEED':
    case 'FASTEST_DELIVERY':
    case 'FASTEST_BOWLER':
    case 'YORKERS_COUNT':
    case 'SHORT_BALLS_COUNT': {
      const tracked = snapshot.balls.filter((b) => b.tracking !== null && (!plan.innings || b.innings === plan.innings));
      if (tracked.length === 0) {
        return {
          answer: 'No simulated tracking data is available for deliveries in this cycle yet.',
          status: 'answered',
          intent: plan.intent,
          innings: activeInningsNum,
          evidence: [],
          suggestions: ['What happened on the last ball?'],
        };
      }
      if (plan.intent === 'LAST_BALL_SPEED') {
        const last = snapshot.balls.filter(b => !plan.innings || b.innings === plan.innings).at(-1);
        if (!last?.tracking) {
          return {
            answer: 'Tracking data is not available for the last delivery.',
            status: 'answered',
            intent: plan.intent,
            innings: activeInningsNum,
            evidence: [],
            suggestions: ['What was the fastest delivery?'],
          };
        }
        return {
          answer: `The last delivery (${last.label}) was clocked at ${last.tracking.speedKmh.toFixed(1)} km/h (simulated tracking).`,
          status: 'answered',
          intent: plan.intent,
          innings: last.innings,
          evidence: [{ type: 'delivery', label: `Over ${last.label}`, sublabel: 'Simulated tracking', stats: [{ label: 'Speed', value: `${last.tracking.speedKmh.toFixed(1)} km/h` }, { label: 'Length', value: last.tracking.length }] }],
          suggestions: ['What was the fastest delivery?'],
        };
      }
      if (plan.intent === 'FASTEST_DELIVERY' || plan.intent === 'FASTEST_BOWLER') {
        const fastest = tracked.reduce((a, b) =>
          (b.tracking?.speedKmh ?? 0) > (a.tracking?.speedKmh ?? 0) ? b : a,
        );
        const bowler = getPlayer(fastest.bowlerId)?.name ?? fastest.bowlerId;
        return {
          answer: `The fastest delivery so far was ${fastest.tracking!.speedKmh.toFixed(1)} km/h by ${bowler} on ${fastest.label} (simulated tracking).`,
          status: 'answered',
          intent: plan.intent,
          innings: fastest.innings,
          evidence: [{ type: 'delivery', label: `Fastest · ${fastest.label}`, sublabel: `${bowler} (Simulated)`, stats: [{ label: 'Speed', value: `${fastest.tracking!.speedKmh.toFixed(1)} km/h` }] }],
          suggestions: ['What was the speed of the last delivery?'],
        };
      }
      const targetLen = plan.intent === 'YORKERS_COUNT' ? 'yorker' : 'short';
      const count = tracked.filter((b) => b.tracking?.length === targetLen).length;
      return {
        answer: `${count} ${targetLen} ${count === 1 ? 'delivery has' : 'deliveries have'} been bowled so far (simulated tracking).`,
        status: 'answered',
        intent: plan.intent,
        innings: activeInningsNum,
        evidence: [],
        suggestions: ['What was the fastest delivery?'],
      };
    }

    default:
      return {
        answer: 'I cannot answer that question from the current match data.',
        status: 'unsupported',
        intent: 'UNSUPPORTED',
        innings: activeInningsNum,
        evidence: [],
        suggestions: ['What is the current score?', 'Who is the top scorer?'],
      };
  }
}
