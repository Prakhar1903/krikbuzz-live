import { createHash, randomUUID } from 'node:crypto';
import {
  chmod,
  mkdir,
  readFile,
  rename,
  stat,
  unlink,
  writeFile,
} from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import {
  acquireGraniteBenchmarkLock,
  loadOrImportGraniteBudget,
  validateGraniteBenchmarkBudget,
  writeGraniteBudget,
  type GraniteBenchmarkBudget,
} from './granite.budget.js';
import {
  CLOUDFLARE_GRANITE_MODEL,
  CloudflareProviderError,
  createCloudflareProvider,
  type CloudflareInferenceResult,
} from './cloudflare.provider.js';
import {
  BENCHMARK_DELIVERY_CADENCE_MS,
  generateSyntheticBenchmarkDeliveries,
  getBenchmarkEventCategory,
  estimateNeurons,
  estimateUnknownUsageNeurons,
  projectBatchNeurons,
  validateCommentaryBatch,
  type BenchmarkDelivery,
  type CommentaryBatchValidation,
} from './granite.benchmark.js';
import {
  GRANITE_BENCHMARK_MAX_NEURONS,
  GRANITE_BENCHMARK_MAX_REQUESTS,
  HISTORICAL_GRANITE_BASELINE,
  getGraniteBenchmarkSourceBudgetPath,
} from './granite.benchmark-runner.js';

export const GRANITE_ACCURACY_V2_SEED = 20_261_225;
export const GRANITE_ACCURACY_V2_PROMPT_VERSION = 'broadcast-labeled-v2';
export const GRANITE_ACCURACY_V2_SCORER_VERSION = 'factual-style-v2';
export const GRANITE_ACCURACY_V2_MAX_EVALUATION_CALLS = 10;
export const GRANITE_ACCURACY_V2_MAX_TOKENS = 40;
export const GRANITE_ACCURACY_V2_OUTPUT_FILE = 'session-57a-accuracy-v2-results.json';
export const GRANITE_ACCURACY_V2_MANIFEST_FILE = 'session-57a-accuracy-v2-manifest.json';

export interface AccuracyV2CanonicalFacts {
  readonly totalRuns: number;
  readonly runsOffBat: number;
  readonly completedRuns: number;
  readonly extras: number;
  readonly extrasType: string | null;
  readonly isLegal: boolean;
  readonly boundary: 4 | 6 | null;
  readonly wicketType: string | null;
  readonly isFreeHit: boolean;
  readonly inningsEnded: boolean;
  readonly matchEnded: boolean;
}

export interface AccuracyV2Pair {
  readonly pairId: string;
  readonly category: readonly [string | null, string | null];
  readonly identities: readonly [
    {
      readonly seed: number;
      readonly matchId: string;
      readonly cycleNumber: number;
      readonly innings: number;
      readonly sequence: number;
    },
    {
      readonly seed: number;
      readonly matchId: string;
      readonly cycleNumber: number;
      readonly innings: number;
      readonly sequence: number;
    },
  ];
  readonly facts: readonly [AccuracyV2CanonicalFacts, AccuracyV2CanonicalFacts];
  readonly normalizedPairKey: string;
  readonly prompt: string;
}

export interface AccuracyV2Manifest {
  readonly version: 2;
  readonly preparedAt: string;
  readonly model: string;
  readonly seed: number;
  readonly promptVersion: string;
  readonly scorerVersion: string;
  readonly temperature: 0;
  readonly maxTokens: number;
  readonly evaluationCalls: 10;
  readonly pairs: readonly AccuracyV2Pair[];
  readonly digest: string;
}

export interface AccuracyV2Review {
  readonly factualAssessment: 'correct' | 'incorrect' | 'uncertain' | 'not_generated';
  readonly readability: 'natural' | 'awkward' | 'unreadable' | 'not_applicable';
  readonly rejectionReason: string | null;
  readonly note: string;
}

export interface AccuracyV2Request {
  readonly pairId: string;
  readonly deliveryIds: readonly [string, string];
  readonly output: string | null;
  readonly validation: CommentaryBatchValidation | null;
  readonly parsedCount: number;
  readonly acceptedCount: number;
  readonly expectedCount: 2;
  readonly promptTokens: number | null;
  readonly completionTokens: number | null;
  readonly estimatedNeurons: number;
  readonly latencyMs: number | null;
  readonly truncated: boolean;
  readonly errorCode: string | null;
  readonly reviews: Readonly<Record<string, AccuracyV2Review>> | null;
}

export interface AccuracyV2Report {
  readonly version: 2;
  readonly createdAt: string;
  updatedAt: string;
  readonly manifestDigest: string;
  readonly model: string;
  readonly seed: number;
  readonly promptVersion: string;
  readonly scorerVersion: string;
  readonly startingBudget: {
    readonly attempts: number;
    readonly estimatedNeurons: number;
  };
  requests: AccuracyV2Request[];
  completed: boolean;
  stoppedReason: string | null;
}

export function summarizeGraniteAccuracyV2(
  manifest: AccuracyV2Manifest,
  report: AccuracyV2Report,
): Record<string, unknown> {
  const expectedLines = manifest.pairs.length * 2;
  const allReviews = report.requests.flatMap((request) =>
    Object.values(request.reviews ?? {}),
  );
  const factualCorrect = allReviews.filter(
    (review) => review.factualAssessment === 'correct',
  ).length;
  const factualIncorrect = allReviews.filter(
    (review) => review.factualAssessment === 'incorrect',
  ).length;
  const factualUncertain = allReviews.filter(
    (review) => review.factualAssessment === 'uncertain',
  ).length;
  const notGenerated = allReviews.filter(
    (review) => review.factualAssessment === 'not_generated',
  ).length;
  const falseAcceptance = report.requests.reduce((sum, request) => {
    const acceptedIds = new Set(
      request.validation?.lines.filter((line) => line.accepted).map((line) => line.id) ?? [],
    );
    return (
      sum +
      Object.entries(request.reviews ?? {}).filter(
        ([id, review]) =>
          acceptedIds.has(id) && review.factualAssessment === 'incorrect',
      ).length
    );
  }, 0);
  const falseRejection = report.requests.reduce((sum, request) => {
    const acceptedIds = new Set(
      request.validation?.lines.filter((line) => line.accepted).map((line) => line.id) ?? [],
    );
    return (
      sum +
      Object.entries(request.reviews ?? {}).filter(
        ([id, review]) =>
          !acceptedIds.has(id) && review.factualAssessment === 'correct',
      ).length
    );
  }, 0);
  const readableLines = allReviews.filter(
    (review) =>
      review.factualAssessment === 'correct' && review.readability === 'natural',
  ).length;
  let repeatedWordingLines = 0;
  for (const request of report.requests) {
    if (!request.output) continue;
    let outputLines: string[];
    try {
      const structured: unknown = JSON.parse(request.output);
      outputLines =
        isRecord(structured) && Array.isArray(structured.lines)
          ? structured.lines.flatMap((line) =>
              isRecord(line) && typeof line.text === 'string' ? [line.text] : [],
            )
          : [];
    } catch (error) {
      if (!(error instanceof SyntaxError)) throw error;
      outputLines = request.output
        .split(/\r?\n/u)
        .flatMap((line) => {
          const match = /^\s*(?:[12]|S\d+)\s*[|:.)-]\s*(.*?)\s*$/u.exec(line);
          return match?.[1] ? [match[1]] : [];
        });
    }
    for (const line of outputLines) {
      const words = (line.toLowerCase().match(/[\p{L}]+/gu) ?? []).map((word) =>
        word.length > 3 && word.endsWith('s') ? word.slice(0, -1) : word,
      );
      if (new Set(words).size < words.length) repeatedWordingLines += 1;
    }
  }
  const successful = report.requests.filter(
    (request) => request.errorCode === null,
  );
  const inputTokenTotal = successful.reduce(
    (sum, request) => sum + (request.promptTokens ?? 0),
    0,
  );
  const outputTokenTotal = successful.reduce(
    (sum, request) => sum + (request.completionTokens ?? 0),
    0,
  );
  const meanInput = successful.length ? inputTokenTotal / successful.length : 0;
  const meanOutput = successful.length ? outputTokenTotal / successful.length : 0;
  const latencyValues = successful
    .map((request) => request.latencyMs)
    .filter((value): value is number => value !== null)
    .sort((a, b) => a - b);
  const latencyPercentile = (fraction: number): number | null =>
    latencyValues.length
      ? latencyValues[Math.min(latencyValues.length - 1, Math.ceil(latencyValues.length * fraction) - 1)]!
      : null;
  const projections = [34_560, 34_561].flatMap((deliveryCount) =>
    [0, 0.02, 0.05, 0.1].map((retryOverhead) => {
      const estimate = projectBatchNeurons({
        deliveryCount,
        batchSize: 2,
        fullBatchPromptTokens: meanInput,
        promptTokensPerDelivery: meanInput / 2,
        completionTokensPerDelivery: meanOutput / 2,
        retryOverhead,
      });
      return {
        deliveryCount,
        retryOverhead,
        requestsPerDay: estimate.totalRequests,
        partialBatchSize: estimate.partialBatchSize,
        estimatedNeuronsPerDay: Number(estimate.estimatedNeurons.toFixed(6)),
        abovePreferred8k: estimate.estimatedNeurons >= 8_000,
        aboveFree10k: estimate.estimatedNeurons > 10_000,
      };
    }),
  );
  return {
    version: manifest.version,
    promptVersion: manifest.promptVersion,
    scorerVersion: manifest.scorerVersion,
    seed: manifest.seed,
    requests: report.requests.length,
    expectedLines,
    parsedLines: report.requests.reduce((sum, request) => sum + request.parsedCount, 0),
    validatorAcceptedLines: report.requests.reduce(
      (sum, request) => sum + request.acceptedCount,
      0,
    ),
    validatorFallbackNeed: expectedLines - report.requests.reduce(
      (sum, request) => sum + request.acceptedCount,
      0,
    ),
    independentlyReviewedLines: allReviews.length,
    factualCorrect,
    factualIncorrect,
    factualUncertain,
    notGenerated,
    falseAcceptance,
    falseRejection,
    readableAiLines: readableLines,
    repeatedWordingLines,
    categoryPairCoverage: manifest.pairs.map((pair) => ({
      pairId: pair.pairId,
      categories: pair.category,
    })),
    tokenUsage: {
      input: inputTokenTotal,
      output: outputTokenTotal,
      measuredRequests: successful.length,
      meanInputPerPair: successful.length ? Number(meanInput.toFixed(2)) : null,
      meanOutputPerPair: successful.length ? Number(meanOutput.toFixed(2)) : null,
    },
    latencyMs: {
      p50: latencyPercentile(0.5),
      p95: latencyPercentile(0.95),
      max: latencyValues.at(-1) ?? null,
      estimatedBatchingDelayMs: {
        firstBallWait: BENCHMARK_DELIVERY_CADENCE_MS,
        averageQueueWait: BENCHMARK_DELIVERY_CADENCE_MS / 2,
        meanVisibleDelay:
          latencyValues.length
            ? Number((BENCHMARK_DELIVERY_CADENCE_MS / 2 + latencyValues.reduce((a, b) => a + b, 0) / latencyValues.length).toFixed(1))
            : null,
        p95VisibleDelay:
          latencyPercentile(0.95) === null
            ? null
            : BENCHMARK_DELIVERY_CADENCE_MS + latencyPercentile(0.95)!,
      },
    },
    projectedNeuronScenarios: projections,
    completed: report.completed,
    stoppedReason: report.stoppedReason,
  };
}

export interface AccuracyV2Options {
  readonly outputDirectory: string;
  readonly sourceBudgetPath: string;
  readonly accountId: string;
  readonly apiToken: string;
  readonly model: string;
  readonly fetchImplementation?: typeof fetch;
}

const OLD_REPORT_FILE = 'session-57a-granite-results.json';
const MAX_SOURCE_REPORT_BYTES = 2 * 1024 * 1024;
const MAX_OUTPUT_RESERVATION_TOKENS = GRANITE_ACCURACY_V2_MAX_TOKENS;
const SESSION_USER_REQUEST_CAP = 11;
const SESSION_USER_NEURON_CAP = 47.671312;

const PAIR_TARGETS: readonly {
  readonly categories: readonly [string, string];
  readonly requiresDifferentAttribution?: boolean;
}[] = [
  { categories: ['single', 'wide-running'] },
  { categories: ['wide-running', 'single'] },
  { categories: ['dot', 'wicket-caught'] },
  { categories: ['wicket-caught', 'dot'] },
  { categories: ['no-ball-bat-runs', 'free-hit'] },
  { categories: ['leg-bye', 'single'] },
  { categories: ['single', 'leg-bye'] },
  { categories: ['dot', 'bye'] },
  { categories: ['four', 'leg-bye'], requiresDifferentAttribution: true },
  { categories: ['six', 'wicket-caught'] },
];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function canonicalFacts(delivery: BenchmarkDelivery): AccuracyV2CanonicalFacts {
  return {
    totalRuns: delivery.totalRuns,
    runsOffBat: delivery.runsOffBat,
    completedRuns: delivery.completedRuns,
    extras: delivery.extras,
    extrasType: delivery.extrasType,
    isLegal: delivery.isLegal,
    boundary: delivery.boundary,
    wicketType: delivery.wicketType,
    isFreeHit: delivery.isFreeHit,
    inningsEnded: delivery.inningsEnded,
    matchEnded: delivery.matchEnded,
  };
}

function normalizedPairKey(facts: readonly AccuracyV2CanonicalFacts[]): string {
  return JSON.stringify(
    facts.map((fact) => ({
      totalRuns: fact.totalRuns,
      runsOffBat: fact.runsOffBat,
      completedRuns: fact.completedRuns,
      extras: fact.extras,
      extrasType: fact.extrasType,
      isLegal: fact.isLegal,
      boundary: fact.boundary,
      wicketType: fact.wicketType,
      isFreeHit: fact.isFreeHit,
      inningsEnded: fact.inningsEnded,
      matchEnded: fact.matchEnded,
    })),
  );
}

function formatLabeledFacts(id: number, facts: AccuracyV2CanonicalFacts): string {
  const fields = [`${facts.totalRuns} total runs`, `${facts.runsOffBat} batter runs`];
  if (facts.extrasType) {
    fields.push(`${facts.extrasType.replace('_', '-')}`, `${facts.extras} extras`);
    if (facts.completedRuns > 0) fields.push(`${facts.completedRuns} completed runs`);
  }
  if (facts.boundary !== null) fields.push(`${facts.boundary} boundary`);
  if (facts.wicketType) fields.push(`${facts.wicketType} wicket`);
  if (facts.isFreeHit) fields.push('free hit');
  if (!facts.isLegal) fields.push('illegal delivery');
  if (facts.inningsEnded) fields.push('innings ended');
  if (facts.matchEnded) fields.push('match ended');
  return `Ball ${id}: ${fields.join('; ')}.`;
}

function makePrompt(facts: readonly AccuracyV2CanonicalFacts[]): string {
  return [
    'Write a natural 3-9 word cricket call for each ball using only its facts.',
    'No invented shot or event. Return one ID|phrase line per ball.',
    ...facts.map((item, index) => formatLabeledFacts(index + 1, item)),
  ].join('\n');
}

function makeAlternativePrompt(facts: readonly AccuracyV2CanonicalFacts[]): string {
  const rows = facts.map((item, index) => {
    const outcome =
      item.wicketType !== null
        ? `${item.wicketType} dismissal`
        : item.extrasType !== null
          ? `${item.extrasType.replace('_', ' ')}`
          : item.boundary !== null
            ? `${item.boundary}-run boundary`
            : item.totalRuns === 0
              ? 'dot ball'
              : `${item.totalRuns}-run ball`;
    const details = [
      `total ${item.totalRuns}`,
      `bat ${item.runsOffBat}`,
      ...(item.extrasType ? [`${item.extras} ${item.extrasType.replace('_', ' ')} extras`] : []),
      ...(item.completedRuns > 0 ? [`${item.completedRuns} completed`] : []),
      ...(item.isFreeHit ? ['free hit'] : []),
    ];
    return `ID ${index + 1}: ${outcome}; ${details.join('; ')}.`;
  });
  return [
    'Call each delivery naturally in 3-9 words; no invented action.',
    'Return exactly one ID|phrase line per delivery.',
    ...rows,
  ].join('\n');
}

function sameAttributionDiffers(a: BenchmarkDelivery, b: BenchmarkDelivery): boolean {
  return (
    a.totalRuns === b.totalRuns &&
    (a.runsOffBat !== b.runsOffBat || a.extrasType !== b.extrasType)
  );
}

function historicalPairKeys(
  report: Record<string, unknown>,
  oldDeliveries: readonly BenchmarkDelivery[],
): Set<string> {
  const requests = Array.isArray(report.requests) ? report.requests : [];
  const keys = new Set<string>();
  const bySequence = new Map(oldDeliveries.map((row) => [row.seq, row]));
  for (const request of requests) {
    if (!isRecord(request) || !Array.isArray(request.fixtures) || request.fixtures.length !== 2)
      continue;
    const fixtures = request.fixtures;
    const rows = fixtures.map((fixture) => {
      if (!isRecord(fixture) || !isRecord(fixture.mapping)) return null;
      const seq = fixture.mapping.sequence;
      return typeof seq === 'number' ? bySequence.get(seq) ?? null : null;
    });
    if (rows.every((row): row is BenchmarkDelivery => row !== null))
      keys.add(normalizedPairKey(rows.map(canonicalFacts)));
  }
  return keys;
}

function makePairs(
  deliveries: readonly BenchmarkDelivery[],
  previousReport: Record<string, unknown>,
): AccuracyV2Pair[] {
  const oldSeed = typeof previousReport.seed === 'number' ? previousReport.seed : null;
  const oldDeliveries = generateSyntheticBenchmarkDeliveries(
    typeof previousReport.syntheticDeliveryCount === 'number'
      ? previousReport.syntheticDeliveryCount
      : 2_000,
    oldSeed ?? 20_261_224,
  );
  const priorKeys = historicalPairKeys(previousReport, oldDeliveries);
  const oldIdentities = new Set<string>();
  const previousRequests = Array.isArray(previousReport.requests) ? previousReport.requests : [];
  for (const request of previousRequests) {
    if (!isRecord(request) || !Array.isArray(request.fixtures)) continue;
    for (const fixture of request.fixtures) {
      if (!isRecord(fixture) || !isRecord(fixture.mapping)) continue;
      const mapping = fixture.mapping;
      oldIdentities.add(
        [oldSeed, mapping.matchId, mapping.cycleNumber, mapping.innings, mapping.sequence].join(':'),
      );
    }
  }
  const usedSequences = new Set<number>();
  const usedKeys = new Set(priorKeys);
  const groups: AccuracyV2Pair[] = [];

  for (const target of PAIR_TARGETS) {
    const match = deliveries.slice(1).find((b, index) => {
      const a = deliveries[index]!;
      if (
        b.seq !== a.seq + 1 ||
        b.cycleNumber !== a.cycleNumber ||
        b.innings !== a.innings ||
        usedSequences.has(a.seq) ||
        usedSequences.has(b.seq) ||
        getBenchmarkEventCategory(a) !== target.categories[0] ||
        getBenchmarkEventCategory(b) !== target.categories[1] ||
        (target.requiresDifferentAttribution && !sameAttributionDiffers(a, b))
      ) {
        return false;
      }
      const identities = [a, b].map((row) =>
        [GRANITE_ACCURACY_V2_SEED, 'granite-benchmark-synthetic', row.cycleNumber, row.innings, row.seq].join(':'),
      );
      if (identities.some((identity) => oldIdentities.has(identity))) return false;
      const pairFacts = [canonicalFacts(a), canonicalFacts(b)] as const;
      return !usedKeys.has(normalizedPairKey(pairFacts));
    });
    if (!match) {
      throw new Error(
        `Seed ${GRANITE_ACCURACY_V2_SEED} lacks a fresh adjacent pair for ${target.categories.join(' then ')}.`,
      );
    }
    const index = deliveries.indexOf(match);
    const rows = [deliveries[index - 1]!, match] as const;
    const facts = [canonicalFacts(rows[0]), canonicalFacts(rows[1])] as const;
    const pairKey = normalizedPairKey(facts);
    usedKeys.add(pairKey);
    usedSequences.add(rows[0].seq);
    usedSequences.add(rows[1].seq);
    groups.push({
      pairId: `A2-${String(groups.length + 1).padStart(2, '0')}`,
      category: [getBenchmarkEventCategory(rows[0]), getBenchmarkEventCategory(rows[1])],
      identities: rows.map((row) => ({
        seed: GRANITE_ACCURACY_V2_SEED,
        matchId: 'granite-benchmark-synthetic',
        cycleNumber: row.cycleNumber,
        innings: row.innings,
        sequence: row.seq,
      })) as unknown as AccuracyV2Pair['identities'],
      facts,
      normalizedPairKey: pairKey,
      prompt: makePrompt(facts),
    });
  }
  return groups;
}

function sha256(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

function manifestBody(manifest: Omit<AccuracyV2Manifest, 'digest'>): string {
  const { preparedAt: _preparedAt, ...deterministic } = manifest;
  return JSON.stringify(deterministic);
}

async function readPrivateJson(path: string): Promise<unknown> {
  const info = await stat(path);
  if ((info.mode & 0o077) !== 0) throw new Error('Granite evaluation artifact is not private.');
  if (info.size > MAX_SOURCE_REPORT_BYTES) throw new Error('Granite evaluation artifact is too large.');
  return JSON.parse(await readFile(path, 'utf8')) as unknown;
}

async function atomicWrite(path: string, value: unknown): Promise<void> {
  await mkdir(dirname(path), { recursive: true, mode: 0o700 });
  const temp = `${path}.${randomUUID()}.tmp`;
  await writeFile(temp, `${JSON.stringify(value, null, 2)}\n`, { flag: 'wx', mode: 0o600 });
  await chmod(temp, 0o600);
  try {
    await rename(temp, path);
  } finally {
    await unlink(temp).catch((error: unknown) => {
      if (!(error instanceof Error && 'code' in error && error.code === 'ENOENT')) throw error;
    });
  }
}

async function loadExistingArtifacts(outputDirectory: string, sourceBudgetPath: string | null): Promise<{
  readonly budget: GraniteBenchmarkBudget;
  readonly oldReport: Record<string, unknown>;
}> {
  const budgetPath = resolve(outputDirectory, 'session-57a-budget.json');
  const oldReportPath = resolve(outputDirectory, OLD_REPORT_FILE);
  await stat(budgetPath);
  const oldReportValue = await readPrivateJson(oldReportPath);
  if (
    !isRecord(oldReportValue) ||
    oldReportValue.version !== 1 ||
    !isRecord(oldReportValue.startingBudget) ||
    !Array.isArray(oldReportValue.requests) ||
    oldReportValue.model !== CLOUDFLARE_GRANITE_MODEL
  ) {
    throw new Error('The original Granite report is missing or invalid; refusing live evaluation.');
  }
  const oldReport = oldReportValue;
  const startingBudget = oldReport.startingBudget as Record<string, unknown>;
  const requests = oldReport.requests as unknown[];
  const reportAttempts = Number(startingBudget.attempts) + requests.length;
  const reportNeurons =
    Number(startingBudget.estimatedNeurons) +
    requests.reduce<number>(
      (sum, request) => sum + (isRecord(request) ? Number(request.estimatedNeurons) : Number.NaN),
      0,
    );
  let accuracyReport: Record<string, unknown> | null = null;
  try {
    const value = await readPrivateJson(resolve(outputDirectory, GRANITE_ACCURACY_V2_OUTPUT_FILE));
    if (
      !isRecord(value) ||
      value.version !== 2 ||
      !isRecord(value.startingBudget) ||
      !Array.isArray(value.requests)
    ) {
      throw new Error('Stored accuracy-v2 report is invalid; refusing further inference.');
    }
    accuracyReport = value;
  } catch (error) {
    if (!(error instanceof Error && 'code' in error && error.code === 'ENOENT')) throw error;
  }
  const accuracyRequests = accuracyReport?.requests as unknown[] | undefined;
  const accuracyStartingBudget = accuracyReport?.startingBudget as
    | Record<string, unknown>
    | undefined;
  if (
    accuracyReport &&
    (Number(accuracyStartingBudget?.attempts) !== reportAttempts ||
      Math.abs(Number(accuracyStartingBudget?.estimatedNeurons) - reportNeurons) > 1e-6 ||
      accuracyRequests!.some(
        (request) =>
          !isRecord(request) ||
          !Number.isFinite(request.estimatedNeurons) ||
          Number(request.estimatedNeurons) < 0,
      ))
  ) {
    throw new Error('Original report and accuracy-v2 results do not reconcile.');
  }
  const expectedAttempts = reportAttempts + (accuracyRequests?.length ?? 0);
  const expectedNeurons =
    reportNeurons +
    (accuracyRequests?.reduce<number>(
      (sum, request) => sum + Number((request as Record<string, unknown>).estimatedNeurons),
      0,
    ) ?? 0);
  if (!Number.isFinite(expectedNeurons) || !Number.isFinite(reportNeurons) ||
      (accuracyReport && !Number.isFinite(accuracyStartingBudget?.estimatedNeurons))) {
    throw new Error('Invalid saved usage.');
  }
  // Offline replay checks the local ledger without importing or touching another checkout.
  const loaded = sourceBudgetPath === null
    ? { state: await readPrivateJson(budgetPath), imported: false }
    : await loadOrImportGraniteBudget(budgetPath, sourceBudgetPath, HISTORICAL_GRANITE_BASELINE);
  const budget = validateGraniteBenchmarkBudget(loaded.state);
  if (
    loaded.imported ||
    budget.attempts !== expectedAttempts ||
    Math.abs(budget.estimatedNeurons - expectedNeurons) > 1e-6 ||
    budget.inFlight !== null
  ) {
    throw new Error('Original report and cumulative ledger do not reconcile; refusing evaluation.');
  }
  return { budget, oldReport };
}

export async function prepareGraniteAccuracyV2(
  outputDirectory: string,
  sourceBudgetPath: string = getGraniteBenchmarkSourceBudgetPath(),
): Promise<AccuracyV2Manifest> {
  const directory = resolve(outputDirectory);
  const release = await acquireGraniteBenchmarkLock(directory);
  try {
    const { oldReport } = await loadExistingArtifacts(directory, sourceBudgetPath);
    const deliveries = generateSyntheticBenchmarkDeliveries(2_000, GRANITE_ACCURACY_V2_SEED);
    const pairs = makePairs(deliveries, oldReport);
    const body: Omit<AccuracyV2Manifest, 'digest'> = {
      version: 2,
      preparedAt: new Date().toISOString(),
      model: CLOUDFLARE_GRANITE_MODEL,
      seed: GRANITE_ACCURACY_V2_SEED,
      promptVersion: GRANITE_ACCURACY_V2_PROMPT_VERSION,
      scorerVersion: GRANITE_ACCURACY_V2_SCORER_VERSION,
      temperature: 0,
      maxTokens: GRANITE_ACCURACY_V2_MAX_TOKENS,
      evaluationCalls: GRANITE_ACCURACY_V2_MAX_EVALUATION_CALLS,
      pairs,
    };
    const generated: AccuracyV2Manifest = { ...body, digest: sha256(manifestBody(body)) };
    const path = resolve(directory, GRANITE_ACCURACY_V2_MANIFEST_FILE);
    try {
      const existing = validateManifest(await readPrivateJson(path));
      if (
        !isRecord(existing) ||
        existing.digest !== generated.digest ||
        existing.seed !== generated.seed ||
        existing.promptVersion !== generated.promptVersion ||
        existing.scorerVersion !== generated.scorerVersion
      ) {
        throw new Error('A different frozen accuracy-v2 manifest already exists.');
      }
      return existing;
    } catch (error) {
      if (!(error instanceof Error && 'code' in error && error.code === 'ENOENT')) throw error;
    }
    await atomicWrite(path, generated);
    return generated;
  } finally {
    await release();
  }
}

function validateManifest(value: unknown): AccuracyV2Manifest {
  if (
    !isRecord(value) ||
    value.version !== 2 ||
    value.model !== CLOUDFLARE_GRANITE_MODEL ||
    value.seed !== GRANITE_ACCURACY_V2_SEED ||
    value.promptVersion !== GRANITE_ACCURACY_V2_PROMPT_VERSION ||
    value.scorerVersion !== GRANITE_ACCURACY_V2_SCORER_VERSION ||
    value.temperature !== 0 ||
    value.maxTokens !== GRANITE_ACCURACY_V2_MAX_TOKENS ||
    value.evaluationCalls !== GRANITE_ACCURACY_V2_MAX_EVALUATION_CALLS ||
    !Array.isArray(value.pairs) ||
    value.pairs.length !== GRANITE_ACCURACY_V2_MAX_EVALUATION_CALLS ||
    typeof value.digest !== 'string'
  ) {
    throw new Error('Frozen accuracy-v2 manifest is invalid.');
  }
  const { digest: _digest, ...body } = value as unknown as AccuracyV2Manifest;
  if (sha256(manifestBody(body)) !== value.digest) {
    throw new Error('Frozen accuracy-v2 manifest digest does not match.');
  }
  return value as unknown as AccuracyV2Manifest;
}

function validateAccuracyReport(value: unknown, manifest: AccuracyV2Manifest): AccuracyV2Report {
  if (
    !isRecord(value) ||
    value.version !== 2 ||
    value.manifestDigest !== manifest.digest ||
    value.model !== manifest.model ||
    value.seed !== manifest.seed ||
    value.promptVersion !== manifest.promptVersion ||
    value.scorerVersion !== manifest.scorerVersion ||
    !isRecord(value.startingBudget) ||
    !Array.isArray(value.requests) ||
    typeof value.completed !== 'boolean' ||
    (value.stoppedReason !== null && typeof value.stoppedReason !== 'string')
  ) {
    throw new Error('Accuracy-v2 results do not match the frozen manifest.');
  }
  const report = value as unknown as AccuracyV2Report;
  if (report.completed && report.requests.length !== manifest.evaluationCalls)
    throw new Error('Incomplete evaluation marked complete.');
  for (const [index, row] of report.requests.entries()) {
    const pair = manifest.pairs[index];
    if (!pair || row.pairId !== pair.pairId || row.expectedCount !== 2 ||
        JSON.stringify(row.deliveryIds) !== JSON.stringify(pair.identities.map(i => `S${i.sequence}`)) ||
        (row.reviews && Object.keys(row.reviews).some(id => !row.deliveryIds.includes(id)))) {
      throw new Error('Stored request does not match frozen pair order or delivery IDs.');
    }
    const { promptTokens, completionTokens } = row;
    if ([promptTokens, completionTokens].some(n => n !== null && (!Number.isSafeInteger(n) || n < 0)) ||
        (promptTokens !== null && completionTokens !== null &&
         Math.abs(estimateNeurons(promptTokens, completionTokens) - row.estimatedNeurons) > 1e-6)) {
      throw new Error('Stored Granite token usage does not reconcile.');
    }
  }
  return report;
}

function estimateReservation(prompt: string): number {
  const overhead = 512 + Math.ceil(prompt.length * 0.25);
  return estimateUnknownUsageNeurons(prompt.length + overhead, MAX_OUTPUT_RESERVATION_TOKENS);
}

function getErrorCode(error: unknown): string {
  return error instanceof CloudflareProviderError ? error.code : 'UNKNOWN_ERROR';
}

function makeResultRecord(
  pair: AccuracyV2Pair,
  result: CloudflareInferenceResult | null,
  errorCode: string | null,
  charge: number,
  validation: CommentaryBatchValidation | null,
): AccuracyV2Request {
  return {
    pairId: pair.pairId,
    deliveryIds: pair.identities.map((identity) => `S${identity.sequence}`) as [
      string,
      string,
    ],
    output: result?.text ?? null,
    validation,
    parsedCount: validation?.parsedCount ?? 0,
    acceptedCount: validation?.acceptedCount ?? 0,
    expectedCount: 2,
    promptTokens: result?.promptTokens ?? null,
    completionTokens: result?.completionTokens ?? null,
    estimatedNeurons: charge,
    latencyMs: result?.latencyMs ?? null,
    truncated: result?.truncated ?? false,
    errorCode,
    reviews: null,
  };
}

export async function runGraniteAccuracyV2(
  options: AccuracyV2Options,
): Promise<{ readonly report: AccuracyV2Report; readonly budget: GraniteBenchmarkBudget }> {
  if (options.model !== CLOUDFLARE_GRANITE_MODEL) {
    throw new Error('Accuracy-v2 permits only the configured Granite 4.0 H Micro model.');
  }
  const directory = resolve(options.outputDirectory);
  const release = await acquireGraniteBenchmarkLock(directory);
  const budgetPath = resolve(directory, 'session-57a-budget.json');
  const reportPath = resolve(directory, GRANITE_ACCURACY_V2_OUTPUT_FILE);
  try {
    const manifest = validateManifest(
      await readPrivateJson(resolve(directory, GRANITE_ACCURACY_V2_MANIFEST_FILE)),
    );
    const { budget: initialBudget, oldReport } = await loadExistingArtifacts(
      directory,
      options.sourceBudgetPath,
    );
    const deliveries = generateSyntheticBenchmarkDeliveries(2_000, manifest.seed);
    const deliveryByIdentity = new Map(
      deliveries.map((row) => [`${row.cycleNumber}:${row.innings}:${row.seq}`, row]),
    );
    const regenerated = makePairs(deliveries, oldReport);
    const regeneratedDigest =
      manifest.pairs.length === regenerated.length &&
      manifest.pairs.every(
        (pair, index) =>
          pair.normalizedPairKey === regenerated[index]!.normalizedPairKey &&
          pair.prompt === regenerated[index]!.prompt &&
          pair.identities.every(
            (identity, slot) =>
              identity.seed === regenerated[index]!.identities[slot]!.seed &&
              identity.sequence === regenerated[index]!.identities[slot]!.sequence,
          ),
      );
    if (!regeneratedDigest) throw new Error('Frozen evaluation fixtures changed; refusing live use.');

    let report: AccuracyV2Report;
    try {
      report = validateAccuracyReport(await readPrivateJson(reportPath), manifest);
    } catch (error) {
      if (!(error instanceof Error && 'code' in error && error.code === 'ENOENT')) throw error;
      const now = new Date().toISOString();
      report = {
        version: 2,
        createdAt: now,
        updatedAt: now,
        manifestDigest: manifest.digest,
        model: manifest.model,
        seed: manifest.seed,
        promptVersion: manifest.promptVersion,
        scorerVersion: manifest.scorerVersion,
        startingBudget: {
          attempts: initialBudget.attempts,
          estimatedNeurons: initialBudget.estimatedNeurons,
        },
        requests: [],
        completed: false,
        stoppedReason: null,
      };
    }
    const recordedNeurons = report.requests.reduce((sum, item) => sum + item.estimatedNeurons, 0);
    if (
      initialBudget.attempts !== report.startingBudget.attempts + report.requests.length ||
      Math.abs(
        initialBudget.estimatedNeurons - report.startingBudget.estimatedNeurons - recordedNeurons,
      ) > 1e-6 ||
      initialBudget.inFlight !== null
    ) {
      throw new Error('Accuracy-v2 report and ledger disagree; refusing a request.');
    }
    if (report.completed) throw new Error('Accuracy-v2 evaluation is already complete.');

    const infer = createCloudflareProvider(
      {
        accountId: options.accountId,
        apiToken: options.apiToken,
        model: options.model,
        timeoutMs: 15_000,
      },
      options.fetchImplementation,
    );
    let budget = initialBudget;
    let failures = report.requests.filter((item) => item.errorCode !== null).length;
    for (const pair of manifest.pairs) {
      if (report.requests.some((item) => item.pairId === pair.pairId)) continue;
      const sourceCheck = await loadOrImportGraniteBudget(
        budgetPath,
        options.sourceBudgetPath,
        HISTORICAL_GRANITE_BASELINE,
      );
      const fresh = validateGraniteBenchmarkBudget(
        await readPrivateJson(budgetPath),
      );
      if (
        sourceCheck.imported ||
        fresh.attempts !== budget.attempts ||
        Math.abs(fresh.estimatedNeurons - budget.estimatedNeurons) > 1e-9 ||
        fresh.inFlight !== null
      ) {
        throw new Error('Budget changed or has an unresolved reservation; stopping before inference.');
      }
      if (
        report.requests.length >= GRANITE_ACCURACY_V2_MAX_EVALUATION_CALLS ||
        budget.attempts >= Math.min(
          GRANITE_BENCHMARK_MAX_REQUESTS,
          report.startingBudget.attempts + SESSION_USER_REQUEST_CAP,
        )
      ) {
        throw new Error('The authorized accuracy-v2 request allowance is exhausted.');
      }
      const deliveryRows = pair.identities.map((identity) => {
        const row = deliveryByIdentity.get(
          `${identity.cycleNumber}:${identity.innings}:${identity.sequence}`,
        );
        if (!row) throw new Error('A frozen fixture identity is not in the seeded dataset.');
        return row;
      });
      const reservation = estimateReservation(pair.prompt);
      if (
        budget.attempts + 1 > GRANITE_BENCHMARK_MAX_REQUESTS ||
        budget.estimatedNeurons + reservation > GRANITE_BENCHMARK_MAX_NEURONS ||
        budget.attempts + 1 > report.startingBudget.attempts + SESSION_USER_REQUEST_CAP ||
        budget.estimatedNeurons + reservation >
          report.startingBudget.estimatedNeurons + SESSION_USER_NEURON_CAP
      ) {
        throw new Error('The next reservation would exceed the authorized cumulative allowance.');
      }
      budget = {
        ...budget,
        attempts: budget.attempts + 1,
        estimatedNeurons: budget.estimatedNeurons + reservation,
        inFlight: { reservedNeurons: reservation },
        updatedAt: new Date().toISOString(),
      };
      await writeGraniteBudget(budgetPath, budget);

      let result: CloudflareInferenceResult | null = null;
      let errorCode: string | null = null;
      let validation: CommentaryBatchValidation | null = null;
      let charged = reservation;
      try {
        result = await infer({
          prompt: pair.prompt,
          maxTokens: GRANITE_ACCURACY_V2_MAX_TOKENS,
          temperature: 0,
        });
        const usageKnown =
          result.promptTokens !== null && result.completionTokens !== null;
        if (usageKnown) {
          charged = estimateNeurons(result.promptTokens!, result.completionTokens!);
        } else {
          budget = {
            ...budget,
            unknownUsageRequests: budget.unknownUsageRequests + 1,
          };
        }
        const responseIdMap = new Map([
          ['1', `S${pair.identities[0].sequence}`],
          ['2', `S${pair.identities[1].sequence}`],
        ]);
        validation = validateCommentaryBatch(
          result.truncated ? '' : result.text,
          deliveryRows,
          new Map(),
          { responseIdMap, includesTrackingFacts: false },
        );
      } catch (error) {
        errorCode = getErrorCode(error);
        failures += 1;
      }

      const request = makeResultRecord(pair, result, errorCode, charged, validation);
      report.requests.push(request);
      report.updatedAt = new Date().toISOString();
      report.stoppedReason = errorCode;
      await atomicWrite(reportPath, report);
      const reconciled = budget.estimatedNeurons - reservation + charged;
      budget = {
        ...budget,
        successfulRequests: errorCode === null ? budget.successfulRequests + 1 : budget.successfulRequests,
        failedRequests: errorCode === null ? budget.failedRequests : budget.failedRequests + 1,
        estimatedNeurons: reconciled,
        inFlight: null,
        updatedAt: new Date().toISOString(),
      };
      await writeGraniteBudget(budgetPath, budget);
      process.stdout.write(
        `${JSON.stringify({
          pairId: pair.pairId,
          deliveryIds: request.deliveryIds,
          output: request.output,
          accepted: request.acceptedCount,
          expected: request.expectedCount,
          parsed: request.parsedCount,
          promptTokens: request.promptTokens,
          completionTokens: request.completionTokens,
          estimatedNeurons: Number(request.estimatedNeurons.toFixed(6)),
          latencyMs: request.latencyMs,
          truncated: request.truncated,
          errorCode: request.errorCode,
        })}\n`,
      );
      if (
        errorCode !== null &&
        [
          'AUTHENTICATION_FAILED',
          'BILLING_REQUIRED',
          'QUOTA_EXCEEDED',
          'MODEL_UNAVAILABLE',
        ].includes(errorCode)
      ) {
        report.stoppedReason = errorCode;
        await atomicWrite(reportPath, report);
        throw new Error(`Accuracy-v2 stopped on ${errorCode}.`);
      }
      if (failures >= 2) {
        report.stoppedReason = 'repeated_provider_failures';
        await atomicWrite(reportPath, report);
        throw new Error('Two evaluation requests failed; stopping without retries.');
      }
      if (reconciled > GRANITE_BENCHMARK_MAX_NEURONS) {
        throw new Error('Actual usage exceeded the cumulative neuron cap; stopping.');
      }
    }
    report.completed = report.requests.length === manifest.evaluationCalls;
    report.stoppedReason =
      failures > 0 ? `completed_with_${failures}_provider_failure(s)` : null;
    report.updatedAt = new Date().toISOString();
    await atomicWrite(reportPath, report);
    return { report, budget };
  } finally {
    await release();
  }
}

export async function recordGraniteAccuracyV2Reviews(
  outputDirectory: string,
  reviews: Readonly<Record<string, AccuracyV2Review>>,
): Promise<AccuracyV2Report> {
  const directory = resolve(outputDirectory);
  const release = await acquireGraniteBenchmarkLock(directory);
  try {
    const manifest = validateManifest(
      await readPrivateJson(resolve(directory, GRANITE_ACCURACY_V2_MANIFEST_FILE)),
    );
    const report = validateAccuracyReport(
      await readPrivateJson(resolve(directory, GRANITE_ACCURACY_V2_OUTPUT_FILE)),
      manifest,
    );
    if (report.requests.some(row => row.reviews !== null))
      throw new Error('Original independent reviews are already recorded.');
    for (const request of report.requests) {
      const pair = manifest.pairs.find((candidate) => candidate.pairId === request.pairId);
      if (!pair) throw new Error('Result references an unknown frozen pair.');
      const mapping = new Map([
        [`S${pair.identities[0].sequence}`, pair.identities[0]],
        [`S${pair.identities[1].sequence}`, pair.identities[1]],
      ]);
      const collected: Record<string, AccuracyV2Review> = {};
      for (const identity of pair.identities) {
        const id = `S${identity.sequence}`;
        const supplied = reviews[id];
        if (!supplied) throw new Error(`Independent review is missing for ${request.pairId}/${id}.`);
        if (!mapping.has(id)) throw new Error('Review references an unknown delivery.');
        collected[id] = supplied;
      }
      (request as { reviews: Readonly<Record<string, AccuracyV2Review>> | null }).reviews =
        collected;
    }
    report.updatedAt = new Date().toISOString();
    await atomicWrite(resolve(directory, GRANITE_ACCURACY_V2_OUTPUT_FILE), report);
    return report;
  } finally {
    await release();
  }
}

export function compareAccuracyV2PromptDesigns(
  pairs: readonly AccuracyV2Pair[],
): ReadonlyArray<{
  readonly design: 'broadcast-labeled-v2' | 'compact-key-v2';
  readonly promptCharactersPerPair: readonly number[];
  readonly meanPromptCharacters: number;
  readonly estimatedNeuronsPerPair: number;
  readonly estimatedNeuronsPerDay: number;
  readonly clarity: string;
}> {
  const rows = pairs.map((pair) => pair.facts);
  const candidates = [
    {
      design: 'broadcast-labeled-v2' as const,
      prompts: rows.map(makePrompt),
      clarity: 'Human-readable total, batter, extras, completion, wicket, and legality labels.',
    },
    {
      design: 'compact-key-v2' as const,
      prompts: rows.map(makeAlternativePrompt),
      clarity: 'Short category-first rows; compact but uses abbreviated numeric field labels.',
    },
  ];
  return candidates.map((candidate) => {
    const lengths = candidate.prompts.map((prompt) => prompt.length);
    const mean = lengths.reduce((sum, length) => sum + length, 0) / lengths.length;
    const promptTokens = Math.ceil(mean / 3.5);
    const outputTokens = 14;
    const perRequest = estimateNeurons(promptTokens, outputTokens);
    return {
      design: candidate.design,
      promptCharactersPerPair: lengths,
      meanPromptCharacters: Number(mean.toFixed(1)),
      estimatedNeuronsPerPair: Number(perRequest.toFixed(6)),
      estimatedNeuronsPerDay: Number((perRequest * 17_280).toFixed(3)),
      clarity: candidate.clarity,
    };
  });
}

export async function getAccuracyV2Manifest(
  outputDirectory: string,
): Promise<AccuracyV2Manifest> {
  return validateManifest(
    await readPrivateJson(resolve(outputDirectory, GRANITE_ACCURACY_V2_MANIFEST_FILE)),
  );
}

// Re-evaluate saved text only. The original validator decisions and reviews stay on disk.
export async function auditGraniteAccuracyV2(directory: string) {
  const release = await acquireGraniteBenchmarkLock(directory);
  try {
    const { budget, oldReport } = await loadExistingArtifacts(directory, null);
    const manifest = await getAccuracyV2Manifest(directory);
    const report = validateAccuracyReport(
      await readPrivateJson(resolve(directory, GRANITE_ACCURACY_V2_OUTPUT_FILE)), manifest,
    );
    const deliveries = generateSyntheticBenchmarkDeliveries(2_000, manifest.seed);
    if (JSON.stringify(makePairs(deliveries, oldReport)) !== JSON.stringify(manifest.pairs))
      throw new Error('Frozen pairs differ from regenerated delivery facts.');
    const byId = new Map(deliveries.map(row => [row.id, row]));
    const lines = report.requests.flatMap(row => {
      const rows = row.deliveryIds.map(id => byId.get(id)!);
      const validation = validateCommentaryBatch(
        row.truncated || row.errorCode !== null ? '' : row.output ?? '', rows, new Map(),
        { responseIdMap: new Map([['1', rows[0]!.id], ['2', rows[1]!.id]]),
          includesTrackingFacts: false, strictBroadcast: true },
      );
      return validation.lines.map(line => {
        const review = row.reviews?.[line.id];
        return { ...line, reviewedUsable: line.accepted &&
          review?.factualAssessment === 'correct' && review.readability === 'natural' };
      });
    });
    const usable = lines.filter(line => line.reviewedUsable).length;
    return {
      startingBudget: report.startingBudget,
      cumulativeAttempts: budget.attempts,
      cumulativeEstimatedNeurons: Number(budget.estimatedNeurons.toFixed(6)),
      original: summarizeGraniteAccuracyV2(manifest, report),
      offline: { scorer: 'broadcast-review-v3', lines,
        accepted: lines.filter(line => line.accepted).length, usable,
        fallbackNeeded: manifest.evaluationCalls * 2 - usable },
    };
  } finally {
    await release();
  }
}
