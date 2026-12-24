import type { FinalizedDelivery } from '../cricket/types.js';
import {
  applyDelivery,
  createInitialMatchState,
  createNextCycleState,
  createSeededRng,
  DEMO_MATCH_CONFIG,
  generateDeliveryOutcome,
  generateSimulatedTracking,
  getPlayer,
} from '../cricket/index.js';

export const GRANITE_INPUT_NEURONS_PER_MILLION = 1_542;
export const GRANITE_OUTPUT_NEURONS_PER_MILLION = 10_158;
export const WORKERS_AI_FREE_NEURONS_PER_DAY = 10_000;
export const GRANITE_BENCHMARK_SEED = 20_261_224;
export const BENCHMARK_DELIVERY_CADENCE_MS = 2_500;

const SYNTHETIC_NAMES: Readonly<Record<'india' | 'australia', readonly string[]>> = {
  india: [
    'Ari',
    'Mira Chen',
    'Noah-James Reed',
    "Sam O'Neill",
    'Avery Thornfield-Smythe',
    'Rin',
    'Zoya A. Khan',
    'Maxwell-Quinn',
    'Eli',
    'Kai',
    'Leah',
  ],
  australia: [
    'Theo',
    'Nina Foster',
    'Luca-Marie Bell',
    "Jules O'Brien",
    'Isla Weatherby-Smith',
    'Ash',
    'Tara Q. Wells',
    'Finn-Ryan',
    'Pax',
    'Milo',
    'Eden',
  ],
};

export interface BenchmarkDelivery {
  readonly id: string;
  readonly seq: number;
  readonly cycleNumber: number;
  readonly innings: 1 | 2;
  readonly over: number;
  readonly ball: number;
  readonly batterId: string;
  readonly batterName: string;
  readonly bowlerId: string;
  readonly bowlerName: string;
  readonly runsOffBat: number;
  readonly completedRuns: number;
  readonly penaltyRuns: number;
  readonly extras: number;
  readonly extrasType: string | null;
  readonly totalRuns: number;
  readonly isLegal: boolean;
  readonly boundary: 4 | 6 | null;
  readonly isWicket: boolean;
  readonly wicketType: string | null;
  readonly isFreeHit: boolean;
  readonly tracking: FinalizedDelivery['tracking'];
  readonly inningsEnded: boolean;
  readonly matchEnded: boolean;
}

export type PromptStrategy =
  'natural' | 'compact' | 'json' | 'entity' | 'compact-local' | 'json-local';

export type BenchmarkEventCategory =
  | 'dot'
  | 'single'
  | 'two'
  | 'three'
  | 'four'
  | 'six'
  | 'wide-running'
  | 'no-ball-bat-runs'
  | 'bye'
  | 'leg-bye'
  | 'free-hit'
  | 'wicket-caught'
  | 'wicket-bowled'
  | 'wicket-lbw'
  | 'innings-ending'
  | 'match-ending';

export interface BenchmarkResponseMapping {
  readonly modelId: string;
  readonly deliveryId: string;
  readonly matchId: 'granite-benchmark-synthetic';
  readonly cycleNumber: number;
  readonly innings: 1 | 2;
  readonly sequence: number;
  readonly batterId: string;
  readonly bowlerId: string;
}

export const BENCHMARK_EVENT_CATEGORIES: readonly BenchmarkEventCategory[] = [
  'dot',
  'single',
  'two',
  'three',
  'four',
  'six',
  'wide-running',
  'no-ball-bat-runs',
  'bye',
  'leg-bye',
  'free-hit',
  'wicket-caught',
  'wicket-bowled',
  'wicket-lbw',
  'innings-ending',
  'match-ending',
];

export interface CommentaryLine {
  readonly id: string;
  readonly text: string;
}

export interface CommentaryLineValidation {
  readonly id: string;
  readonly text: string | null;
  readonly accepted: boolean;
  readonly reasons: readonly string[];
}

export interface CommentaryBatchValidation {
  readonly lines: readonly CommentaryLineValidation[];
  readonly errors: readonly string[];
  readonly parsedCount: number;
  readonly acceptedCount: number;
  readonly expectedCount: number;
}

export interface BenchmarkEntity {
  readonly name: string;
  readonly role: 'batter' | 'bowler';
}

export interface BatchCostProjection {
  readonly deliveryCount: number;
  readonly batchSize: number;
  readonly fullBatches: number;
  readonly partialBatchSize: number;
  readonly baseRequests: number;
  readonly retryRequests: number;
  readonly totalRequests: number;
  readonly promptTokens: number;
  readonly completionTokens: number;
  readonly estimatedNeurons: number;
  readonly remainingDailyNeurons: number;
}

export interface BatchLatencyProjection {
  readonly configuredBatchSize: number;
  readonly effectiveBatchSize: number;
  readonly requestsPerMinute: number;
  readonly requestsPerHour: number;
  readonly requestsPerDay: number;
  readonly earliestBallWaitMs: number;
  readonly averageQueueDelayMs: number;
  readonly averageCommentaryDelayMs: number;
  readonly p95CommentaryDelayMs: number;
}

export interface QueueRecoveryProjection {
  readonly outageMs: number;
  readonly queuedRequestsAtRecovery: number;
  readonly serviceRatePerSecond: number;
  readonly incomingRatePerSecond: number;
  readonly queueRecoveryMs: number | null;
  readonly queueGrowsAfterRecovery: boolean;
}

export function generateSyntheticBenchmarkDeliveries(
  count: number = 1_000,
  seed: number = GRANITE_BENCHMARK_SEED,
): BenchmarkDelivery[] {
  if (!Number.isInteger(count) || count < 1_000 || count > 100_000) {
    throw new Error('Synthetic benchmark delivery count must be between 1000 and 100000.');
  }
  if (!Number.isInteger(seed) || seed < 0 || seed > 0xffff_ffff) {
    throw new Error('Synthetic benchmark seed must be an unsigned 32-bit integer.');
  }

  const config = { ...DEMO_MATCH_CONFIG, matchId: 'granite-benchmark-synthetic' };
  const deliveries: BenchmarkDelivery[] = [];
  let state = createInitialMatchState(config, 1);
  let rng = createSeededRng(seed);
  let consecutiveIllegal = 0;
  let sequence = 0;
  let attempts = 0;

  while (deliveries.length < count) {
    attempts += 1;
    if (attempts > count * 2) {
      throw new Error('Cricket simulator exceeded the bounded synthetic fixture generation limit.');
    }

    if (state.status === 'completed') {
      state = createNextCycleState(state, config);
      rng = createSeededRng((seed + state.cycleNumber * 7_919) >>> 0);
      consecutiveIllegal = 0;
    }

    const bowler = getPlayer(state.currentInningsState.currentBowlerId);
    const outcome = generateDeliveryOutcome(state, rng, undefined, {
      consecutiveIllegalDeliveries: consecutiveIllegal,
    });
    const tracking = generateSimulatedTracking(outcome, bowler.bowlingStyle, rng);
    const result = applyDelivery(state, outcome, tracking, config);
    sequence += 1;

    deliveries.push({
      id: `S${sequence}`,
      seq: sequence,
      cycleNumber: state.cycleNumber,
      innings: result.delivery.innings,
      over: result.delivery.over,
      ball: result.delivery.ball,
      batterId: result.delivery.batterId,
      batterName: getSyntheticPlayerName(result.delivery.batterId),
      bowlerId: result.delivery.bowlerId,
      bowlerName: getSyntheticPlayerName(result.delivery.bowlerId),
      runsOffBat: result.delivery.runsOffBat,
      completedRuns: result.delivery.runsRun,
      penaltyRuns: result.delivery.penaltyRuns,
      extras: result.delivery.extras,
      extrasType: result.delivery.extrasType,
      totalRuns: result.delivery.totalRuns,
      isLegal: result.delivery.isLegal,
      boundary: result.delivery.boundary,
      isWicket: result.delivery.isWicket,
      wicketType: result.delivery.wicketType,
      isFreeHit: result.delivery.isFreeHit,
      tracking: result.delivery.tracking,
      inningsEnded: result.events.some((event) => event.type === 'innings_completed'),
      matchEnded: result.matchCompleted !== null,
    });

    consecutiveIllegal = result.delivery.isLegal ? 0 : consecutiveIllegal + 1;
    state = result.state;
  }

  return deliveries;
}

export function summarizeDeliveryCategories(
  deliveries: readonly BenchmarkDelivery[],
): Readonly<Record<string, number>> {
  const counts: Record<string, number> = {};
  for (const delivery of deliveries) {
    const category = delivery.isWicket
      ? `wicket_${delivery.wicketType ?? 'unknown'}`
      : delivery.extrasType
        ? delivery.extrasType
        : delivery.boundary
          ? `boundary_${delivery.boundary}`
          : delivery.totalRuns === 0
            ? 'dot'
            : `${delivery.totalRuns}_run`;
    counts[category] = (counts[category] ?? 0) + 1;
    if (delivery.isFreeHit) counts.free_hit = (counts.free_hit ?? 0) + 1;
    if (delivery.inningsEnded) counts.innings_ending = (counts.innings_ending ?? 0) + 1;
    if (delivery.matchEnded) counts.match_ending = (counts.match_ending ?? 0) + 1;
  }
  return counts;
}

export function getBenchmarkEventCategory(
  delivery: BenchmarkDelivery,
): BenchmarkEventCategory | null {
  if (delivery.matchEnded) return 'match-ending';
  if (delivery.inningsEnded) return 'innings-ending';
  if (delivery.isWicket && delivery.wicketType === 'caught') return 'wicket-caught';
  if (delivery.isWicket && delivery.wicketType === 'bowled') return 'wicket-bowled';
  if (delivery.isWicket && delivery.wicketType === 'lbw') return 'wicket-lbw';
  if (delivery.isFreeHit) return 'free-hit';
  if (delivery.extrasType === 'wide' && delivery.completedRuns > 0) return 'wide-running';
  if (delivery.extrasType === 'no_ball' && delivery.runsOffBat > 0) return 'no-ball-bat-runs';
  if (delivery.extrasType === 'bye') return 'bye';
  if (delivery.extrasType === 'leg_bye') return 'leg-bye';
  if (delivery.boundary === 4) return 'four';
  if (delivery.boundary === 6) return 'six';
  if (delivery.totalRuns === 0) return 'dot';
  if (delivery.totalRuns === 1) return 'single';
  if (delivery.totalRuns === 2) return 'two';
  if (delivery.totalRuns === 3) return 'three';
  return null;
}

export function selectBenchmarkFixtures(
  deliveries: readonly BenchmarkDelivery[],
  trainingFraction: number = 0.7,
): {
  readonly comparison: readonly BenchmarkDelivery[];
  readonly heldOut: readonly BenchmarkDelivery[];
} {
  if (
    deliveries.length < BENCHMARK_EVENT_CATEGORIES.length * 2 ||
    !Number.isFinite(trainingFraction) ||
    trainingFraction <= 0 ||
    trainingFraction >= 1
  ) {
    throw new Error('The benchmark requires disjoint training and held-out delivery pools.');
  }
  const splitIndex = Math.floor(deliveries.length * trainingFraction);
  const training = deliveries.slice(0, splitIndex);
  const heldOutPool = deliveries.slice(splitIndex);
  const selectEachCategory = (pool: readonly BenchmarkDelivery[]): BenchmarkDelivery[] => {
    const selected: BenchmarkDelivery[] = [];
    const used = new Set<number>();
    for (const category of BENCHMARK_EVENT_CATEGORIES) {
      const delivery = pool.find(
        (candidate) =>
          !used.has(candidate.seq) && getBenchmarkEventCategory(candidate) === category,
      );
      if (!delivery) {
        throw new Error(`The synthetic fixture pool is missing the ${category} benchmark case.`);
      }
      selected.push(delivery);
      used.add(delivery.seq);
    }
    return selected;
  };
  const comparison = selectEachCategory(training);
  const heldOut = selectEachCategory(heldOutPool);
  if (comparison.some((row) => heldOut.some((candidate) => candidate.seq === row.seq))) {
    throw new Error('Benchmark training and held-out fixtures overlap.');
  }
  return { comparison, heldOut };
}

export function getSyntheticPlayerName(playerId: string): string {
  const player = getPlayer(playerId);
  const name = SYNTHETIC_NAMES[player.teamId][player.battingOrder - 1];
  if (!name) throw new Error(`Missing synthetic name for player ${playerId}.`);
  return name;
}

export function buildBenchmarkPrompt(
  strategy: PromptStrategy,
  deliveries: readonly BenchmarkDelivery[],
): {
  readonly prompt: string;
  readonly responseFormat?: Readonly<Record<string, unknown>>;
  readonly entityNames: ReadonlyMap<string, BenchmarkEntity>;
  readonly responseIdMap: ReadonlyMap<string, string>;
  readonly deliveryMapping: readonly BenchmarkResponseMapping[];
  readonly includesTrackingFacts: boolean;
} {
  if (deliveries.length < 1 || deliveries.length > 6) {
    throw new Error('Benchmark prompt batches must contain between one and six deliveries.');
  }

  const entityNames = new Map<string, BenchmarkEntity>();
  const responseIdMap = new Map<string, string>();
  const deliveryMapping: BenchmarkResponseMapping[] = [];
  const usesLocalIds = strategy === 'compact-local' || strategy === 'json-local';
  const localRow = (delivery: BenchmarkDelivery, index: number): string => {
    const modelId = String(index + 1);
    responseIdMap.set(modelId, delivery.id);
    deliveryMapping.push({
      modelId,
      deliveryId: delivery.id,
      matchId: 'granite-benchmark-synthetic',
      cycleNumber: delivery.cycleNumber,
      innings: delivery.innings,
      sequence: delivery.seq,
      batterId: delivery.batterId,
      bowlerId: delivery.bowlerId,
    });
    // Keep identities in the local mapping. Never ask the model to repeat source columns.
    const fields = [`runs=${delivery.totalRuns}`];
    if (delivery.extrasType)
      fields.push(`extra=${delivery.extrasType}`, `bat=${delivery.runsOffBat}`);
    if (delivery.boundary !== null) fields.push(`boundary=${delivery.boundary}`);
    if (delivery.wicketType) fields.push(`wicket=${delivery.wicketType}`);
    if (delivery.isFreeHit) fields.push('freehit=1');
    return `${modelId}: ${fields.join(' ')}`;
  };
  const row = (delivery: BenchmarkDelivery, index: number): string => {
    if (usesLocalIds) return localRow(delivery, index);
    if (strategy === 'entity') {
      const batterEntity = `P${index + 1}`;
      const bowlerEntity = `Q${index + 1}`;
      entityNames.set(batterEntity, { name: delivery.batterName, role: 'batter' });
      entityNames.set(bowlerEntity, { name: delivery.bowlerName, role: 'bowler' });
      return [
        delivery.id,
        batterEntity,
        bowlerEntity,
        `BAT=${delivery.runsOffBat}`,
        `TOTAL=${delivery.totalRuns}`,
        `EXTRA=${delivery.extrasType ?? 'NONE'}`,
        `BOUNDARY=${delivery.boundary ?? 'NONE'}`,
        `WICKET=${delivery.wicketType ?? 'NONE'}`,
        `FREEHIT=${delivery.isFreeHit ? 1 : 0}`,
        `LEGAL=${delivery.isLegal ? 1 : 0}`,
        `TRACK=${trackingFields(delivery)}`,
      ].join('|');
    }

    if (strategy === 'natural') {
      return `${delivery.id}|Batter ${delivery.batterName}; bowler ${delivery.bowlerName}; ${delivery.runsOffBat} bat runs; ${delivery.totalRuns} total runs; ${delivery.extrasType ?? 'no extras'}; ${delivery.boundary === null ? 'no boundary' : `boundary ${delivery.boundary}`}; ${delivery.wicketType ?? 'no wicket'}; ${delivery.isFreeHit ? 'free hit' : 'not free hit'}; ${delivery.isLegal ? 'legal' : 'illegal'}; tracking ${trackingFields(delivery)}`;
    }

    return [
      delivery.id,
      delivery.batterName,
      delivery.bowlerName,
      `BAT=${delivery.runsOffBat}`,
      `TOTAL=${delivery.totalRuns}`,
      `EXTRA=${delivery.extrasType ?? 'NONE'}`,
      `BOUNDARY=${delivery.boundary ?? 'NONE'}`,
      `WICKET=${delivery.wicketType ?? 'NONE'}`,
      `FREEHIT=${delivery.isFreeHit ? 1 : 0}`,
      `LEGAL=${delivery.isLegal ? 1 : 0}`,
      `TRACK=${trackingFields(delivery)}`,
    ].join('|');
  };

  const commonRules =
    'Write one useful cricket commentary line for each delivery. Use only facts on that row. ' +
    'Do not invent a shot, fielder, action, score, reaction, or context. No HTML or markdown. ' +
    'Maximum 9 words per line. Return only the requested lines in input order.';
  const rows = deliveries.map(row).join('\n');

  if (strategy === 'json' || strategy === 'json-local') {
    const localIds = deliveries.map((_delivery, index) => String(index + 1));
    return {
      prompt: usesLocalIds
        ? `Cricket commentary. Return JSON lines of id and text. Only the outcome in 2-5 words per ball. No actions, names or equations.\n${rows}`
        : `${commonRules}\nReturn a JSON object with a lines array. Each item must have id and text.\n${rows}`,
      responseFormat: {
        type: 'json_schema',
        json_schema: {
          type: 'object',
          properties: {
            lines: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  id: {
                    type: 'string',
                    ...(usesLocalIds ? { enum: localIds } : {}),
                  },
                  text: { type: 'string' },
                },
                required: ['id', 'text'],
                additionalProperties: false,
              },
            },
          },
          required: ['lines'],
          additionalProperties: false,
        },
      },
      entityNames,
      responseIdMap,
      deliveryMapping,
      includesTrackingFacts: !usesLocalIds,
    };
  }

  if (strategy === 'compact-local') {
    return {
      prompt:
        'Cricket commentary. Convert each ball to a separate ID|phrase line. Only the outcome in 2-5 words. No actions, names or equations.\n' +
        rows,
      entityNames,
      responseIdMap,
      deliveryMapping,
      includesTrackingFacts: false,
    };
  }

  const entityRule =
    strategy === 'entity'
      ? 'Use that row’s P-code for its batter or Q-code for its bowler; never use another row’s code. Format ID|line.'
      : 'Format each line as ID|commentary.';
  const inputLabel =
    strategy === 'natural'
      ? 'One row is one delivery:'
      : strategy === 'entity'
        ? 'ID|batter-code|bowler-code|bat-runs|total-runs|extras|boundary|wicket|free-hit|legal|tracking:'
        : 'ID|batter|bowler|bat-runs|total-runs|extras|boundary|wicket|free-hit|legal|tracking:';
  return {
    prompt: `${commonRules} ${entityRule}\n${inputLabel}\n${rows}`,
    entityNames,
    responseIdMap,
    deliveryMapping,
    includesTrackingFacts: true,
  };
}

function trackingFields(delivery: BenchmarkDelivery): string {
  const tracking = delivery.tracking;
  if (!tracking) return 'NONE';
  return [
    tracking.length,
    tracking.shotType ?? 'NONE',
    tracking.speedKmh,
    tracking.distance ?? 'NONE',
    tracking.shotAngle ?? 'NONE',
    tracking.pitchX,
    tracking.pitchY,
  ].join(',');
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function parseResponseLines(response: string): { lines: CommentaryLine[]; errors: string[] } {
  const trimmed = response.trim();
  if (!trimmed) return { lines: [], errors: ['empty_response'] };

  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      return { lines: [], errors: ['malformed_json'] };
    }
    const rawLines = Array.isArray(parsed)
      ? parsed
      : isRecord(parsed) && Array.isArray(parsed.lines)
        ? parsed.lines
        : null;
    if (!rawLines) return { lines: [], errors: ['unexpected_json_shape'] };

    const lines: CommentaryLine[] = [];
    const errors: string[] = [];
    for (const rawLine of rawLines) {
      if (
        !isRecord(rawLine) ||
        typeof rawLine.id !== 'string' ||
        typeof rawLine.text !== 'string'
      ) {
        errors.push('malformed_json_line');
        continue;
      }
      lines.push({ id: rawLine.id, text: rawLine.text });
    }
    return { lines, errors };
  }

  const lines: CommentaryLine[] = [];
  const errors: string[] = [];
  for (const rawLine of trimmed.split(/\r?\n/)) {
    if (/^\s*ID\s*\|\s*(?:phrase|sentence)\s*$/i.test(rawLine)) continue;
    const numbered = /^\s*(?:ID\s*\|\s*)?(?:Ball\s+)?(\d+):\s*(.+)$/i.exec(rawLine);
    if (numbered) {
      lines.push({ id: numbered[1]!, text: numbered[2]!.trim() });
      continue;
    }
    const separator = rawLine.indexOf('|');
    if (separator <= 0) {
      errors.push('malformed_line');
      continue;
    }
    lines.push({
      id: rawLine.slice(0, separator).trim(),
      text: rawLine.slice(separator + 1).trim(),
    });
  }
  return { lines, errors };
}

function numberWords(text: string): number[] {
  const words: Readonly<Record<string, number>> = {
    zero: 0,
    no: 0,
    one: 1,
    single: 1,
    two: 2,
    couple: 2,
    double: 2,
    three: 3,
    four: 4,
    boundary: 4,
    six: 6,
  };
  const claims: number[] = [];
  const runPattern =
    /\b(zero|one|single|two|couple|double|three|four|six|\d+)\b(?=\s+(?:runs?|off(?: the)? bat|wides?|byes?|leg[- ]byes?|no[- ]balls?|for)\b)/gi;
  for (const match of text.matchAll(runPattern)) {
    const token = match[1]?.toLowerCase();
    if (!token) continue;
    const numeric = /^\d+$/.test(token) ? Number(token) : words[token];
    if (numeric !== undefined) claims.push(numeric);
  }
  if (/\bsingle\b/i.test(text) && !claims.includes(1)) claims.push(1);
  if (/\bdouble\b/i.test(text) && !claims.includes(2)) claims.push(2);
  if (/\b(?:dot ball|no runs?)\b/i.test(text) && !claims.includes(0)) claims.push(0);
  return claims;
}

function validateFactualText(
  text: string,
  delivery: BenchmarkDelivery,
  allNames: readonly string[],
  entityNames: ReadonlyMap<string, BenchmarkEntity>,
  includesTrackingFacts: boolean,
): string[] {
  const errors: string[] = [];
  for (const [entity, name] of entityNames) {
    if (new RegExp(`\\b${entity}\\b`).test(text)) {
      if (
        (name.role === 'batter' && name.name !== delivery.batterName) ||
        (name.role === 'bowler' && name.name !== delivery.bowlerName)
      ) {
        errors.push('cross_delivery_entity');
      } else {
        text = text.replace(new RegExp(`\\b${entity}\\b`, 'g'), name.name);
      }
    }
  }
  for (const match of text.matchAll(/\b[BPQ]\d+\b/g)) {
    if (!entityNames.has(match[0])) errors.push('unknown_entity_reference');
  }
  for (const name of allNames) {
    if (
      name !== delivery.batterName &&
      name !== delivery.bowlerName &&
      new RegExp(
        `(^|[^\\p{L}\\p{N}])${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}($|[^\\p{L}\\p{N}])`,
        'iu',
      ).test(text)
    ) {
      errors.push('wrong_player_identity');
      break;
    }
  }
  const bowlerMentions = [
    ...text.matchAll(
      /\b(?:from|bowled by|bowler)\s+([A-Z][\p{L}\p{N}'-]*(?:\s+[A-Z][\p{L}\p{N}'-]*)?)/gu,
    ),
  ]
    .map((match) => match[1]?.trim())
    .filter((name): name is string => name !== undefined);
  if (bowlerMentions.some((name) => name !== delivery.bowlerName)) {
    errors.push('incorrect_bowler_identity');
  }

  if (/[<>`]|!\[|\]\(|\*\*|__/.test(text)) errors.push('unsupported_markup');
  if (text.length > 160) errors.push('commentary_too_long');
  if ((text.match(/\S+/g) ?? []).length > 9) errors.push('commentary_too_many_words');
  if (/\b(?:analysis|reasoning|as an ai|here is the commentary|prompt)\b/i.test(text)) {
    errors.push('non_commentary_or_reasoning');
  }

  const shotType = includesTrackingFacts ? (delivery.tracking?.shotType ?? '') : '';
  const actionPatterns: readonly {
    readonly pattern: RegExp;
    readonly shotTypes: readonly string[];
  }[] = [
    { pattern: /\b(?:sweeps?|swept|sweep)\b/i, shotTypes: ['sweep'] },
    { pattern: /\b(?:pulls?|pulled|pull shot)\b/i, shotTypes: ['pull'] },
    { pattern: /\b(?:cuts?|cut shot)\b/i, shotTypes: ['cut'] },
    { pattern: /\b(?:cover drive|through the covers)\b/i, shotTypes: ['cover_drive'] },
    { pattern: /\b(?:straight drive|down the ground)\b/i, shotTypes: ['straight_drive'] },
    { pattern: /\b(?:drives?|driving)\b/i, shotTypes: ['cover_drive', 'straight_drive'] },
    { pattern: /\b(?:flicks?|flicked)\b/i, shotTypes: ['flick'] },
    { pattern: /\b(?:lofted|lofts?)\b/i, shotTypes: ['lofted'] },
    { pattern: /\b(?:defends?|defensive shot)\b/i, shotTypes: ['defensive'] },
  ];
  for (const action of actionPatterns) {
    if (action.pattern.test(text) && !action.shotTypes.includes(shotType)) {
      errors.push('unsupported_shot_detail');
      break;
    }
  }

  if (
    /\b(?:advanc(?:e|es|ed|ing)|miss(?:es|ed)?|plays? and misses|outside edge|inside edge)\b/i.test(
      text,
    )
  ) {
    errors.push('unsupported_delivery_action');
  }
  if (/\b(?:to the left|to the right|towards?|toward)\b/i.test(text)) {
    errors.push('unsupported_shot_detail');
  }
  if (
    /\b(?:crowd|stadium|atmosphere|pressure|momentum|partnership|milestone|record-breaking|third consecutive|previous delivery)\b/i.test(
      text,
    )
  ) {
    errors.push('unsupported_match_context');
  }
  const deniesWicket = /\b(?:no|not|without)\s+(?:a\s+)?(?:wicket|dismissal|out)\b/i.test(text);
  if (
    /\b(?:wicket|out|bowled|caught|lbw|leg before)\b/i.test(text) &&
    !delivery.isWicket &&
    !deniesWicket
  ) {
    errors.push('false_wicket_claim');
  }
  if (delivery.isWicket && !/\b(?:wicket|out|bowled|caught|lbw|leg before)\b/i.test(text)) {
    errors.push('missing_wicket_claim');
  }
  if (delivery.isWicket && delivery.wicketType) {
    const wicketTerms: Readonly<Record<string, RegExp>> = {
      bowled: /\bbowled\b/i,
      caught: /\bcaught\b/i,
      lbw: /\b(?:lbw|leg before wicket)\b/i,
    };
    const typePattern = wicketTerms[delivery.wicketType];
    if (typePattern && !typePattern.test(text)) {
      errors.push('incorrect_dismissal_type');
    }
  }
  if (delivery.isFreeHit && /\b(?:wicket|out|bowled|caught|lbw|leg before)\b/i.test(text)) {
    errors.push('invalid_free_hit_wicket_claim');
  }
  if (/\bcaught by\b/i.test(text)) errors.push('invented_fielder');
  if (
    /\b(?:diving catch|stumps? (?:are )?(?:shattered|rattled)|hits? the stumps|beats? the fielder)\b/i.test(
      text,
    )
  ) {
    errors.push('unsupported_delivery_action');
  }
  if (/\bwide(?:s)?\b/i.test(text) && delivery.extrasType !== 'wide') {
    errors.push('incorrect_extras_type');
  }
  if (/\bno[- ]?ball(?:s)?\b/i.test(text) && delivery.extrasType !== 'no_ball') {
    errors.push('incorrect_extras_type');
  }
  if (/\bleg[- ]?byes?\b/i.test(text) && delivery.extrasType !== 'leg_bye') {
    errors.push('incorrect_extras_type');
  }
  if (/\bbyes?\b/i.test(text) && !/\bleg[- ]byes?\b/i.test(text) && delivery.extrasType !== 'bye') {
    errors.push('incorrect_extras_type');
  }
  const claimsFourBoundary =
    /\bboundary\b(?!\s+(?:6|six)\b)|\bfour\s*!|\bfour\s+(?:to|at|through)\s+(?:the\s+)?boundary\b/i.test(
      text,
    );
  const claimsSixBoundary =
    /\bboundary\s+(?:6|six)\b|\bsix\s*!|\bsix\s+(?:to|over)\s+(?:the\s+)?(?:rope|boundary)\b|\bover the rope\b/i.test(
      text,
    );
  if (claimsFourBoundary && delivery.boundary !== 4) {
    errors.push('incorrect_boundary');
  }
  if (claimsSixBoundary && delivery.boundary !== 6) {
    errors.push('incorrect_boundary');
  }
  if (delivery.boundary === 4 && claimsSixBoundary) errors.push('incorrect_boundary');
  if (delivery.boundary === 6 && claimsFourBoundary) errors.push('incorrect_boundary');

  const runClaims = numberWords(text);
  if (claimsFourBoundary && !runClaims.includes(4)) runClaims.push(4);
  if (claimsSixBoundary && !runClaims.includes(6)) runClaims.push(6);
  const attributesRunToBatter =
    /\boff(?: the)? bat\b/i.test(text) ||
    (delivery.extrasType === null &&
      delivery.batterName.length > 0 &&
      new RegExp(
        `\\bfor\\s+${delivery.batterName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`,
        'i',
      ).test(text));
  const namedRunRecipient = text.match(
    /\bfor\s+([A-Z][\p{L}\p{N}'-]*(?:\s+[A-Z][\p{L}\p{N}'-]*)?)/u,
  )?.[1];
  if (
    namedRunRecipient &&
    (namedRunRecipient !== delivery.batterName ||
      (delivery.extrasType !== null && !/\boff(?: the)? bat\b/i.test(text)))
  ) {
    errors.push('incorrect_run_attribution');
  }
  for (const claim of runClaims) {
    if (attributesRunToBatter && claim !== delivery.runsOffBat) {
      errors.push('incorrect_batter_runs');
      break;
    }
    if (!attributesRunToBatter && claim !== delivery.totalRuns && claim !== delivery.runsOffBat) {
      errors.push('incorrect_delivery_runs');
      break;
    }
  }
  if (/\b(?:legal delivery|legal ball)\b/i.test(text) && !delivery.isLegal) {
    errors.push('incorrect_legality_claim');
  }
  if (/\bfree hit\b/i.test(text) && !delivery.isFreeHit) {
    errors.push('incorrect_free_hit_claim');
  }
  if (
    /\b(?:end of (?:the )?innings|innings? (?:ends?|is over))\b/i.test(text) &&
    !delivery.inningsEnded
  ) {
    errors.push('unsupported_innings_transition');
  }
  if (
    /\b(?:match (?:ends?|is over)|game (?:ends?|is over))\b/i.test(text) &&
    !delivery.matchEnded
  ) {
    errors.push('unsupported_match_transition');
  }
  const trackingClaims = includesTrackingFacts
    ? [...text.matchAll(/\b(\d+(?:\.\d+)?)\s*(km\/h|kmh|kph|metres?|meters?|degrees?|°)\b/gi)]
    : [];
  for (const claim of trackingClaims) {
    const value = Number(claim[1]);
    const unit = claim[2]?.toLowerCase();
    const expectedValue =
      unit === 'km/h' || unit === 'kmh' || unit === 'kph'
        ? includesTrackingFacts
          ? delivery.tracking?.speedKmh
          : null
        : unit === 'degree' || unit === 'degrees' || unit === '°'
          ? includesTrackingFacts
            ? delivery.tracking?.shotAngle
            : null
          : /\bpitch\b/i.test(text)
            ? includesTrackingFacts
              ? delivery.tracking?.pitchY
              : null
            : includesTrackingFacts
              ? delivery.tracking?.distance
              : null;
    if (expectedValue === null || expectedValue === undefined || value !== expectedValue) {
      errors.push('unsupported_tracking_value');
      break;
    }
  }
  const lengthClaims = includesTrackingFacts
    ? [...text.matchAll(/\b(yorker|full length|good length|short ball|short delivery)\b/gi)]
    : [];
  if (
    lengthClaims.some((claim) => {
      const phrase = claim[1]?.toLowerCase();
      const expectedLength =
        phrase === 'short ball' || phrase === 'short delivery' ? 'short' : phrase?.split(' ')[0];
      return expectedLength !== delivery.tracking?.length;
    })
  ) {
    errors.push('unsupported_delivery_length');
  }

  return [...new Set(errors)];
}

function resolveEntities(
  text: string,
  delivery: BenchmarkDelivery,
  entityNames: ReadonlyMap<string, BenchmarkEntity>,
): string {
  let resolved = text;
  for (const [entity, value] of entityNames) {
    const belongsToDelivery =
      (value.role === 'batter' && value.name === delivery.batterName) ||
      (value.role === 'bowler' && value.name === delivery.bowlerName);
    if (belongsToDelivery) {
      resolved = resolved.replace(new RegExp(`\\b${entity}\\b`, 'g'), value.name);
    }
  }
  return resolved;
}

export function validateCommentaryBatch(
  response: string,
  deliveries: readonly BenchmarkDelivery[],
  entityNames: ReadonlyMap<string, BenchmarkEntity> = new Map(),
  options: {
    readonly strictBroadcast?: boolean;
    readonly responseIdMap?: ReadonlyMap<string, string>;
    readonly includesTrackingFacts?: boolean;
  } = {},
): CommentaryBatchValidation {
  const expected = new Map(deliveries.map((delivery) => [delivery.id, delivery]));
  const parsed = parseResponseLines(response);
  const grouped = new Map<string, CommentaryLine[]>();
  const errors = [...parsed.errors];

  for (const line of parsed.lines) {
    const mappedId = options.responseIdMap?.size ? options.responseIdMap.get(line.id) : line.id;
    if (!mappedId || !expected.has(mappedId)) {
      errors.push('unknown_delivery_id');
      continue;
    }
    const matching = grouped.get(mappedId) ?? [];
    matching.push(line);
    grouped.set(mappedId, matching);
  }

  const allNames = [...new Set(Object.values(SYNTHETIC_NAMES).flat())];
  const results: CommentaryLineValidation[] = [];
  for (const delivery of deliveries) {
    const candidates = grouped.get(delivery.id) ?? [];
    if (candidates.length === 0) {
      results.push({
        id: delivery.id,
        text: null,
        accepted: false,
        reasons: ['missing_delivery_line'],
      });
      continue;
    }
    if (candidates.length > 1) {
      results.push({
        id: delivery.id,
        text: null,
        accepted: false,
        reasons: ['duplicate_delivery_id'],
      });
      continue;
    }

    const candidate = candidates[0]!;
    if (candidate.text.trim().length === 0) {
      results.push({
        id: delivery.id,
        text: null,
        accepted: false,
        reasons: ['empty_commentary'],
      });
      continue;
    }
    const reasons = validateFactualText(
      candidate.text,
      delivery,
      allNames,
      entityNames,
      options.includesTrackingFacts ?? true,
    );
    if (entityNames.size > 0 && !/\b[QP]\d+\b/.test(candidate.text)) {
      reasons.push('missing_entity_reference');
    }
    if (/[|=]/.test(candidate.text)) reasons.push('echoed_input_fields');
    if (options.responseIdMap?.size) {
      const text = candidate.text.toLowerCase();
      // These prompts contain no player names, tracking or match context.
      const allowed =
        /^(?:[0-9.,!:' -]|\b(?:a|an|the|is|are|was|for|from|on|off|and|plus|with|by|of|it|that|this|bat|batter|ball|balls|delivery|dot|no|zero|one|single|two|double|couple|three|four|six|run|runs|scored|taken|scores|score|adds|added|takes|gets|boundary|wide|wides|bye|byes|leg|extra|extras|free|hit|out|dismissed|gone|wicket|bowled|caught|lbw|before|total)\b)+$/;
      const wording = options.strictBroadcast ? text.replace(/\bwicket down\b/g, 'wicket') : text;
      if (!allowed.test(wording)) reasons.push('unsupported_wording');
      if (options.strictBroadcast) {
        if (/\b(?:\w+\s+)?(\w+(?:\s+\w+)?)[,!. ]+\1\b/.test(text))
          reasons.push('repeated_phrase');
        if (text.split(',').length >= 3 || /\bscores?,\s*\d/.test(text))
          reasons.push('score_dump');
        if (delivery.extrasType && delivery.extras > 1 &&
            !/\b(?:two|three|four|five|six|[2-9])\b/.test(text))
          reasons.push('missing_extra_amount');
        if (delivery.extrasType && !delivery.runsOffBat && /\b(?:batter|bat)\b/.test(text))
          reasons.push('incorrect_run_attribution');
        if (/\b(?:no|zero|0) (?:wicket|dismissal|wide|bye|leg bye)s?\b/.test(text))
          reasons.push('contradictory_outcome');
      }
      // A bare number next to a dismissal can read as a wicket count.
      if (/\b(?:\d+|zero)\s+(?:lbw|caught|bowled|wickets?)\b/.test(text))
        reasons.push('ambiguous_wicket_count');
      if (/\b(?:out|dismissed|gone)\b/.test(text) && !delivery.isWicket)
        reasons.push('false_wicket_claim');
      if (
        /\b(?:dot ball|no runs?)\b/.test(text) &&
        delivery.totalRuns !== 0 &&
        !/off (?:the )?bat/.test(text)
      )
        reasons.push('incorrect_delivery_runs');
      const extras: Record<string, RegExp> = {
        wide: /\bwides?\b/,
        no_ball: /\bno[- ]ball\b/,
        bye: /\bbyes?\b/,
        leg_bye: /\bleg[- ]byes?\b/,
      };
      if (delivery.extrasType && !extras[delivery.extrasType]?.test(text))
        reasons.push('missing_extra_type');
      if (/\b(?:no extra|no wicket|not out|no boundary)\b/.test(text))
        reasons.push('ambiguous_negation');
      if (/\b(?:extra|extras)\b/.test(text) && !delivery.extrasType)
        reasons.push('incorrect_extras_type');
      if (
        /\b(?:bowled|caught|lbw)\b/.test(text) &&
        text.match(/\b(?:bowled|caught|lbw)\b/g)?.some((kind) => kind !== delivery.wicketType)
      ) {
        reasons.push('incorrect_dismissal_type');
      }
      if (/\d[.,]\d/.test(text)) reasons.push('invalid_number');
      if (delivery.extrasType || delivery.isWicket) {
        for (const value of text.matchAll(/\b(\d+|one|two|three|four|six|zero)\b/g)) {
          const amounts: Record<string, number> = {
            zero: 0,
            one: 1,
            two: 2,
            three: 3,
            four: 4,
            six: 6,
          };
          const amount = amounts[value[0]] ?? Number(value[0]);
          const isBat = /^\s+runs? off (?:the )?bat\b/.test(
            text.slice(value.index! + value[0].length),
          );
          if (amount !== (isBat ? delivery.runsOffBat : delivery.totalRuns))
            reasons.push('incorrect_delivery_runs');
        }
      } else {
        const claim =
          /\b(?:no run[s]?|dot(?: ball)?|zero|one|single|two|double|couple|three|four|six|[0-9]+)\b/g;
        const scores: Record<string, number> = {
          zero: 0,
          one: 1,
          single: 1,
          two: 2,
          double: 2,
          couple: 2,
          three: 3,
          four: 4,
          six: 6,
        };
        const values = text.match(claim) ?? [];
        if (
          !/[a-z]/.test(text) ||
          !values.length ||
          values.some(
            (word) =>
              (scores[word] ?? (/^(no|dot)/.test(word) ? 0 : Number(word))) !== delivery.totalRuns,
          )
        )
          reasons.push('missing_or_wrong_outcome');
      }
    }
    const resolvedText = resolveEntities(candidate.text, delivery, entityNames);
    results.push({
      id: delivery.id,
      text: reasons.length === 0 ? resolvedText : null,
      accepted: reasons.length === 0,
      reasons,
    });
  }

  return {
    lines: results,
    errors: [...new Set(errors)],
    parsedCount: parsed.lines.length,
    acceptedCount: results.filter((line) => line.accepted).length,
    expectedCount: deliveries.length,
  };
}

export function estimateNeurons(promptTokens: number, completionTokens: number): number {
  if (
    !Number.isFinite(promptTokens) ||
    !Number.isFinite(completionTokens) ||
    promptTokens < 0 ||
    completionTokens < 0
  ) {
    throw new Error('Token counts must be finite non-negative numbers.');
  }
  return (
    (promptTokens * GRANITE_INPUT_NEURONS_PER_MILLION +
      completionTokens * GRANITE_OUTPUT_NEURONS_PER_MILLION) /
    1_000_000
  );
}

export function estimateUnknownUsageNeurons(
  promptCharacters: number,
  maxCompletionTokens: number,
): number {
  if (
    !Number.isInteger(promptCharacters) ||
    promptCharacters < 0 ||
    !Number.isInteger(maxCompletionTokens) ||
    maxCompletionTokens < 1
  ) {
    throw new Error(
      'Unknown-usage bounds must be non-negative prompt chars and positive output tokens.',
    );
  }
  const conservativeInputTokens = Math.ceil(promptCharacters / 2);
  return estimateNeurons(conservativeInputTokens, maxCompletionTokens) * 2;
}

export function projectBatchNeurons(params: {
  readonly deliveryCount: number;
  readonly batchSize: number;
  readonly fullBatchPromptTokens: number;
  readonly promptTokensPerDelivery: number;
  readonly completionTokensPerDelivery: number;
  readonly retryOverhead: number;
}): BatchCostProjection {
  const {
    deliveryCount,
    batchSize,
    fullBatchPromptTokens,
    promptTokensPerDelivery,
    completionTokensPerDelivery,
    retryOverhead,
  } = params;
  if (
    !Number.isInteger(deliveryCount) ||
    deliveryCount < 1 ||
    !Number.isInteger(batchSize) ||
    batchSize < 1 ||
    !Number.isFinite(fullBatchPromptTokens) ||
    fullBatchPromptTokens < 0 ||
    !Number.isFinite(promptTokensPerDelivery) ||
    promptTokensPerDelivery < 0 ||
    !Number.isFinite(completionTokensPerDelivery) ||
    completionTokensPerDelivery < 0 ||
    !Number.isFinite(retryOverhead) ||
    retryOverhead < 0
  ) {
    throw new Error('Invalid inputs for daily neuron projection.');
  }

  const fullBatches = Math.floor(deliveryCount / batchSize);
  const partialBatchSize = deliveryCount % batchSize;
  const baseRequests = fullBatches + (partialBatchSize > 0 ? 1 : 0);
  const retryRequests = Math.ceil(baseRequests * retryOverhead);
  const totalRequests = baseRequests + retryRequests;
  const basePromptTokens =
    fullBatches * fullBatchPromptTokens + partialBatchSize * promptTokensPerDelivery;
  const averagePromptPerRequest = baseRequests > 0 ? basePromptTokens / baseRequests : 0;
  const completionTokens = deliveryCount * completionTokensPerDelivery;
  const averageCompletionPerRequest = completionTokens / baseRequests;
  const promptTokens = Math.ceil(basePromptTokens + retryRequests * averagePromptPerRequest);
  const totalCompletionTokens = Math.ceil(
    completionTokens + retryRequests * averageCompletionPerRequest,
  );
  const estimatedNeurons = estimateNeurons(promptTokens, totalCompletionTokens);

  return {
    deliveryCount,
    batchSize,
    fullBatches,
    partialBatchSize,
    baseRequests,
    retryRequests,
    totalRequests,
    promptTokens,
    completionTokens: totalCompletionTokens,
    estimatedNeurons,
    remainingDailyNeurons: Math.max(0, WORKERS_AI_FREE_NEURONS_PER_DAY - estimatedNeurons),
  };
}

export function projectBatchLatency(params: {
  readonly batchSize: number;
  readonly batchWaitMs: number;
  readonly inferenceP50Ms: number;
  readonly inferenceP95Ms: number;
}): BatchLatencyProjection {
  const { batchSize, batchWaitMs, inferenceP50Ms, inferenceP95Ms } = params;
  if (
    !Number.isInteger(batchSize) ||
    batchSize < 1 ||
    !Number.isFinite(batchWaitMs) ||
    batchWaitMs < 0 ||
    !Number.isFinite(inferenceP50Ms) ||
    inferenceP50Ms < 0 ||
    !Number.isFinite(inferenceP95Ms) ||
    inferenceP95Ms < inferenceP50Ms
  ) {
    throw new Error('Invalid inputs for batch latency projection.');
  }
  const effectiveBatchSize = Math.min(
    batchSize,
    Math.floor(batchWaitMs / BENCHMARK_DELIVERY_CADENCE_MS) + 1,
  );
  const requestsPerDay = Math.ceil(
    86_400 / (BENCHMARK_DELIVERY_CADENCE_MS / 1_000) / effectiveBatchSize,
  );
  const earliestBallWaitMs = (effectiveBatchSize - 1) * BENCHMARK_DELIVERY_CADENCE_MS;
  const averageQueueDelayMs = earliestBallWaitMs / 2;
  return {
    configuredBatchSize: batchSize,
    effectiveBatchSize,
    requestsPerMinute: 60 / (BENCHMARK_DELIVERY_CADENCE_MS / 1_000) / effectiveBatchSize,
    requestsPerHour: 3_600 / (BENCHMARK_DELIVERY_CADENCE_MS / 1_000) / effectiveBatchSize,
    requestsPerDay,
    earliestBallWaitMs,
    averageQueueDelayMs,
    averageCommentaryDelayMs: averageQueueDelayMs + inferenceP50Ms,
    p95CommentaryDelayMs: earliestBallWaitMs + inferenceP95Ms,
  };
}

export function projectQueueRecovery(params: {
  readonly outageMs: number;
  readonly inferenceLatencyMs: number;
  readonly concurrency: 1 | 2;
  readonly retryOverhead?: number;
}): QueueRecoveryProjection {
  const { outageMs, inferenceLatencyMs, concurrency, retryOverhead = 0 } = params;
  if (
    !Number.isFinite(outageMs) ||
    outageMs < 0 ||
    !Number.isFinite(inferenceLatencyMs) ||
    inferenceLatencyMs <= 0 ||
    (concurrency !== 1 && concurrency !== 2) ||
    !Number.isFinite(retryOverhead) ||
    retryOverhead < 0
  ) {
    throw new Error('Invalid inputs for queue recovery projection.');
  }
  const batchCadenceMs = BENCHMARK_DELIVERY_CADENCE_MS * 2;
  const queuedRequestsAtRecovery = Math.floor(outageMs / batchCadenceMs);
  const incomingRatePerSecond = 1_000 / batchCadenceMs;
  const serviceRatePerSecond = (concurrency * 1_000) / inferenceLatencyMs;
  const retryInflatedIncoming = incomingRatePerSecond * (1 + retryOverhead);
  const netDrainPerSecond = serviceRatePerSecond - retryInflatedIncoming;

  return {
    outageMs,
    queuedRequestsAtRecovery,
    serviceRatePerSecond,
    incomingRatePerSecond: retryInflatedIncoming,
    queueRecoveryMs:
      netDrainPerSecond > 0
        ? Math.ceil((queuedRequestsAtRecovery / netDrainPerSecond) * 1_000)
        : queuedRequestsAtRecovery === 0
          ? 0
          : null,
    queueGrowsAfterRecovery: netDrainPerSecond <= 0,
  };
}
