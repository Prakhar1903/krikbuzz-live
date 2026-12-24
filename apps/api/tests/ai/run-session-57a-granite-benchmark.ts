import { existsSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import {
  getGraniteBenchmarkOutputDirectory,
  getGraniteBenchmarkSourceBudgetPath,
  GRANITE_BENCHMARK_CANDIDATES,
  GRANITE_BENCHMARK_MAX_NEURONS,
  GRANITE_BENCHMARK_MAX_REQUESTS,
  GRANITE_BENCHMARK_SEED,
  runGraniteBenchmarkPhase,
  rescoreGraniteReport,
  summarizeGraniteBenchmark,
} from '../../src/modules/ai/granite.benchmark-runner.js';
import {
  buildBenchmarkPrompt,
  generateSyntheticBenchmarkDeliveries,
  projectBatchLatency,
  projectQueueRecovery,
  selectBenchmarkFixtures,
  summarizeDeliveryCategories,
} from '../../src/modules/ai/granite.benchmark.js';
import {
  compareAccuracyV2PromptDesigns,
  GRANITE_ACCURACY_V2_MANIFEST_FILE,
  auditGraniteAccuracyV2,
  getAccuracyV2Manifest,
  GRANITE_ACCURACY_V2_OUTPUT_FILE,
  runGraniteAccuracyV2,
} from '../../src/modules/ai/granite.accuracy-v2.js';
import {
  CLOUDFLARE_GRANITE_MODEL,
  CloudflareProviderError,
} from '../../src/modules/ai/cloudflare.provider.js';

type LivePhase =
  | 'diagnostic'
  | 'comparison'
  | 'unseen-validation'
  | 'novel-pairs'
  | 'accuracy-v2';

function readOptionFlag(name: string): boolean {
  return process.argv.includes(name);
}

function readPhase(): LivePhase | null {
  const value = process.argv.find((argument) => argument.startsWith('--phase='))?.slice(8);
  if (value === undefined) return null;
  if (
    value === 'diagnostic' ||
    value === 'comparison' ||
    value === 'novel-pairs' ||
    value === 'accuracy-v2' ||
    value === 'unseen-validation'
  ) {
    return value;
  }
  throw new Error(
    'Use --phase=diagnostic, --phase=comparison, --phase=unseen-validation, --phase=novel-pairs, or --phase=accuracy-v2.',
  );
}

function getRequiredProviderConfig(): {
  readonly accountId: string;
  readonly apiToken: string;
  readonly model: string;
} {
  const missing = [
    !process.env.CLOUDFLARE_ACCOUNT_ID ? 'CLOUDFLARE_ACCOUNT_ID' : null,
    !process.env.CLOUDFLARE_API_TOKEN ? 'CLOUDFLARE_API_TOKEN' : null,
    !process.env.CLOUDFLARE_AI_MODEL ? 'CLOUDFLARE_AI_MODEL' : null,
  ].filter((field): field is string => field !== null);
  if (missing.length > 0) {
    throw new Error(`Missing local Cloudflare benchmark configuration: ${missing.join(', ')}.`);
  }
  if (process.env.CLOUDFLARE_AI_MODEL !== CLOUDFLARE_GRANITE_MODEL) {
    throw new Error('The live benchmark only permits the approved IBM Granite 4.0 H Micro model.');
  }
  if (process.env.AI_COMMENTARY_ENABLED?.toLowerCase() === 'true') {
    throw new Error('Continuous commentary is enabled; refusing to run the bounded benchmark.');
  }
  return {
    accountId: process.env.CLOUDFLARE_ACCOUNT_ID!,
    apiToken: process.env.CLOUDFLARE_API_TOKEN!,
    model: process.env.CLOUDFLARE_AI_MODEL!,
  };
}

async function main(): Promise<void> {
  const live = readOptionFlag('--live');
  const phase = readPhase();
  const scriptPath = fileURLToPath(import.meta.url);
  const outputDirectory = getGraniteBenchmarkOutputDirectory(scriptPath);
  if (readOptionFlag('--rescore')) {
    if (live || phase) throw new Error('Rescoring is offline only.');
    const accuracyV2 = existsSync(resolve(outputDirectory, GRANITE_ACCURACY_V2_OUTPUT_FILE))
      ? await auditGraniteAccuracyV2(outputDirectory) : undefined;
    const report = await rescoreGraniteReport(outputDirectory, accuracyV2?.startingBudget);
    console.log(JSON.stringify({ liveRequests: 0, ...summarizeGraniteBenchmark(report), accuracyV2 }, null, 2));
    return;
  }
  if (!live) {
    const deliveries = generateSyntheticBenchmarkDeliveries(2_000, GRANITE_BENCHMARK_SEED);
    const fixtures = selectBenchmarkFixtures(deliveries);
    const diagnosticRows = fixtures.comparison.slice(0, 2);
    const prompts = GRANITE_BENCHMARK_CANDIDATES.map((strategy) => {
      const current = buildBenchmarkPrompt(strategy, diagnosticRows);
      const historical = buildBenchmarkPrompt('compact', diagnosticRows);
      return {
        strategy,
        promptCharacters: current.prompt.length,
        compactBaselineCharacters: historical.prompt.length,
        reductionPercent: Number(
          (
            ((historical.prompt.length - current.prompt.length) / historical.prompt.length) *
            100
          ).toFixed(1),
        ),
      };
    });
    const accuracyManifest = existsSync(resolve(outputDirectory, GRANITE_ACCURACY_V2_MANIFEST_FILE))
      ? await getAccuracyV2Manifest(outputDirectory) : null;
    console.log(
      JSON.stringify(
        {
          mode: 'offline',
          liveRequests: 0,
          seed: GRANITE_BENCHMARK_SEED,
          syntheticDeliveries: deliveries.length,
          categories: summarizeDeliveryCategories(deliveries),
          comparisonFixtures: fixtures.comparison.map((row) => row.id),
          heldOutFixtures: fixtures.heldOut.map((row) => row.id),
          disjointFixtureSets: !fixtures.comparison.some((row) =>
            fixtures.heldOut.some((candidate) => candidate.seq === row.seq),
          ),
          promptStrategies: GRANITE_BENCHMARK_CANDIDATES,
          diagnosticPromptSizes: prompts,
          accuracyV2: accuracyManifest ? {
            manifestFile: GRANITE_ACCURACY_V2_MANIFEST_FILE,
            manifestDigest: accuracyManifest.digest,
            seed: accuracyManifest.seed,
            promptVersion: accuracyManifest.promptVersion,
            scorerVersion: accuracyManifest.scorerVersion,
            evaluationCalls: accuracyManifest.evaluationCalls,
            candidateComparison: compareAccuracyV2PromptDesigns(accuracyManifest.pairs),
            frozenPairs: accuracyManifest.pairs.map((pair) => ({
              pairId: pair.pairId,
              categories: pair.category,
              identities: pair.identities,
              normalizedPairKey: pair.normalizedPairKey,
            })),
          } : null,
          batchOptions: [1, 2, 3, 4, 6].map((batchSize) =>
            projectBatchLatency({
              batchSize,
              batchWaitMs: 2_800,
              inferenceP50Ms: 0,
              inferenceP95Ms: 0,
            }),
          ),
          queueRecovery: [15, 60, 300].map((seconds) =>
            projectQueueRecovery({
              outageMs: seconds * 1_000,
              inferenceLatencyMs: 1_000,
              concurrency: 1,
            }),
          ),
          note: 'Offline deterministic projections only; no provider call was made.',
        },
        null,
        2,
      ),
    );
    return;
  }

  if (!phase) {
    throw new Error(
      'Live requests require an explicit --phase to prevent accidental multi-phase runs.',
    );
  }
  const config = getRequiredProviderConfig();
  if (phase === 'accuracy-v2') {
    const { report, budget } = await runGraniteAccuracyV2({
      outputDirectory,
      sourceBudgetPath: getGraniteBenchmarkSourceBudgetPath(),
      ...config,
    });
    console.log(
      JSON.stringify(
        {
          phase,
          requests: report.requests.length,
          expectedLines: report.requests.reduce((sum, item) => sum + item.expectedCount, 0),
          parsedLines: report.requests.reduce((sum, item) => sum + item.parsedCount, 0),
          validatorAcceptedLines: report.requests.reduce(
            (sum, item) => sum + item.acceptedCount,
            0,
          ),
          completed: report.completed,
          stoppedReason: report.stoppedReason,
          cumulativeAttempts: budget.attempts,
          remainingAttempts: GRANITE_BENCHMARK_MAX_REQUESTS - budget.attempts,
          cumulativeEstimatedNeurons: Number(budget.estimatedNeurons.toFixed(6)),
          remainingEstimatedNeurons: Number(
            Math.max(0, GRANITE_BENCHMARK_MAX_NEURONS - budget.estimatedNeurons).toFixed(6),
          ),
        },
        null,
        2,
      ),
    );
    return;
  }
  const result = await runGraniteBenchmarkPhase({
    phase,
    outputDirectory,
    sourceBudgetPath: getGraniteBenchmarkSourceBudgetPath(),
    ...config,
  });
  console.log(
    JSON.stringify(
      {
        phase,
        ledgerImported: result.ledgerImported,
        cumulativeAttempts: result.budget.attempts,
        remainingAttempts: GRANITE_BENCHMARK_MAX_REQUESTS - result.budget.attempts,
        cumulativeEstimatedNeurons: Number(result.budget.estimatedNeurons.toFixed(6)),
        remainingEstimatedNeurons: Number(
          Math.max(0, GRANITE_BENCHMARK_MAX_NEURONS - result.budget.estimatedNeurons).toFixed(6),
        ),
        summary: result.summary,
      },
      null,
      2,
    ),
  );
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  main().catch((error: unknown) => {
    const safeMessage =
      error instanceof CloudflareProviderError
        ? `${error.code}: ${error.message}`
        : error instanceof Error
          ? error.message
          : 'Benchmark stopped due to an unknown error.';
    console.error(safeMessage);
    process.exitCode = 1;
  });
}
