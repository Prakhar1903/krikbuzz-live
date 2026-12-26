import { renderFallbackCommentary } from '../commentary/commentary.fallback.js';
import { COMMENTARY_MAX_CODE_POINTS } from '../commentary/commentary.schemas.js';
import type { CommentaryFacts } from '../commentary/commentary.types.js';

export const GRANITE_INPUT_NEURONS_PER_M = 1542;
export const GRANITE_OUTPUT_NEURONS_PER_M = 10158;

export interface GranitePhraseChoice {
  readonly id: number;
  readonly template: string;
}

export interface GranitePhrasePrompt {
  readonly mode: 'single' | 'pair';
  readonly systemInstruction: string;
  readonly prompt: string;
  readonly choicesBySeq: ReadonlyMap<number, readonly GranitePhraseChoice[]>;
  readonly responseFormat: Readonly<Record<string, unknown>>;
}

export interface GraniteSelectionResult {
  readonly seq: number;
  readonly ok: boolean;
  readonly selectedId: number | null;
  readonly text: string;
  readonly template: string | null;
  readonly source: 'ai' | 'fallback';
  readonly reason: 'ok' | 'invalid_json' | 'missing_key' | 'invalid_id' | 'out_of_range' | 'too_long';
}

function formatTotalRuns(n: number): string {
  return `${n} ${n === 1 ? 'run' : 'runs'}`;
}

/**
 * Returns server-approved, 100% fact-grounded commentary templates for a single
 * delivery. Zero unsupported shot types, fielding actions, or bowling
 * assumptions are included. Player names and Free-Hit prefix are inserted
 * deterministically by the server only after numeric ID validation succeeds.
 */
export function getCompatiblePhraseTemplates(f: CommentaryFacts): readonly string[] {
  switch (f.outcome) {
    case 'dot':
      return [
        '{BOWLER} to {BATTER}, no run.',
        'Dot ball — {BATTER} does not score off {BOWLER}.',
        'No run for {BATTER} against {BOWLER}.',
        '{BATTER} faces {BOWLER} for no run.',
        'Scoreless delivery from {BOWLER} to {BATTER}.',
      ];
    case 'single':
      return [
        '{BOWLER} to {BATTER}, single taken.',
        'One run off the bat for {BATTER} against {BOWLER}.',
        '{BATTER} scores a single off {BOWLER}.',
        '{BATTER} adds one run off {BOWLER}.',
        'Single off {BOWLER} as {BATTER} gets one run.',
      ];
    case 'two':
      return [
        '{BOWLER} to {BATTER}, two runs.',
        'Two runs off the bat for {BATTER} against {BOWLER}.',
        '{BATTER} takes two runs off {BOWLER}.',
        'A pair of runs for {BATTER} off {BOWLER}.',
      ];
    case 'three':
      return [
        '{BOWLER} to {BATTER}, three runs.',
        'Three runs off the bat for {BATTER} against {BOWLER}.',
        '{BATTER} takes three runs off {BOWLER}.',
        '{BATTER} adds three to the total off {BOWLER}.',
      ];
    case 'four_non_boundary':
      return [
        '{BOWLER} to {BATTER}, four runs, all run.',
        'Four runs without a boundary for {BATTER} off {BOWLER}.',
        '{BATTER} completes four all-run off {BOWLER}.',
      ];
    case 'four':
      return [
        'FOUR! {BATTER} hits a boundary off {BOWLER}.',
        '{BOWLER} to {BATTER}, four runs to the boundary!',
        'Four runs! {BATTER} reaches the boundary off {BOWLER}.',
        'Boundary for four — {BATTER} scores four off {BOWLER}.',
      ];
    case 'six':
      return [
        'SIX! {BATTER} hits a six off {BOWLER}!',
        '{BOWLER} to {BATTER}, six runs!',
        'Six runs! {BATTER} clears the boundary off {BOWLER}.',
        'Maximum! {BATTER} scores six off {BOWLER}.',
      ];
    case 'wicket':
      if (f.wicketType === 'bowled') {
        return [
          'BOWLED! {BOWLER} dismisses {BATTER}!',
          'WICKET! {BATTER} is bowled by {BOWLER}.',
          'Out bowled — {BOWLER} gets {BATTER}!',
        ];
      }
      if (f.wicketType === 'lbw') {
        return [
          'OUT! {BATTER} is lbw to {BOWLER}!',
          'WICKET! {BATTER} is out lbw off {BOWLER}.',
          'LBW! {BOWLER} dismisses {BATTER}.',
        ];
      }
      if (f.wicketType === 'caught') {
        return [
          'WICKET! {BATTER} is caught off {BOWLER}!',
          'CAUGHT! {BOWLER} dismisses {BATTER}.',
          'Out caught — {BATTER} falls to {BOWLER}!',
        ];
      }
      return [
        'WICKET! {BOWLER} dismisses {BATTER}!',
        'OUT! {BATTER} is dismissed off {BOWLER}.',
        'Wicket for {BOWLER} as {BATTER} is out!',
      ];
    case 'wide': {
      const amt = formatTotalRuns(f.totalRuns);
      return [
        `Wide from {BOWLER}, ${amt} added.`,
        `Wide ball by {BOWLER} — ${amt} to the total.`,
        `{BOWLER} bowls a wide, ${amt} added.`,
      ];
    }
    case 'bye': {
      const amt = formatTotalRuns(f.totalRuns);
      return [
        `{BOWLER} to {BATTER}, ${amt} as byes.`,
        `Byes signalled — ${amt} added off {BOWLER} to {BATTER}.`,
        `${amt} in byes as {BATTER} faces {BOWLER}.`,
      ];
    }
    case 'leg_bye': {
      const amt = formatTotalRuns(f.totalRuns);
      return [
        `{BOWLER} to {BATTER}, ${amt} in leg-byes.`,
        `Leg-byes signalled — ${amt} added off {BOWLER} to {BATTER}.`,
        `${amt} in leg-byes as {BATTER} faces {BOWLER}.`,
      ];
    }
    case 'no_ball': {
      if (f.boundary === 6) {
        return [
          'No-ball and SIX! {BATTER} hits {BOWLER} for six!',
          'No-ball by {BOWLER} and {BATTER} scores a six!',
        ];
      }
      if (f.boundary === 4) {
        return [
          'No-ball and FOUR! {BATTER} hits {BOWLER} for four!',
          'No-ball by {BOWLER} and {BATTER} scores a four!',
        ];
      }
      if (f.runsOffBat === 0) {
        return [
          `No-ball from {BOWLER} to {BATTER}, ${formatTotalRuns(f.totalRuns)} total.`,
          `No-ball called against {BOWLER} facing {BATTER}, ${formatTotalRuns(f.totalRuns)}.`,
        ];
      }
      const bat = formatTotalRuns(f.runsOffBat);
      return [
        `No-ball from {BOWLER}, {BATTER} scores ${bat} off the bat.`,
        `No-ball by {BOWLER}; {BATTER} adds ${bat} off the bat.`,
      ];
    }
    case 'other': {
      const amt = formatTotalRuns(f.totalRuns);
      return [
        `{BOWLER} to {BATTER}, ${amt} added.`,
        `${amt} added as {BATTER} faces {BOWLER}.`,
      ];
    }
  }
}

/**
 * Rotates compatible candidates and deprioritizes recently used templates so
 * Granite naturally varies phrasing without sacrificing groundedness.
 */
export function selectRotatedCandidates(
  f: CommentaryFacts,
  recentTemplates: readonly string[] = [],
  maxChoices = 4,
): readonly string[] {
  const all = getCompatiblePhraseTemplates(f);
  if (all.length <= 2) return all;

  const recentSet = new Set(recentTemplates);
  const fresh = all.filter((t) => !recentSet.has(t));
  // Rotate starting offset deterministically by seq when multiple fresh options exist.
  const offset = fresh.length > 1 ? f.seq % fresh.length : 0;
  const rotatedFresh = [...fresh.slice(offset), ...fresh.slice(0, offset)];
  const cap = Math.min(all.length, Math.max(2, maxChoices));

  // If >= 2 fresh choices exist, omit recently-used templates to prevent consecutive repeats
  // and trim unnecessary prompt tokens.
  if (rotatedFresh.length >= 2) {
    return rotatedFresh.slice(0, cap);
  }

  // Otherwise pad up to 2 choices using least-recently-used templates first.
  const used = all
    .filter((t) => recentSet.has(t))
    .sort((a, b) => recentTemplates.lastIndexOf(a) - recentTemplates.lastIndexOf(b));
  return [...rotatedFresh, ...used].slice(0, 2);
}

export function buildGranitePhrasePrompt(
  factsList: readonly CommentaryFacts[],
  recentTemplates: readonly string[] = [],
): GranitePhrasePrompt {
  if (factsList.length !== 1 && factsList.length !== 2) {
    throw new Error('Granite phrase prompt supports 1 (single) or 2 (pair) deliveries.');
  }

  const choicesBySeq = new Map<number, readonly GranitePhraseChoice[]>();
  const batchRecent = [...recentTemplates];
  for (const f of factsList) {
    const templates = selectRotatedCandidates(f, batchRecent, 4);
    choicesBySeq.set(
      f.seq,
      templates.map((template, id) => ({ id, template })),
    );
    if (templates[0]) {
      batchRecent.push(templates[0]);
    }
  }

  if (factsList.length === 1) {
    const f = factsList[0]!;
    const choices = choicesBySeq.get(f.seq)!;
    const lines = choices.map((c) => `${c.id}: ${c.template}`).join('\n');
    return {
      mode: 'single',
      systemInstruction: 'Select one commentary ID. Return JSON {"id":N} only.',
      prompt: `Select one ID. Return JSON {"id":N} only.\nBall ${f.label} (${f.outcome}, ${f.scoreAfterRuns}/${f.scoreAfterWickets})\n${lines}`,
      choicesBySeq,
      responseFormat: {
        type: 'json_schema',
        json_schema: {
          type: 'object',
          properties: { id: { type: 'integer', minimum: 0, maximum: choices.length - 1 } },
          required: ['id'],
          additionalProperties: false,
        },
      },
    };
  }

  const [fA, fB] = factsList as [CommentaryFacts, CommentaryFacts];
  const cA = choicesBySeq.get(fA.seq)!;
  const cB = choicesBySeq.get(fB.seq)!;
  const blockA = `[a] ${fA.label} (${fA.outcome})\n` + cA.map((c) => `${c.id}: ${c.template}`).join('\n');
  const blockB = `[b] ${fB.label} (${fB.outcome})\n` + cB.map((c) => `${c.id}: ${c.template}`).join('\n');

  return {
    mode: 'pair',
    systemInstruction: 'Select one ID per ball. Return JSON {"a":N,"b":N} only.',
    prompt: `Select one ID per ball. Return JSON {"a":N,"b":N} only.\n${blockA}\n${blockB}`,
    choicesBySeq,
    responseFormat: {
      type: 'json_schema',
      json_schema: {
        type: 'object',
        properties: {
          a: { type: 'integer', minimum: 0, maximum: cA.length - 1 },
          b: { type: 'integer', minimum: 0, maximum: cB.length - 1 },
        },
        required: ['a', 'b'],
        additionalProperties: false,
      },
    },
  };
}

function renderTemplate(template: string, f: CommentaryFacts): string {
  return (
    (f.isFreeHit ? 'Free hit: ' : '') +
    template
      .replace(/\{BATTER\}/g, () => f.batterName)
      .replace(/\{BOWLER\}/g, () => f.bowlerName)
  );
}

export function validateAndRenderGranitePhraseSelection(
  rawJsonText: string,
  factsList: readonly CommentaryFacts[],
  prompt: GranitePhrasePrompt,
): GraniteSelectionResult[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJsonText.trim());
  } catch {
    return factsList.map((f) => ({
      seq: f.seq,
      ok: false,
      selectedId: null,
      text: renderFallbackCommentary(f),
      template: null,
      source: 'fallback',
      reason: 'invalid_json',
    }));
  }

  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    return factsList.map((f) => ({
      seq: f.seq,
      ok: false,
      selectedId: null,
      text: renderFallbackCommentary(f),
      template: null,
      source: 'fallback',
      reason: 'invalid_json',
    }));
  }

  const record = parsed as Record<string, unknown>;
  const keys = prompt.mode === 'single' ? ['id'] : ['a', 'b'];

  return factsList.map((f, index) => {
    const key = keys[index]!;
    if (!(key in record)) {
      return {
        seq: f.seq,
        ok: false,
        selectedId: null,
        text: renderFallbackCommentary(f),
        template: null,
        source: 'fallback',
        reason: 'missing_key',
      };
    }

    const rawId = record[key];
    if (typeof rawId !== 'number' || !Number.isInteger(rawId)) {
      return {
        seq: f.seq,
        ok: false,
        selectedId: null,
        text: renderFallbackCommentary(f),
        template: null,
        source: 'fallback',
        reason: 'invalid_id',
      };
    }

    const choices = prompt.choicesBySeq.get(f.seq) ?? [];
    const choice = choices.find((c) => c.id === rawId);
    if (!choice) {
      return {
        seq: f.seq,
        ok: false,
        selectedId: rawId,
        text: renderFallbackCommentary(f),
        template: null,
        source: 'fallback',
        reason: 'out_of_range',
      };
    }

    const text = renderTemplate(choice.template, f);
    if (Array.from(text).length > COMMENTARY_MAX_CODE_POINTS) {
      return {
        seq: f.seq,
        ok: false,
        selectedId: rawId,
        text: renderFallbackCommentary(f),
        template: null,
        source: 'fallback',
        reason: 'too_long',
      };
    }

    return {
      seq: f.seq,
      ok: true,
      selectedId: rawId,
      text,
      template: choice.template,
      source: 'ai',
      reason: 'ok',
    };
  });
}

export function computeGraniteNeurons(
  promptTokens: number,
  completionTokens: number,
): number {
  const neurons =
    (promptTokens / 1_000_000) * GRANITE_INPUT_NEURONS_PER_M +
    (completionTokens / 1_000_000) * GRANITE_OUTPUT_NEURONS_PER_M;
  return Math.round(neurons * 1_000_000) / 1_000_000;
}

export function estimateGraniteDailyNeurons(params: {
  readonly deliveriesPerDay: number;
  readonly batchSize: 1 | 2;
  readonly avgInputTokensPerCall: number;
  readonly avgOutputTokensPerCall: number;
  readonly retryRate: number;
}): {
  readonly requestsPerDay: number;
  readonly inputTokensPerDay: number;
  readonly outputTokensPerDay: number;
  readonly neuronsPerDay: number;
} {
  const baseRequests = Math.ceil(params.deliveriesPerDay / params.batchSize);
  const requestsPerDay = Math.ceil(baseRequests * (1 + params.retryRate));
  const inputTokensPerDay = requestsPerDay * params.avgInputTokensPerCall;
  const outputTokensPerDay = requestsPerDay * params.avgOutputTokensPerCall;
  const neuronsPerDay =
    (inputTokensPerDay / 1_000_000) * GRANITE_INPUT_NEURONS_PER_M +
    (outputTokensPerDay / 1_000_000) * GRANITE_OUTPUT_NEURONS_PER_M;

  return {
    requestsPerDay,
    inputTokensPerDay,
    outputTokensPerDay,
    neuronsPerDay: Math.round(neuronsPerDay * 100) / 100,
  };
}
