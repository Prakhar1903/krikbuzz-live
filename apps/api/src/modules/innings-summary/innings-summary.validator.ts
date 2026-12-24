import { z } from 'zod';
import type {
  InningsHighlight,
  InningsSummaryFacts,
  InningsSummaryStatistics,
} from './innings-summary.types.js';

import { buildDeterministicInningsSummary } from './innings-summary.fallback.js';

// The model edits whole clauses. It never supplies a score, player or result.
const details = ['batting', 'bowling', 'partnership', 'boundaries', 'extras', 'phase'] as const;
export const geminiSummaryHighlightSchema = z.enum(['specific', 'category']);
export const geminiSummaryResponseSchema = z.object({
  headline: z.enum(['score', 'story']),
  narrative: z.array(z.enum(details)).length(3),
  titles: z.array(geminiSummaryHighlightSchema).length(3),
}).strict();

export const geminiSummaryJsonSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['headline', 'narrative', 'titles'],
  properties: {
    headline: { type: 'string', enum: ['score', 'story'] },
    narrative: { type: 'array', minItems: 3, maxItems: 3, items: { type: 'string', enum: details } },
    titles: { type: 'array', minItems: 3, maxItems: 3, items: { type: 'string', enum: ['specific', 'category'] } },
  },
};

export function buildEditorialChoices(s: InningsSummaryStatistics, highlights: readonly InningsHighlight[]) {
  const score = `${s.runs}/${s.wickets}`;
  const top = s.topScorers[0];
  const best = s.bestBowlers[0];
  const pair = s.highestPartnership;
  const phase = s.phases.at(-1);
  const story = buildDeterministicInningsSummary({ statistics: s, highlights }).headline;
  const categoryTitles = {
    batting: 'At the crease', bowling: 'With the ball', partnership: 'In partnership',
    momentum: 'Scoring momentum', result: 'The result', observation: 'In numbers',
  };
  return {
    headline: { score: `${s.battingTeam} post ${score} in ${s.overs} overs`, story },
    opening: `${s.battingTeam} finished on ${score} from ${s.overs} overs.${s.result ? ' ' + s.result.description.replace(/[.]$/, '') + '.' : ''}`,
    narrative: {
      batting: top && top.ballsFaced > 0 ? `${top.name} scored ${top.runs} from ${top.ballsFaced} balls, including ${top.fours} fours and ${top.sixes} sixes.` : null,
      bowling: best ? `For ${s.bowlingTeam}, ${best.name} returned ${best.wickets}/${best.runsConceded} from ${best.overs} overs.` : null,
      partnership: pair ? `${pair.batterNames.join(' and ')} put on ${pair.runs} runs from ${pair.legalBalls} legal balls.` : null,
      boundaries: `The innings included ${s.fours} fours and ${s.sixes} sixes, worth ${s.boundaryRuns} runs.`,
      extras: `Extras accounted for ${s.extras.total} runs, including ${s.extras.wides} in wides and ${s.extras.noBalls} in no-balls.`,
      phase: phase ? `${phase.oversRange} brought ${phase.runs} runs for ${phase.wickets} wickets.` : null,
    },
    titles: highlights.map(h => ({ specific: h.title, category: categoryTitles[h.category], evidence: h.description })),
  };
}

export type SummaryValidationResult =
  | { readonly ok: true; readonly headline: string; readonly summary: string; readonly highlights: readonly InningsHighlight[] }
  | { readonly ok: false; readonly reasonCode: string };

export function validateGeminiInningsSummary(params: {
  readonly rawJsonText: string;
  readonly facts: InningsSummaryFacts;
  readonly statistics: InningsSummaryStatistics;
  readonly baseHighlights: readonly InningsHighlight[];
}): SummaryValidationResult {
  let raw: unknown;
  try {
    raw = JSON.parse(params.rawJsonText);
  } catch {
    return { ok: false, reasonCode: 'MALFORMED_JSON' };
  }
  const parsed = geminiSummaryResponseSchema.safeParse(raw);
  if (!parsed.success) return { ok: false, reasonCode: 'SCHEMA_VALIDATION_FAILED' };
  const plan = parsed.data;
  const choices = buildEditorialChoices(params.statistics, params.baseHighlights);
  const lines = plan.narrative.map(key => choices.narrative[key]);
  if (new Set(lines).size !== 3 || lines.includes(null) || choices.titles.length !== 3) {
    return { ok: false, reasonCode: 'INVALID_EDITORIAL_SELECTION' };
  }
  return {
    ok: true,
    headline: choices.headline[plan.headline],
    summary: [choices.opening, ...lines].join(' '),
    highlights: params.baseHighlights.map((h, i) => ({
      ...h, title: choices.titles[i]![plan.titles[i]!],
    })),
  };
}
