import { randomUUID } from 'node:crypto';
import { chmod, readFile, rename, stat, unlink, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import {
  CLOUDFLARE_GRANITE_MODEL,
  CloudflareProviderError,
  createCloudflareProvider,
  type CloudflareInferenceResult,
} from './cloudflare.provider.js';
import {
  acquireGraniteBenchmarkLock,
  loadOrImportGraniteBudget,
  writeGraniteBudget,
  validateGraniteBenchmarkBudget,
  type GraniteBenchmarkBudget,
} from './granite.budget.js';
import {
  BENCHMARK_EVENT_CATEGORIES,
  buildBenchmarkPrompt,
  estimateNeurons,
  estimateUnknownUsageNeurons,
  generateSyntheticBenchmarkDeliveries,
  getBenchmarkEventCategory,
  projectBatchLatency,
  projectBatchNeurons,
  selectBenchmarkFixtures,
  summarizeDeliveryCategories,
  validateCommentaryBatch,
  type BenchmarkDelivery,
  type BenchmarkResponseMapping,
  type CommentaryBatchValidation,
} from './granite.benchmark.js';

export const GRANITE_BENCHMARK_MAX_REQUESTS = 60;
export const GRANITE_BENCHMARK_MAX_NEURONS = 100;
export const GRANITE_BENCHMARK_OUTPUT_TOKENS = 48;
export const GRANITE_BENCHMARK_SEED = 20_261_224;
export const GRANITE_BENCHMARK_CANDIDATES = ['compact-local', 'json-local'] as const;
export const HISTORICAL_GRANITE_BASELINE = {
  attempts: 15,
  successfulResponses: 12,
  failedRequests: 3,
  estimatedNeurons: 39.24402,
  expectedLines: 24,
  acceptedLines: 0,
  averageInputTokensPerTwoBallRequest: 234.4,
  averageOutputTokensPerTwoBallRequest: 41.6,
  projectedNeuronsPerDay: 13_547.824128,
} as const;

export type GraniteBenchmarkPhase =
  'diagnostic' | 'comparison' | 'unseen-validation' | 'novel-pairs';

export interface GraniteBenchmarkFixture {
  readonly modelId: string;
  readonly deliveryId: string;
  readonly category: string;
  readonly mapping: BenchmarkResponseMapping;
  readonly facts: {
    readonly batterName: string;
    readonly bowlerName: string;
    readonly runsOffBat: number;
    readonly completedRuns: number;
    readonly totalRuns: number;
    readonly extrasType: string | null;
    readonly boundary: 4 | 6 | null;
    readonly wicketType: string | null;
    readonly isFreeHit: boolean;
    readonly isLegal: boolean;
    readonly inningsEnded: boolean;
    readonly matchEnded: boolean;
  };
}

export interface GraniteBenchmarkRequestRecord {
  readonly phase: GraniteBenchmarkPhase;
  readonly strategy: (typeof GRANITE_BENCHMARK_CANDIDATES)[number];
  readonly temperature: 0;
  readonly maxTokens: number;
  readonly deliveryIds: readonly string[];
  readonly fixtures: readonly GraniteBenchmarkFixture[];
  readonly promptCharacters: number;
  readonly output: string | null;
  readonly validation: CommentaryBatchValidation | null;
  readonly expectedCount: number;
  readonly parsedCount: number;
  readonly acceptedCount: number;
  readonly fallbackCount: number;
  readonly promptTokens: number | null;
  readonly completionTokens: number | null;
  readonly estimatedNeurons: number;
  readonly latencyMs: number | null;
  readonly finishReason: string | null;
  readonly truncated: boolean;
  readonly errorCode: string | null;
}

interface UnseenAllowance {
  readonly neurons: number;
  readonly requests: number;
  readonly basedOnRemainingNeurons: number;
  readonly basedOnRemainingRequests: number;
}

export interface GraniteBenchmarkReport {
  readonly version: 1;
  readonly createdAt: string;
  updatedAt: string;
  readonly model: string;
  readonly seed: number;
  readonly syntheticDeliveryCount: number;
  readonly comparisonDeliveryIds: readonly string[];
  readonly heldOutDeliveryIds: readonly string[];
  readonly categoryCounts: Readonly<Record<string, number>>;
  readonly historicalBaseline: typeof HISTORICAL_GRANITE_BASELINE;
  readonly startingBudget: {
    readonly attempts: number;
    readonly estimatedNeurons: number;
  };
  requests: GraniteBenchmarkRequestRecord[];
  completedPhases: GraniteBenchmarkPhase[];
  unseenAllowance: UnseenAllowance | null;
  stoppedReason: string | null;
}

export interface RunGraniteBenchmarkPhaseOptions {
  readonly phase: GraniteBenchmarkPhase;
  readonly outputDirectory: string;
  readonly sourceBudgetPath: string;
  readonly accountId: string;
  readonly apiToken: string;
  readonly model: string;
  readonly fetchImplementation?: typeof fetch;
  readonly timeoutMs?: number;
}

const CANDIDATE_TEMPERATURE = 0 as const;
const MAX_PROMPT_CHARS = 8_000;
const PROMPT_TOKEN_OVERHEAD_CHARS = 512;
const COMPARISON_DELIVERIES_PER_BATCH = 2;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isMissingFile(error: unknown): boolean {
  return error instanceof Error && 'code' in error && error.code === 'ENOENT';
}

function validateBenchmarkReport(value: unknown): GraniteBenchmarkReport {
  if (
    !isRecord(value) ||
    value.version !== 1 ||
    typeof value.createdAt !== 'string' ||
    typeof value.updatedAt !== 'string' ||
    value.model !== CLOUDFLARE_GRANITE_MODEL ||
    value.seed !== GRANITE_BENCHMARK_SEED ||
    typeof value.syntheticDeliveryCount !== 'number' ||
    !Array.isArray(value.comparisonDeliveryIds) ||
    !Array.isArray(value.heldOutDeliveryIds) ||
    !Array.isArray(value.requests) ||
    !Array.isArray(value.completedPhases) ||
    (value.unseenAllowance !== null && !isRecord(value.unseenAllowance)) ||
    (value.stoppedReason !== null && typeof value.stoppedReason !== 'string')
  ) {
    throw new Error('Stored Granite benchmark report is invalid; refusing to replace it.');
  }
  return value as unknown as GraniteBenchmarkReport;
}

async function writeReport(path: string, report: GraniteBenchmarkReport): Promise<void> {
  const temporary = `${path}.${randomUUID()}.tmp`;
  await writeFile(temporary, `${JSON.stringify(report, null, 2)}\n`, {
    flag: 'wx',
    mode: 0o600,
  });
  await chmod(temporary, 0o600);
  try {
    await rename(temporary, path);
  } finally {
    await unlink(temporary).catch((error: unknown) => {
      if (!isMissingFile(error)) throw error;
    });
  }
}

async function loadReport(
  path: string,
  budget: GraniteBenchmarkBudget,
  deliveries: readonly BenchmarkDelivery[],
  comparison: readonly BenchmarkDelivery[],
  heldOut: readonly BenchmarkDelivery[],
): Promise<GraniteBenchmarkReport> {
  try {
    const fileInfo = await stat(path);
    if ((fileInfo.mode & 0o077) !== 0) {
      throw new Error('Granite benchmark report permissions are not private.');
    }
    const report = validateBenchmarkReport(JSON.parse(await readFile(path, 'utf8')) as unknown);
    if (
      report.syntheticDeliveryCount !== deliveries.length ||
      report.comparisonDeliveryIds.join(',') !== comparison.map((row) => row.id).join(',') ||
      report.heldOutDeliveryIds.join(',') !== heldOut.map((row) => row.id).join(',')
    ) {
      throw new Error(
        'Stored Granite report does not match the fixed synthetic fixture selection.',
      );
    }
    if (
      report.requests.some(
        (row) => !Number.isFinite(row.estimatedNeurons) || row.estimatedNeurons < 0,
      )
    ) {
      throw new Error('Invalid saved usage.');
    }
    const spent = report.requests.reduce(
      (sum, row) => sum + row.estimatedNeurons,
      report.startingBudget.estimatedNeurons,
    );
    if (
      budget.attempts !== report.startingBudget.attempts + report.requests.length ||
      Math.abs(budget.estimatedNeurons - spent) > 1e-6
    ) {
      throw new Error('Usage ledger and saved report disagree; refusing further inference.');
    }
    // Re-score saved synthetic responses offline after validator changes without changing charges.
    report.requests = report.requests.map((record) => {
      if (record.output === null) return record;
      const rows = record.deliveryIds.map((id) => {
        const row = deliveries.find((d) => d.id === id);
        if (!row) throw new Error('Unrecognized saved fixture.');
        return row;
      });
      const mapping = new Map(record.fixtures.map((f) => [f.modelId, f.deliveryId]));
      const validation = validateCommentaryBatch(
        record.truncated ? '' : record.output,
        rows,
        new Map(),
        { responseIdMap: mapping, includesTrackingFacts: false },
      );
      return {
        ...record,
        validation,
        acceptedCount: validation.acceptedCount,
        parsedCount: validation.parsedCount,
        fallbackCount: rows.length - validation.acceptedCount,
      };
    });
    return report;
  } catch (error) {
    if (!isMissingFile(error)) throw error;
  }

  const now = new Date().toISOString();
  return {
    version: 1,
    createdAt: now,
    updatedAt: now,
    model: CLOUDFLARE_GRANITE_MODEL,
    seed: GRANITE_BENCHMARK_SEED,
    syntheticDeliveryCount: deliveries.length,
    comparisonDeliveryIds: comparison.map((row) => row.id),
    heldOutDeliveryIds: heldOut.map((row) => row.id),
    categoryCounts: summarizeDeliveryCategories(deliveries),
    historicalBaseline: HISTORICAL_GRANITE_BASELINE,
    startingBudget: {
      attempts: budget.attempts,
      estimatedNeurons: budget.estimatedNeurons,
    },
    requests: [],
    completedPhases: [],
    unseenAllowance: null,
    stoppedReason: null,
  };
}

function makeFixture(
  delivery: BenchmarkDelivery,
  mapping: BenchmarkResponseMapping,
): GraniteBenchmarkFixture {
  return {
    modelId: mapping.modelId,
    deliveryId: delivery.id,
    category: getBenchmarkEventCategory(delivery) ?? 'other',
    mapping,
    facts: {
      batterName: delivery.batterName,
      bowlerName: delivery.bowlerName,
      runsOffBat: delivery.runsOffBat,
      completedRuns: delivery.completedRuns,
      totalRuns: delivery.totalRuns,
      extrasType: delivery.extrasType,
      boundary: delivery.boundary,
      wicketType: delivery.wicketType,
      isFreeHit: delivery.isFreeHit,
      isLegal: delivery.isLegal,
      inningsEnded: delivery.inningsEnded,
      matchEnded: delivery.matchEnded,
    },
  };
}

function chunks<T>(items: readonly T[], maxSize: number): T[][] {
  const groups: T[][] = [];
  for (let index = 0; index < items.length; index += maxSize) {
    groups.push(items.slice(index, index + maxSize));
  }
  return groups;
}

// Disjoint sequence IDs can still render identical prompts once names are removed.
// Find fresh adjacent pairs from the reserved 30%, including repeats and extras.
export function selectNovelPairs(
  pool: readonly BenchmarkDelivery[],
  comparison: readonly BenchmarkDelivery[],
  heldOut: readonly BenchmarkDelivery[],
  strategy: (typeof GRANITE_BENCHMARK_CANDIDATES)[number],
): BenchmarkDelivery[][] {
  const prior = [...comparison, ...heldOut];
  const used = new Set(prior.map((d) => d.seq));
  const key = (rows: BenchmarkDelivery[]) => buildBenchmarkPrompt(strategy, rows).prompt;
  const prompts = new Set(chunks(prior, 2).map(key));
  const groups: BenchmarkDelivery[][] = [];
  const reserved = pool.slice(Math.floor(pool.length * 0.7));
  for (const kind of [
    'repeat',
    'extra',
    'wicket',
    'boundary',
    'repeat',
    'extra',
    'wicket',
    'other',
  ]) {
    for (let i = 1; i < reserved.length; i++) {
      const a = reserved[i - 1]!,
        b = reserved[i]!;
      if (
        used.has(a.seq) ||
        used.has(b.seq) ||
        a.cycleNumber !== b.cycleNumber ||
        a.innings !== b.innings
      )
        continue;
      const rows = [a, b];
      const category = rows.some((d) => d.extrasType)
        ? 'extra'
        : rows.some((d) => d.isWicket)
          ? 'wicket'
          : a.totalRuns === b.totalRuns
            ? 'repeat'
            : rows.some((d) => d.boundary)
              ? 'boundary'
              : 'other';
      if (category !== kind || prompts.has(key(rows))) continue;
      groups.push(rows);
      prompts.add(key(rows));
      used.add(a.seq);
      used.add(b.seq);
      break;
    }
  }
  if (groups.length !== 8) throw new Error('Insufficient distinct adjacent test pairs.');
  return groups;
}

function getReserveNeurons(promptCharacters: number, maxTokens: number): number {
  const overhead = PROMPT_TOKEN_OVERHEAD_CHARS + Math.ceil(promptCharacters * 0.25);
  return estimateUnknownUsageNeurons(promptCharacters + overhead, maxTokens);
}

function getFailureCode(error: unknown): string {
  return error instanceof CloudflareProviderError ? error.code : 'UNKNOWN_ERROR';
}

function getFatalFailure(error: unknown): boolean {
  return (
    error instanceof CloudflareProviderError &&
    ['AUTHENTICATION_FAILED', 'BILLING_REQUIRED', 'QUOTA_EXCEEDED', 'MODEL_UNAVAILABLE'].includes(
      error.code,
    )
  );
}

function makeRequestRecord(params: {
  readonly phase: GraniteBenchmarkPhase;
  readonly strategy: (typeof GRANITE_BENCHMARK_CANDIDATES)[number];
  readonly rows: readonly BenchmarkDelivery[];
  readonly promptCharacters: number;
  readonly maxTokens: number;
  readonly inference: CloudflareInferenceResult | null;
  readonly errorCode: string | null;
  readonly chargedNeurons: number;
  readonly validation: CommentaryBatchValidation | null;
  readonly mappings: readonly BenchmarkResponseMapping[];
}): GraniteBenchmarkRequestRecord {
  const fixtures = params.rows.map((row, index) => makeFixture(row, params.mappings[index]!));
  const validation = params.validation;
  const expectedCount = params.rows.length;
  const acceptedCount = validation?.acceptedCount ?? 0;
  return {
    phase: params.phase,
    strategy: params.strategy,
    temperature: CANDIDATE_TEMPERATURE,
    maxTokens: params.maxTokens,
    deliveryIds: params.rows.map((row) => row.id),
    fixtures,
    promptCharacters: params.promptCharacters,
    output: params.inference?.text ?? null,
    validation,
    expectedCount,
    parsedCount: validation?.parsedCount ?? 0,
    acceptedCount,
    fallbackCount: expectedCount - acceptedCount,
    promptTokens: params.inference?.promptTokens ?? null,
    completionTokens: params.inference?.completionTokens ?? null,
    estimatedNeurons: params.chargedNeurons,
    latencyMs: params.inference?.latencyMs ?? null,
    finishReason: params.inference?.finishReason ?? null,
    truncated: params.inference?.truncated ?? false,
    errorCode: params.errorCode,
  };
}

async function persistRecord(
  reportPath: string,
  report: GraniteBenchmarkReport,
  record: GraniteBenchmarkRequestRecord,
): Promise<void> {
  report.requests.push(record);
  report.updatedAt = new Date().toISOString();
  await writeReport(reportPath, report);
}

function assertNoPriorUnresolvedRequest(budget: GraniteBenchmarkBudget): void {
  if (budget.inFlight !== null) {
    throw new Error(
      'A previous provider request has an unresolved reservation. Refusing to retry or reset the session budget.',
    );
  }
}

function assertPhaseCanStart(phase: GraniteBenchmarkPhase, report: GraniteBenchmarkReport): void {
  if (report.completedPhases.includes(phase)) {
    throw new Error(`The ${phase} phase is already recorded; refusing duplicate live calls.`);
  }
  const diagnostics = report.requests.filter((record) => record.phase === 'diagnostic');
  const comparisons = report.requests.filter((record) => record.phase === 'comparison');
  if (phase === 'diagnostic' && report.requests.length > 0) {
    throw new Error('Diagnostic phase can only start once in a new benchmark report.');
  }
  if (
    phase === 'comparison' &&
    (!report.completedPhases.includes('diagnostic') ||
      diagnostics.length !== GRANITE_BENCHMARK_CANDIDATES.length)
  ) {
    throw new Error(
      'Complete both diagnostic requests and inspect them before comparing candidates.',
    );
  }
  if (phase === 'novel-pairs' && !report.completedPhases.includes('unseen-validation')) {
    throw new Error('Complete held-out validation before checking new prompt pairs.');
  }
  if (phase === 'unseen-validation') {
    const expectedComparisonCalls =
      Math.max(0, chunks(report.comparisonDeliveryIds, COMPARISON_DELIVERIES_PER_BATCH).length) *
      GRANITE_BENCHMARK_CANDIDATES.length;
    if (
      diagnostics.length !== GRANITE_BENCHMARK_CANDIDATES.length ||
      comparisons.length !== expectedComparisonCalls ||
      !report.completedPhases.includes('comparison') ||
      report.unseenAllowance === null
    ) {
      throw new Error('Complete and inspect matched comparisons before held-out validation.');
    }
  }
}

function reserveUnseenAllowance(budget: GraniteBenchmarkBudget): UnseenAllowance {
  const remainingNeurons = Math.max(0, GRANITE_BENCHMARK_MAX_NEURONS - budget.estimatedNeurons);
  const remainingRequests = Math.max(0, GRANITE_BENCHMARK_MAX_REQUESTS - budget.attempts);
  return {
    neurons: remainingNeurons / 3,
    requests: Math.ceil(remainingRequests / 3),
    basedOnRemainingNeurons: remainingNeurons,
    basedOnRemainingRequests: remainingRequests,
  };
}

function allKnownValues<T>(values: readonly (T | null)[]): T[] {
  return values.filter((value): value is T => value !== null);
}

export function summarizeGraniteBenchmark(report: GraniteBenchmarkReport): Record<string, unknown> {
  const comparisonPhases: GraniteBenchmarkPhase[] = ['comparison'];
  const metrics = GRANITE_BENCHMARK_CANDIDATES.map((strategy) => {
    const comparison = report.requests.filter(
      (record) => record.strategy === strategy && comparisonPhases.includes(record.phase),
    );
    const heldOut = report.requests.filter(
      (record) => record.strategy === strategy && record.phase === 'unseen-validation',
    );
    const allRecords = report.requests.filter((record) => record.strategy === strategy);
    const accepted = allRecords.reduce((sum, record) => sum + record.acceptedCount, 0);
    const expected = allRecords.reduce((sum, record) => sum + record.expectedCount, 0);
    const parsed = allRecords.reduce((sum, record) => sum + record.parsedCount, 0);
    const neurons = allRecords.reduce((sum, record) => sum + record.estimatedNeurons, 0);
    const latencies = allKnownValues(allRecords.map((record) => record.latencyMs));
    const byCategory: Record<string, { expected: number; parsed: number; accepted: number }> = {};
    for (const record of allRecords) {
      for (const fixture of record.fixtures) {
        const category = byCategory[fixture.category] ?? { expected: 0, parsed: 0, accepted: 0 };
        category.expected += 1;
        const line = record.validation?.lines.find((entry) => entry.id === fixture.deliveryId);
        if (line && !line.reasons.includes('missing_delivery_line')) category.parsed += 1;
        if (line?.accepted) category.accepted += 1;
        byCategory[fixture.category] = category;
      }
    }
    return {
      strategy,
      comparison: {
        expected: comparison.reduce((sum, record) => sum + record.expectedCount, 0),
        parsed: comparison.reduce((sum, record) => sum + record.parsedCount, 0),
        accepted: comparison.reduce((sum, record) => sum + record.acceptedCount, 0),
        fallback: comparison.reduce((sum, record) => sum + record.fallbackCount, 0),
      },
      novelPairs: {
        expected: allRecords
          .filter((r) => r.phase === 'novel-pairs')
          .reduce((n, r) => n + r.expectedCount, 0),
        accepted: allRecords
          .filter((r) => r.phase === 'novel-pairs')
          .reduce((n, r) => n + r.acceptedCount, 0),
      },
      heldOut: {
        expected: heldOut.reduce((sum, record) => sum + record.expectedCount, 0),
        parsed: heldOut.reduce((sum, record) => sum + record.parsedCount, 0),
        accepted: heldOut.reduce((sum, record) => sum + record.acceptedCount, 0),
        fallback: heldOut.reduce((sum, record) => sum + record.fallbackCount, 0),
      },
      total: {
        expected,
        parsed,
        accepted,
        fallback: expected - accepted,
        acceptanceRate: expected > 0 ? accepted / expected : 0,
        neurons,
        neuronsPerAcceptedLine: accepted > 0 ? neurons / accepted : null,
        latencyMs: {
          p50: percentile(latencies, 0.5),
          p95: percentile(latencies, 0.95),
          max: latencies.length > 0 ? Math.max(...latencies) : null,
        },
      },
      byCategory,
    };
  });
  // Freeze selection before evaluating any held-out lines.
  const ranking = metrics
    .map(({ strategy, comparison }) => {
      const cost = report.requests
        .filter((r) => r.strategy === strategy && r.phase === 'comparison')
        .reduce((sum, r) => sum + r.estimatedNeurons, 0);
      return { strategy, ...comparison, cost };
    })
    .filter((entry) => entry.accepted > 0)
    .sort(
      (a, b) =>
        b.accepted / b.expected - a.accepted / a.expected ||
        a.cost / a.accepted - b.cost / b.accepted,
    );
  const winner = ranking[0]?.strategy ?? null;
  const successful = report.requests.filter(
    (record) =>
      record.errorCode === null && record.promptTokens !== null && record.completionTokens !== null,
  );
  const pairSamples = successful.filter(
    (record) =>
      record.phase !== 'diagnostic' && record.strategy === winner && record.fixtures.length === 2,
  );
  const inputSamples = pairSamples.map((record) => record.promptTokens!);
  const outputSamples = pairSamples.map((record) => record.completionTokens!);
  const avg = (values: readonly number[]): number =>
    values.length > 0 ? values.reduce((sum, value) => sum + value, 0) / values.length : 0;
  const meanPrompt = avg(inputSamples);
  const meanOutput = avg(outputSamples);
  const variancePrompt =
    inputSamples.length > 1
      ? Math.sqrt(avg(inputSamples.map((value) => (value - meanPrompt) ** 2)))
      : null;
  const varianceOutput =
    outputSamples.length > 1
      ? Math.sqrt(avg(outputSamples.map((value) => (value - meanOutput) ** 2)))
      : null;
  const dailyProjection =
    pairSamples.length > 0
      ? [0, 0.02, 0.05, 0.1].flatMap((retryOverhead) =>
          [34_560, 34_561].map((deliveryCount) => {
            const result = projectBatchNeurons({
              deliveryCount,
              batchSize: 2,
              fullBatchPromptTokens: meanPrompt,
              promptTokensPerDelivery: meanPrompt,
              completionTokensPerDelivery: meanOutput / 2,
              retryOverhead,
            });
            return {
              deliveryCount,
              retryOverhead,
              requestsPerDay: result.totalRequests,
              partialBatchSize: result.partialBatchSize,
              promptTokensPerTwoBallRequest: Number(meanPrompt.toFixed(2)),
              completionTokensPerTwoBallRequest: Number(meanOutput.toFixed(2)),
              promptTokenStandardDeviation: variancePrompt,
              completionTokenStandardDeviation: varianceOutput,
              estimatedNeuronsPerDay: Number(result.estimatedNeurons.toFixed(6)),
              remainingFrom10k: Number(result.remainingDailyNeurons.toFixed(6)),
            };
          }),
        )
      : [];
  const latencyValues = allKnownValues(report.requests.map((record) => record.latencyMs));
  const latency = {
    p50: percentile(latencyValues, 0.5),
    p95: percentile(latencyValues, 0.95),
    max: latencyValues.length > 0 ? Math.max(...latencyValues) : null,
  };
  return {
    historicalBaseline: report.historicalBaseline,
    current: {
      attemptsThisRun: report.requests.length,
      successfulResponses: report.requests.filter((record) => record.errorCode === null).length,
      failedRequests: report.requests.filter((record) => record.errorCode !== null).length,
      expectedLines: report.requests.reduce((sum, record) => sum + record.expectedCount, 0),
      parsedLines: report.requests.reduce((sum, record) => sum + record.parsedCount, 0),
      acceptedLines: report.requests.reduce((sum, record) => sum + record.acceptedCount, 0),
      fallbackLines: report.requests.reduce((sum, record) => sum + record.fallbackCount, 0),
      neuronsSpentThisRun: Number(
        report.requests.reduce((sum, record) => sum + record.estimatedNeurons, 0).toFixed(6),
      ),
      attemptsByPhase: Object.fromEntries(
        (['diagnostic', 'comparison', 'unseen-validation', 'novel-pairs'] as const).map((phase) => [
          phase,
          report.requests.filter((record) => record.phase === phase).length,
        ]),
      ),
      strategies: metrics,
      ranking: ranking.map((entry) => entry.strategy),
      winner,
      latencyMs: latency,
      effectiveBatchSize: projectBatchLatency({
        batchSize: 2,
        batchWaitMs: 2_800,
        inferenceP50Ms: latency.p50 ?? 0,
        inferenceP95Ms: latency.p95 ?? latency.p50 ?? 0,
      }),
      dailyProjection,
      categoryCoverage: BENCHMARK_EVENT_CATEGORIES,
      stopReason: report.stoppedReason,
    },
  };
}

function percentile(values: readonly number[], fraction: number): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((left, right) => left - right);
  return sorted[Math.min(sorted.length - 1, Math.ceil(sorted.length * fraction) - 1)]!;
}

// Recheck local synthetic outputs without credentials, network requests or budget changes.
export async function rescoreGraniteReport(
  outputDirectory: string,
  verifiedV2Start?: Pick<GraniteBenchmarkBudget, 'attempts' | 'estimatedNeurons'>,
): Promise<GraniteBenchmarkReport> {
  const path = resolve(outputDirectory, 'session-57a-granite-results.json');
  const release = await acquireGraniteBenchmarkLock(outputDirectory);
  try {
    await stat(path);
    const state = validateGraniteBenchmarkBudget(
      JSON.parse(await readFile(resolve(outputDirectory, 'session-57a-budget.json'), 'utf8')),
    );
    assertNoPriorUnresolvedRequest(state);
    const deliveries = generateSyntheticBenchmarkDeliveries(2_000, GRANITE_BENCHMARK_SEED);
    const fixtures = selectBenchmarkFixtures(deliveries);
    // A verified later phase starts exactly at the historical report's closing balance.
    const report = await loadReport(path, { ...state, ...verifiedV2Start }, deliveries,
      fixtures.comparison, fixtures.heldOut);
    if (!report.requests.length) throw new Error('No saved responses to score.');
    return report;
  } finally {
    await release();
  }
}

export async function runGraniteBenchmarkPhase(options: RunGraniteBenchmarkPhaseOptions): Promise<{
  readonly report: GraniteBenchmarkReport;
  readonly budget: GraniteBenchmarkBudget;
  readonly ledgerImported: boolean;
  readonly summary: Record<string, unknown>;
}> {
  if (options.model !== CLOUDFLARE_GRANITE_MODEL) {
    throw new Error('The benchmark only permits the approved IBM Granite 4.0 H Micro model.');
  }
  const outputDirectory = resolve(options.outputDirectory);
  const releaseLock = await acquireGraniteBenchmarkLock(outputDirectory);
  let state: GraniteBenchmarkBudget | null = null;
  let ledgerImported = false;
  const reportPath = resolve(outputDirectory, 'session-57a-granite-results.json');
  let report: GraniteBenchmarkReport | null = null;

  try {
    const budgetPath = resolve(outputDirectory, 'session-57a-budget.json');
    const loaded = await loadOrImportGraniteBudget(
      budgetPath,
      options.sourceBudgetPath,
      HISTORICAL_GRANITE_BASELINE,
    );
    state = loaded.state;
    ledgerImported = loaded.imported;
    assertNoPriorUnresolvedRequest(state);
    const deliveries = generateSyntheticBenchmarkDeliveries(2_000, GRANITE_BENCHMARK_SEED);
    const fixtures = selectBenchmarkFixtures(deliveries);
    const selected = fixtures.comparison;
    const heldOut = fixtures.heldOut;
    report = await loadReport(reportPath, state, deliveries, selected, heldOut);
    assertPhaseCanStart(options.phase, report);

    if (options.phase === 'comparison' && report.unseenAllowance === null) {
      report.unseenAllowance = reserveUnseenAllowance(state);
      report.updatedAt = new Date().toISOString();
      await writeReport(reportPath, report);
    }

    const infer = createCloudflareProvider(
      {
        accountId: options.accountId,
        apiToken: options.apiToken,
        model: options.model,
        timeoutMs: options.timeoutMs ?? 15_000,
      },
      options.fetchImplementation,
    );
    const phaseFailureCount = (): number =>
      report!.requests.filter(
        (record) => record.phase === options.phase && record.errorCode !== null,
      ).length;

    const alreadyRecorded = (
      phase: GraniteBenchmarkPhase,
      strategy: (typeof GRANITE_BENCHMARK_CANDIDATES)[number],
      rows: readonly BenchmarkDelivery[],
    ): boolean =>
      report!.requests.some(
        (record) =>
          record.phase === phase &&
          record.strategy === strategy &&
          record.deliveryIds.join(',') === rows.map((row) => row.id).join(','),
      );

    const call = async (
      strategy: (typeof GRANITE_BENCHMARK_CANDIDATES)[number],
      rows: readonly BenchmarkDelivery[],
    ): Promise<void> => {
      if (alreadyRecorded(options.phase, strategy, rows)) return;
      if (state!.attempts >= GRANITE_BENCHMARK_MAX_REQUESTS) {
        throw new Error(
          `The cumulative cap of ${GRANITE_BENCHMARK_MAX_REQUESTS} attempts is reached.`,
        );
      }
      const prompt = buildBenchmarkPrompt(strategy, rows);
      if (prompt.prompt.length > MAX_PROMPT_CHARS) {
        throw new Error('The benchmark prompt exceeds its configured character limit.');
      }
      const reserve = getReserveNeurons(prompt.prompt.length, GRANITE_BENCHMARK_OUTPUT_TOKENS);
      if (state!.estimatedNeurons + reserve > GRANITE_BENCHMARK_MAX_NEURONS) {
        throw new Error(
          `The cumulative neuron cap of ${GRANITE_BENCHMARK_MAX_NEURONS} would be exceeded; stopping before a provider call.`,
        );
      }
      if (options.phase === 'comparison') {
        const allowance = report!.unseenAllowance!;
        if (
          state!.estimatedNeurons + reserve > GRANITE_BENCHMARK_MAX_NEURONS - allowance.neurons ||
          state!.attempts + 1 > GRANITE_BENCHMARK_MAX_REQUESTS - allowance.requests
        ) {
          throw new Error(
            'Stopping comparison to preserve the reserved held-out validation allowance.',
          );
        }
      }
      if (options.phase === 'unseen-validation') {
        const allowance = report!.unseenAllowance!;
        const unseenSpent = report!.requests
          .filter((record) => record.phase === 'unseen-validation')
          .reduce((sum, record) => sum + record.estimatedNeurons, 0);
        const unseenRequests = report!.requests.filter(
          (record) => record.phase === 'unseen-validation',
        ).length;
        if (unseenSpent + reserve > allowance.neurons || unseenRequests + 1 > allowance.requests) {
          throw new Error('The held-out phase reached its reserved session allowance.');
        }
      }

      const previousState = state!;
      state = {
        ...previousState,
        attempts: previousState.attempts + 1,
        estimatedNeurons: previousState.estimatedNeurons + reserve,
        inFlight: { reservedNeurons: reserve },
        updatedAt: new Date().toISOString(),
      };
      await writeGraniteBudget(budgetPath, state);

      let result: CloudflareInferenceResult;
      try {
        result = await infer({
          prompt: prompt.prompt,
          maxTokens: GRANITE_BENCHMARK_OUTPUT_TOKENS,
          temperature: CANDIDATE_TEMPERATURE,
          ...(prompt.responseFormat ? { responseFormat: prompt.responseFormat } : {}),
        });
      } catch (error) {
        const record = makeRequestRecord({
          phase: options.phase,
          strategy,
          rows,
          promptCharacters: prompt.prompt.length,
          maxTokens: GRANITE_BENCHMARK_OUTPUT_TOKENS,
          inference: null,
          errorCode: getFailureCode(error),
          chargedNeurons: reserve,
          validation: null,
          mappings: prompt.deliveryMapping,
        });
        await persistRecord(reportPath, report!, record);
        state = {
          ...state,
          failedRequests: state.failedRequests + 1,
          inFlight: null,
          updatedAt: new Date().toISOString(),
        };
        await writeGraniteBudget(budgetPath, state);
        process.stderr.write(
          `Provider request failed (${record.errorCode}); reservation retained and no retry made.\n`,
        );
        if (getFatalFailure(error)) throw error;
        if (phaseFailureCount() >= 2) {
          throw new Error(
            'Two requests failed in this phase; stopping the benchmark without retries.',
          );
        }
        return;
      }

      const hasUsage = result.promptTokens !== null && result.completionTokens !== null;
      const usageCharge = hasUsage
        ? estimateNeurons(result.promptTokens!, result.completionTokens!)
        : getReserveNeurons(prompt.prompt.length, GRANITE_BENCHMARK_OUTPUT_TOKENS);
      const validation = validateCommentaryBatch(
        result.truncated ? '' : result.text,
        rows,
        prompt.entityNames,
        {
          responseIdMap: prompt.responseIdMap,
          includesTrackingFacts: prompt.includesTrackingFacts,
        },
      );
      const record = makeRequestRecord({
        phase: options.phase,
        strategy,
        rows,
        promptCharacters: prompt.prompt.length,
        maxTokens: GRANITE_BENCHMARK_OUTPUT_TOKENS,
        inference: result,
        errorCode: null,
        chargedNeurons: usageCharge,
        validation,
        mappings: prompt.deliveryMapping,
      });
      await persistRecord(reportPath, report!, record);
      const reconciledNeurons = state.estimatedNeurons - reserve + usageCharge;
      state = {
        ...state,
        successfulRequests: state.successfulRequests + 1,
        unknownUsageRequests: state.unknownUsageRequests + (hasUsage ? 0 : 1),
        estimatedNeurons: reconciledNeurons,
        inFlight: null,
        updatedAt: new Date().toISOString(),
      };
      await writeGraniteBudget(budgetPath, state);
      process.stdout.write(
        `${JSON.stringify({
          phase: options.phase,
          strategy,
          deliveryIds: record.deliveryIds,
          accepted: record.acceptedCount,
          expected: record.expectedCount,
          parsed: record.parsedCount,
          promptTokens: record.promptTokens,
          completionTokens: record.completionTokens,
          estimatedNeurons: Number(record.estimatedNeurons.toFixed(6)),
          latencyMs: record.latencyMs,
          truncated: record.truncated,
          output: record.output,
          validationReasons: record.validation?.lines.map((line) => ({
            id: line.id,
            accepted: line.accepted,
            reasons: line.reasons,
          })),
        })}\n`,
      );
      if (reconciledNeurons > GRANITE_BENCHMARK_MAX_NEURONS) {
        throw new Error(
          'Actual usage exceeded the cumulative neuron cap; no further calls will be made.',
        );
      }
    };

    if (options.phase === 'diagnostic') {
      const diagnosticRows = selected.slice(0, 2);
      for (const strategy of GRANITE_BENCHMARK_CANDIDATES) {
        await call(strategy, diagnosticRows);
      }
    } else if (options.phase === 'comparison') {
      const groups = chunks(selected, COMPARISON_DELIVERIES_PER_BATCH);
      for (const group of groups) {
        for (const strategy of GRANITE_BENCHMARK_CANDIDATES) {
          await call(strategy, group);
        }
      }
    } else {
      const { winner } = summarizeGraniteBenchmark(report).current as { winner: string | null };
      const selectedCandidate = GRANITE_BENCHMARK_CANDIDATES.find((s) => s === winner);
      if (!selectedCandidate)
        throw new Error('No candidate passed validation; refusing held-out calls.');
      const groups =
        options.phase === 'novel-pairs'
          ? selectNovelPairs(deliveries, selected, heldOut, selectedCandidate)
          : chunks(heldOut, COMPARISON_DELIVERIES_PER_BATCH);
      for (const group of groups) {
        await call(selectedCandidate, group);
      }
    }

    if (phaseFailureCount() >= 2) {
      throw new Error('Repeated provider failures stopped this benchmark phase.');
    }
    report.completedPhases.push(options.phase);
    report.stoppedReason = null;
    report.updatedAt = new Date().toISOString();
    await writeReport(reportPath, report);
    return {
      report,
      budget: state,
      ledgerImported,
      summary: summarizeGraniteBenchmark(report),
    };
  } catch (error) {
    if (report !== null) {
      report.stoppedReason =
        error instanceof CloudflareProviderError
          ? error.code
          : error instanceof Error
            ? error.message
            : 'unknown failure';
      report.updatedAt = new Date().toISOString();
      await writeReport(reportPath, report);
    }
    throw error;
  } finally {
    await releaseLock();
  }
}

export function getGraniteBenchmarkOutputDirectory(scriptPath: string): string {
  return resolve(dirname(scriptPath), '..', '..', '.benchmark-output');
}

export function getGraniteBenchmarkSourceBudgetPath(): string {
  return '/home/prakhar/copilot-worktrees/Kriqbuzz/prakhar1903-urban-chainsaw/apps/api/.benchmark-output/session-57a-budget.json';
}
