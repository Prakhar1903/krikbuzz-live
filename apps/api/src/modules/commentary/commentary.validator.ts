import { COMMENTARY_MAX_CODE_POINTS, type CommentaryModelItem } from './commentary.schemas.js';
import type { CommentaryFacts } from './commentary.types.js';

// Generate only clauses that are true for this delivery. The model can vary
// the phrasing and emphasis, but cannot introduce a new cricket fact.
function outcomePhrases(f: CommentaryFacts): string[] {
  switch (f.outcome) {
    case 'dot':
      return ['no run.', 'no run from that delivery.', 'a dot ball.'];
    case 'single':
      return ['a single.', 'one run off the bat.'];
    case 'two':
      return ['two runs.', 'a couple off the bat.'];
    case 'three':
      return ['three runs.', 'three off the bat.'];
    case 'four_non_boundary':
      return ['four runs, all run.', 'four without a boundary.'];
    case 'four':
      return ['FOUR!', 'away to the boundary for four!'];
    case 'six':
      return ['SIX!', 'over the rope for six!'];
    case 'wicket':
      switch (f.wicketType) {
        case 'bowled':
          return ['bowled!', 'WICKET! Bowled.'];
        case 'lbw':
          return ['out lbw!', 'WICKET! Trapped lbw.'];
        case 'caught':
          return ['caught!', 'WICKET! Caught.'];
        default:
          return ['out!', 'a wicket!'];
      }
    case 'wide':
    case 'bye':
    case 'leg_bye': {
      const kind = f.outcome === 'leg_bye' ? 'leg-bye' : f.outcome;
      const extras = f.totalRuns === 1 ? `one ${kind}` : `${f.totalRuns} ${kind}s`;
      return [`${extras}.`, `${extras} added to the total.`];
    }
    case 'no_ball': {
      const bat =
        f.boundary === 6
          ? 'SIX!'
          : f.boundary === 4
            ? 'FOUR!'
            : f.runsOffBat === 0
              ? 'no runs off the bat.'
              : `${f.runsOffBat} ${f.runsOffBat === 1 ? 'run' : 'runs'} off the bat.`;
      return [`no-ball, ${bat}`, `no-ball and ${bat}`];
    }
    case 'other':
      return [`${f.totalRuns} ${f.totalRuns === 1 ? 'run' : 'runs'} added.`];
  }
}

export function commentaryChoices(f: CommentaryFacts) {
  const openings = ['{BOWLER} to {BATTER}, ', '{BATTER} faces {BOWLER} — '];
  const endings = outcomePhrases(f);
  const alternatives: string[] = [];
  switch (f.outcome) {
    case 'six':
      alternatives.push('SIX! {BATTER} clears the boundary off {BOWLER}!');
      break;
    case 'four':
      alternatives.push('FOUR! {BATTER} finds the boundary off {BOWLER}.');
      break;
    case 'single':
      alternatives.push('{BATTER} takes a single off {BOWLER}.');
      break;
    case 'dot':
      alternatives.push('No run for {BATTER} off {BOWLER}.');
      break;
    case 'wicket':
      if (f.wicketType === 'bowled') alternatives.push('BOWLED! {BOWLER} removes {BATTER}.');
      if (f.wicketType === 'lbw') alternatives.push('OUT! {BATTER} is trapped lbw by {BOWLER}.');
      if (f.wicketType === 'caught') alternatives.push('WICKET! {BATTER} is caught off {BOWLER}.');
  }
  return { openings, endings, alternatives };
}

export function validateAndRenderCommentary(
  item: CommentaryModelItem,
  facts: CommentaryFacts,
): { readonly ok: true; readonly text: string } | { readonly ok: false } {
  if (item.seq !== facts.seq) return { ok: false };
  const { openings, endings, alternatives } = commentaryChoices(facts);
  const allowed =
    alternatives.includes(item.line) ||
    openings.some((start) => endings.some((end) => item.line === start + end));
  if (!allowed) return { ok: false };

  const text =
    (facts.isFreeHit ? 'Free hit: ' : '') +
    item.line
      .replace('{BATTER}', () => facts.batterName)
      .replace('{BOWLER}', () => facts.bowlerName);
  if (Array.from(text).length > COMMENTARY_MAX_CODE_POINTS) return { ok: false };
  return { ok: true, text };
}
