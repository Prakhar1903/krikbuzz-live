import type {
  InningsHighlight,
  InningsSummaryStatistics,
} from './innings-summary.types.js';

export interface DeterministicInningsRecap {
  readonly headline: string;
  readonly summary: string;
  readonly highlights: readonly InningsHighlight[];
}

export function buildDeterministicInningsSummary(params: {
  readonly statistics: InningsSummaryStatistics;
  readonly highlights: readonly InningsHighlight[];
}): DeterministicInningsRecap {
  const { statistics: s, highlights } = params;

  const scoreStr = `${s.runs}/${s.wickets}`;
  let headline: string;
  if (s.innings === 2 && s.result) {
    if (s.result.outcome === 'win') {
      headline =
        s.result.winnerTeamId === s.battingTeamId
          ? `${s.battingTeam} chase ${s.target ?? s.runs} to win`
          : `${s.bowlingTeam} defend target to beat ${s.battingTeam}`;
    } else {
      headline = `${s.battingTeam} and ${s.bowlingTeam} finish level`;
    }
  } else if (s.endReason === 'all_out') {
    headline = `${s.bowlingTeam} bowl ${s.battingTeam} out for ${s.runs}`;
  } else if (s.runs >= 180) {
    headline = `${s.battingTeam} power to ${scoreStr} in ${s.overs} overs`;
  } else if (s.runs < 120) {
    headline = `${s.bowlingTeam} restrict ${s.battingTeam} to ${scoreStr}`;
  } else {
    headline = `${s.battingTeam} post ${scoreStr} in ${s.overs} overs`;
  }

  const sentences: string[] = [];
  if (s.innings === 2 && s.result) {
    sentences.push(
      `${s.battingTeam} finished on ${scoreStr} in ${s.overs} overs (${s.runRate} RPO). ${s.result.description}.`,
    );
  } else {
    sentences.push(
      `${s.battingTeam} posted ${scoreStr} from ${s.overs} overs at ${s.runRate} runs per over, hitting ${s.fours} fours and ${s.sixes} sixes.`,
    );
  }

  if (s.topScorers.length === 1) {
    const top = s.topScorers[0]!;
    sentences.push(
      `${top.name} top-scored with ${top.runs} off ${top.ballsFaced} balls (SR ${top.strikeRate}).`,
    );
  } else if (s.topScorers.length > 1) {
    const names = s.topScorers.map((t) => t.name).join(' and ');
    sentences.push(`${names} shared the top score with ${s.topScorers[0]!.runs} runs each.`);
  }

  if (s.bestBowlers.length === 1) {
    const bb = s.bestBowlers[0]!;
    sentences.push(
      `For ${s.bowlingTeam}, ${bb.name} returned ${bb.wickets}/${bb.runsConceded} from ${bb.overs} overs.`,
    );
  }

  return {
    headline,
    summary: sentences.join(' '),
    highlights,
  };
}
