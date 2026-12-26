import type { AskContextHint, AskPlan } from './ask.types.js';
import type { NormalizedQuestion } from './ask.normalizer.js';

function makePlan(
  partial: Partial<AskPlan> & Pick<AskPlan, 'intent'>,
): AskPlan {
  return {
    scope: partial.scope ?? 'MATCH',
    team: partial.team ?? null,
    playerQuery: partial.playerQuery ?? null,
    secondPlayerQuery: partial.secondPlayerQuery ?? null,
    innings: partial.innings ?? null,
    over: partial.over ?? null,
    window: partial.window ?? null,
    unsupportedReason: partial.unsupportedReason ?? null,
    intent: partial.intent,
  };
}

export function tryDeterministicInterpret(
  q: NormalizedQuestion,
  context?: AskContextHint,
): AskPlan | null {
  if (q.injectionOrOffTopicReason) {
    return makePlan({
      intent: 'UNSUPPORTED',
      unsupportedReason: q.injectionOrOffTopicReason,
    });
  }

  if (q.futurePrediction) {
    return makePlan({
      intent: 'UNSUPPORTED',
      unsupportedReason: 'FUTURE_PREDICTION',
    });
  }

  const text = q.normalized;
  const team = q.teamHint;
  const innings = q.inningsHint;

  if (/\b(?:which team|compare both teams|compare the teams)\b/.test(text)) {
    if (/\bsixes\b/.test(text)) return makePlan({ intent: 'COMPARE_TEAMS_SIXES' });
    if (/\bpowerplay\b/.test(text)) return makePlan({ intent: 'COMPARE_TEAMS_POWERPLAY' });
    const cutoff = /\bafter (\d+) overs\b/.exec(text);
    if (cutoff) {
      const over = Number(cutoff[1]);
      return over >= 1 && over <= 20
        ? makePlan({ intent: 'COMPARE_TEAMS_AFTER_OVERS', over })
        : makePlan({ intent: 'UNSUPPORTED' });
    }
  }
  if (/\b(?:last|previous) (\d+) overs\b/.test(text) && /\bwickets?\b/.test(text)) {
    const window = Number(/\b(?:last|previous) (\d+) overs\b/.exec(text)?.[1]);
    return window >= 1 && window <= 20
      ? makePlan({ intent: 'WICKETS_IN_LAST_OVERS', scope: 'WINDOW', window, innings })
      : makePlan({ intent: 'UNSUPPORTED' });
  }
  if (/\b(?:who will|will .* score|next (?:match|ball|over)|next season|in the future)\b/.test(text)) {
    return makePlan({ intent: 'UNSUPPORTED' });
  }
  if (/\b(?:how many runs|how many wickets)\b/.test(text) && /\b(?:to reach|to get|for a century|for a fifty)\b/.test(text)) {
    return makePlan({ intent: 'UNSUPPORTED' });
  }

  // Follow-up pronoun resolution when safe context.playerId exists
  if (context?.playerId && /\b(his|her|he|she|him|their)\b/.test(text)) {
    if (/\b(strike rate|sr)\b/.test(text)) {
      return makePlan({ intent: 'BATTER_STRIKE_RATE', playerQuery: context.playerId, innings });
    }
    if (/\b(sixes|six|6s)\b/.test(text)) {
      return makePlan({ intent: 'BATTER_STATS', playerQuery: context.playerId, innings });
    }
    if (/\b(fours|four|4s)\b/.test(text)) {
      return makePlan({ intent: 'BATTER_STATS', playerQuery: context.playerId, innings });
    }
    if (/\b(economy|econ)\b/.test(text)) {
      return makePlan({ intent: 'BOWLER_ECONOMY', playerQuery: context.playerId, innings });
    }
    if (/\b(wickets?|wicket)\b/.test(text)) {
      return makePlan({ intent: 'BOWLER_WICKETS', playerQuery: context.playerId, innings });
    }
    if (/\b(runs?|score)\b/.test(text)) {
      return makePlan({ intent: 'BATTER_RUNS', playerQuery: context.playerId, innings });
    }
  }

  if (/\b(his|her|he|she|him|their)\b/.test(text) && !context?.playerId) {
    return makePlan({ intent: 'AMBIGUOUS' });
  }
  if (/\b(who is playing well|who is the best player)\b/.test(text)) {
    return makePlan({ intent: 'AMBIGUOUS' });
  }
  if (/\b(most wickets|most runs)\b/.test(text) && /\b(which over|what over)\b/.test(text)) {
    return makePlan({ intent: text.includes('wickets') ? 'MOST_WICKETS_OVER' : 'MOST_EXPENSIVE_OVER', innings });
  }
  if (/\b(who bowled|who took) the last wicket/.test(text)) {
    return makePlan({ intent: 'LAST_WICKET_BOWLER', innings, scope: 'INNINGS' });
  }
  if (/\b(how many wickets (?:have )?fallen|wickets down)\b/.test(text) && !/\b(last|powerplay|over)\b/.test(text)) {
    return makePlan({ intent: 'WICKETS_FALLEN', innings, team, scope: 'INNINGS' });
  }
  if (/\bhow many overs (have been |are )?completed\b/.test(text)) {
    return makePlan({ intent: 'OVERS_COMPLETED', innings, team, scope: 'INNINGS' });
  }
  if (/\b(last|this|previous) over\b/.test(text) && /\b(sixes|fours|boundaries|extras)\b/.test(text)) {
    return makePlan({ intent: 'UNSUPPORTED' });
  }
  const batterQuestion = /^how many (sixes|fours|runs) (?:has|did) (.+?) (?:hit|score|scored)$/.exec(text);
  if (batterQuestion && !/^(india|ind|australia|aus)$/.test(batterQuestion[2]!)) {
    return makePlan({ intent: 'BATTER_STATS', playerQuery: batterQuestion[2], innings, team });
  }
  if (/\b(compare|versus|vs)\b/.test(text)) return null;

  // First innings score
  if (/\b(1st|first)\s+innings?\s+(score|total|runs)\b/.test(text)) {
    return makePlan({ intent: 'FIRST_INNINGS_SCORE', scope: 'INNINGS', innings: 1 });
  }

  if (team && /^(?:what is |what s )?(?:the )?(?:india|ind|australia|aus)(?: s)? (?:current |live )?score$/.test(text)) {
    return makePlan({ intent: 'CURRENT_SCORE', scope: 'TEAM', team, innings });
  }
  // Current score / Hinglish score
  if (
    /^(what is |what s |whats )?(the )?(current |live )?score( right now| now)?$/.test(text) ||
    /\b(current score kya hai|score kya hai|score batao|kitna score hua)\b/.test(text)
  ) {
    return makePlan({ intent: 'CURRENT_SCORE', scope: team ? 'TEAM' : 'INNINGS', team, innings });
  }

  // Match situation
  if (/\b(match situation|give me the current match situation|match status)\b/.test(text)) {
    return makePlan({ intent: 'MATCH_SITUATION', scope: 'MATCH' });
  }

  // Match winner
  if (/\b(who won|winner of the match|match result)\b/.test(text)) {
    return makePlan({ intent: 'MATCH_WINNER', scope: 'MATCH' });
  }

  // Required runs / chase
  if (
    /\b(how many runs (are )?(required|needed)|runs (required|needed)|kitne runs? chahiye|jeetne ke liye kitne)\b/.test(
      text,
    )
  ) {
    return makePlan({ intent: 'RUNS_REQUIRED', scope: 'INNINGS', team, innings });
  }

  // Target
  if (/\b(what is the target|whats the target|target kya hai)\b/.test(text)) {
    return makePlan({ intent: 'TARGET_RUNS', scope: 'INNINGS' });
  }

  // Balls remaining
  if (
    /\b(how many balls (are )?(left|remaining)|balls (left|remaining)|kitni balls bachi)\b/.test(
      text,
    )
  ) {
    return makePlan({ intent: 'BALLS_REMAINING', scope: 'INNINGS' });
  }

  // Required run rate / RRR
  if (/\b(required run rate|rrr)\b/.test(text)) {
    return makePlan({ intent: 'REQUIRED_RUN_RATE', scope: 'INNINGS', team, innings });
  }

  // Current run rate / CRR
  if (/\b(current run rate|crr)\b/.test(text)) {
    return makePlan({ intent: 'CURRENT_RUN_RATE', scope: 'INNINGS', innings, team });
  }

  // Who is batting / striker / non-striker / bowler
  if (/\b(who is on strike|striker kaun)\b/.test(text)) {
    return makePlan({ intent: 'WHO_IS_ON_STRIKE', scope: 'INNINGS' });
  }
  if (/\b(who is the non striker|non striker kaun)\b/.test(text)) {
    return makePlan({ intent: 'WHO_IS_NON_STRIKER', scope: 'INNINGS' });
  }
  if (/\b(who is batting|who are batting|which batters are at the crease|at the crease|abhi batting kaun)\b/.test(text)) {
    return makePlan({ intent: 'WHO_IS_BATTING', scope: 'INNINGS' });
  }
  if (/\b(who is bowling|current bowler|bowling kaun)\b/.test(text)) {
    return makePlan({ intent: 'WHO_IS_BOWLING', scope: 'INNINGS' });
  }

  if (/\bmost (sixes|fours)\b/.test(text)) {
    return makePlan({
      intent: text.includes('sixes') ? 'MOST_SIXES' : 'MOST_FOURS',
      scope: team ? 'TEAM' : innings || text.includes('this innings') ? 'INNINGS' : 'MATCH',
      team, innings,
    });
  }

  // Top scorer ("best batter" / "top batter" / "top better" / "highest run scorer" -> most runs)
  if (
    !/\b(bowler|strike rate|economy|wickets?|which over|what over|partnership|required|needed)\b/.test(text) &&
    (/\b(?:top|best|highest|leading) (?:(?:india s|indian|india|ind|australia s|australian|australia|aus) )*(?:run )?(?:scorer|scorers|batter|bater|batsman|batsmen|better)\b/.test(
      text,
    ) ||
      /\b(?:who (?:has |s )?scored (?:the )?(?:most|highest)(?: runs?)?|most runs scored|sabse zyada runs? kisne)\b/.test(
        text,
      ))
  ) {
    return makePlan({
      intent: 'TOP_SCORER',
      scope: team ? 'TEAM' : innings || text.includes('this innings') ? 'INNINGS' : 'MATCH',
      team,
      innings,
    });
  }

  // Most wickets
  if (
    /\b(who has taken the most wickets|most wickets|leading wicket taker|top wicket taker|sabse zyada wickets? kisne)\b/.test(
      text,
    )
  ) {
    return makePlan({
      intent: 'MOST_WICKETS',
      scope: team ? 'TEAM' : innings || text.includes('this innings') ? 'INNINGS' : 'MATCH',
      team,
      innings,
    });
  }

  // Team sixes / fours / boundaries / extras
  if (/\b(how many sixes|kitne six lage|total sixes)\b/.test(text)) {
    return makePlan({ intent: 'TEAM_SIXES', scope: team ? 'TEAM' : innings || text.includes('this innings') ? 'INNINGS' : 'MATCH', team, innings });
  }
  if (/\b(how many fours|kitne four lage|total fours)\b/.test(text)) {
    return makePlan({ intent: 'TEAM_FOURS', scope: team ? 'TEAM' : innings || text.includes('this innings') ? 'INNINGS' : 'MATCH', team, innings });
  }
  if (/\b(how many boundaries|total boundaries)\b/.test(text)) {
    return makePlan({ intent: 'TEAM_BOUNDARIES', scope: team ? 'TEAM' : innings || text.includes('this innings') ? 'INNINGS' : 'MATCH', team, innings });
  }
  if (/\b(how many extras|total extras)\b/.test(text)) {
    return makePlan({ intent: 'EXTRAS_COUNT', scope: team ? 'TEAM' : innings || text.includes('this innings') ? 'INNINGS' : 'MATCH', team, innings });
  }

  // Recent dismissal / kaun out hua
  if (/\b(who got out most recently|who got out last|kaun out hua|last wicket)\b/.test(text)) {
    return makePlan({ intent: 'RECENT_DISMISSAL', scope: 'INNINGS', innings });
  }

  // Last ball
  if (/\b(what happened on the last ball|last ball pe kya hua|last ball|latest ball|last delivery)\b/.test(text) && !/\bspeed\b/.test(text)) {
    return makePlan({ intent: 'LAST_BALL', scope: 'INNINGS', innings });
  }

  // Last ball speed / fastest delivery
  if (/\b(speed of the last delivery|last ball speed|last delivery speed)\b/.test(text)) {
    return makePlan({ intent: 'LAST_BALL_SPEED', scope: 'INNINGS', innings });
  }
  if (/\b(fastest delivery|fastest ball)\b/.test(text)) {
    return makePlan({ intent: 'FASTEST_DELIVERY', scope: 'MATCH', innings, team });
  }

  // This over / last over / specific over
  if (/\b(this over|current over)\b/.test(text)) {
    return makePlan({ intent: 'THIS_OVER', scope: 'OVER' });
  }
  if (/\b(last over|previous over|last over mein kitne runs)\b/.test(text)) {
    return makePlan({ intent: 'LAST_OVER', scope: 'OVER', innings });
  }
  if (q.overHint !== null && /\b(over|happened|runs)\b/.test(text)) {
    return makePlan({ intent: 'OVER_SUMMARY', scope: 'OVER', over: q.overHint, innings });
  }

  // Last N legal balls
  const lastBallsMatch = /\blast (\d{1,2}) (legal )?balls\b/.exec(text);
  if (lastBallsMatch) {
    const n = Math.min(30, Math.max(1, Number(lastBallsMatch[1])));
    return makePlan({ intent: 'LAST_N_BALLS', scope: 'WINDOW', window: n, innings });
  }

  // Current partnership
  if (/\b(current partnership|partnership)\b/.test(text) && !/\bhighest\b|\bprevious\b/.test(text)) {
    return makePlan({ intent: 'CURRENT_PARTNERSHIP', scope: 'INNINGS' });
  }

  // Powerplay
  if (/\bpowerplay\b/.test(text) && /\bwickets?\b/.test(text)) {
    return makePlan({ intent: 'POWERPLAY_WICKETS', scope: 'INNINGS', team, innings });
  }
  if (/\bpowerplay\b/.test(text) && /\b(runs?|score)\b/.test(text) && !/\bcompare|which team\b/.test(text)) {
    return makePlan({ intent: 'POWERPLAY_RUNS', scope: 'INNINGS', team, innings });
  }

  return null;
}
