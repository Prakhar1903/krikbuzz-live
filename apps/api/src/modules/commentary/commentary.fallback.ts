import type { CommentaryFacts } from './commentary.types.js';

function pickDeterministic<T>(items: readonly T[], seq: number): T {
  const idx = Math.abs(Math.trunc(seq)) % items.length;
  return items[idx]!;
}

function pluralRuns(n: number): string {
  return n === 1 ? '1 run' : `${n} runs`;
}

export function renderFallbackCommentary(facts: CommentaryFacts): string {
  const batter = facts.batterName;
  const bowler = facts.bowlerName;
  const fhPrefix = facts.isFreeHit ? 'Free hit: ' : '';

  if (facts.isWicket) {
    switch (facts.wicketType) {
      case 'bowled':
        return pickDeterministic(
          [
            `BOWLED! ${bowler} removes ${batter}.`,
            `WICKET! ${bowler} bowls ${batter}.`,
          ],
          facts.seq,
        );
      case 'lbw':
        return pickDeterministic(
          [
            `OUT! ${batter} is trapped lbw by ${bowler}.`,
            `WICKET! ${bowler} gets ${batter} lbw.`,
          ],
          facts.seq,
        );
      case 'caught':
        return pickDeterministic(
          [
            `OUT! ${batter} is caught off ${bowler}.`,
            `WICKET! ${bowler} dismisses ${batter}, caught.`,
          ],
          facts.seq,
        );
      default:
        return `WICKET! ${batter} is out off ${bowler}.`;
    }
  }

  if (facts.extrasType === 'wide') {
    const extraDetail =
      facts.totalRuns === 1
        ? '1 wide added.'
        : `${facts.totalRuns} wides added to ${facts.battingTeam}.`;
    return `${fhPrefix}Wide from ${bowler}, ${extraDetail}`;
  }

  if (facts.extrasType === 'no_ball') {
    if (facts.boundary === 6) {
      return `${fhPrefix}No-ball and SIX! ${batter} clears the rope off ${bowler}.`;
    }
    if (facts.boundary === 4) {
      return `${fhPrefix}No-ball and FOUR! ${batter} finds the boundary off ${bowler}.`;
    }
    if (facts.runsOffBat > 0) {
      return `${fhPrefix}No-ball from ${bowler}, ${batter} adds ${pluralRuns(facts.runsOffBat)} off the bat.`;
    }
    return `${fhPrefix}No-ball from ${bowler}, ${pluralRuns(facts.totalRuns)} added.`;
  }

  if (facts.extrasType === 'bye') {
    return `${fhPrefix}${facts.totalRuns === 1 ? 'One bye' : `${facts.totalRuns} byes`} added to ${facts.battingTeam}.`;
  }

  if (facts.extrasType === 'leg_bye') {
    return `${fhPrefix}${facts.totalRuns === 1 ? 'One leg-bye' : `${facts.totalRuns} leg-byes`} added to ${facts.battingTeam}.`;
  }

  if (facts.boundary === 6) {
    return pickDeterministic(
      [
        `${fhPrefix}SIX! ${batter} clears the boundary off ${bowler}.`,
        `${fhPrefix}Over the rope for six from ${batter} off ${bowler}!`,
      ],
      facts.seq,
    );
  }

  if (facts.boundary === 4) {
    return pickDeterministic(
      [
        `${fhPrefix}FOUR! ${batter} finds the boundary off ${bowler}.`,
        `${fhPrefix}Four runs for ${batter} off ${bowler}, into the boundary.`,
      ],
      facts.seq,
    );
  }

  if (facts.outcome === 'dot') {
    return pickDeterministic(
      [
        `${fhPrefix}${bowler} to ${batter}, no run.`,
        `${fhPrefix}No run for ${batter} off ${bowler}.`,
      ],
      facts.seq,
    );
  }

  if (facts.outcome === 'single') {
    return pickDeterministic(
      [
        `${fhPrefix}${batter} picks up a single off ${bowler}.`,
        `${fhPrefix}One run added by ${batter} off ${bowler}.`,
      ],
      facts.seq,
    );
  }

  if (facts.outcome === 'two') {
    return `${fhPrefix}${batter} collects two runs off ${bowler}.`;
  }

  if (facts.outcome === 'three') {
    return `${fhPrefix}${batter} takes three runs off ${bowler}.`;
  }

  if (facts.outcome === 'four_non_boundary') {
    return `${fhPrefix}${batter} runs four off ${bowler}.`;
  }

  return `${fhPrefix}${bowler} to ${batter}, ${pluralRuns(facts.totalRuns)} added.`;
}
