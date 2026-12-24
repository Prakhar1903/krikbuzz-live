import { generateSyntheticBenchmarkDeliveries, validateCommentaryBatch } from '../../src/modules/ai/granite.benchmark.js';
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  auditGraniteAccuracyV2,
  compareAccuracyV2PromptDesigns,
  GRANITE_ACCURACY_V2_MANIFEST_FILE,
  GRANITE_ACCURACY_V2_OUTPUT_FILE,
  prepareGraniteAccuracyV2,
  recordGraniteAccuracyV2Reviews,
  runGraniteAccuracyV2,
  summarizeGraniteAccuracyV2,
  type AccuracyV2Review,
  type AccuracyV2Report,
  type AccuracyV2Request,
} from '../../src/modules/ai/granite.accuracy-v2.js';
import { CLOUDFLARE_GRANITE_MODEL } from '../../src/modules/ai/cloudflare.provider.js';

const roots: string[] = [];
const ORIGINAL_REQUESTS = 34;
const ORIGINAL_ATTEMPTS = 15 + ORIGINAL_REQUESTS;
const ORIGINAL_NEURONS = 52.328688;

async function fixture(options: { readonly attempts?: number; readonly neurons?: number } = {}) {
  const root = await mkdtemp(join(tmpdir(), 'granite-accuracy-v2-'));
  roots.push(root);
  const output = join(root, 'api', '.benchmark-output');
  const sourceDirectory = join(root, 'source');
  await mkdir(output, { recursive: true, mode: 0o700 });
  await mkdir(sourceDirectory, { recursive: true, mode: 0o700 });
  const sourceBudget = join(sourceDirectory, 'session-57a-budget.json');
  const createdAt = '2026-12-24T10:11:09.763Z';
  const baseline = {
    version: 1,
    createdAt,
    updatedAt: '2026-12-24T10:11:48.710Z',
    attempts: 15,
    successfulRequests: 12,
    failedRequests: 3,
    unknownUsageRequests: 0,
    estimatedNeurons: 39.24401999999,
    inFlight: null,
  };
  await writeFile(sourceBudget, `${JSON.stringify(baseline)}\n`, { mode: 0o600 });
  const totalNeurons = options.neurons ?? ORIGINAL_NEURONS;
  const originalRequestCharge =
    (totalNeurons - baseline.estimatedNeurons) / ORIGINAL_REQUESTS;
  const ledger = {
    ...baseline,
    attempts: options.attempts ?? ORIGINAL_ATTEMPTS,
    successfulRequests: (options.attempts ?? ORIGINAL_ATTEMPTS) - 3,
    failedRequests: 3,
    estimatedNeurons: totalNeurons,
  };
  await writeFile(join(output, 'session-57a-budget.json'), `${JSON.stringify(ledger)}\n`, {
    mode: 0o600,
  });
  const oldReport = {
    version: 1,
    createdAt,
    updatedAt: createdAt,
    model: CLOUDFLARE_GRANITE_MODEL,
    seed: 20_261_224,
    syntheticDeliveryCount: 2_000,
    comparisonDeliveryIds: [],
    heldOutDeliveryIds: [],
    categoryCounts: {},
    historicalBaseline: {},
    startingBudget: {
      attempts: 15,
      estimatedNeurons: baseline.estimatedNeurons,
    },
    requests: Array.from({ length: ORIGINAL_REQUESTS }, (_, index) => ({
      phase: 'novel-pairs',
      estimatedNeurons: originalRequestCharge,
      errorCode: null,
      deliveryIds: [`old-${index}`],
      output: 'historical synthetic output',
      fixtures: [],
    })),
    completedPhases: ['diagnostic', 'comparison', 'unseen-validation', 'novel-pairs'],
    unseenAllowance: null,
    stoppedReason: null,
  };
  const oldReportPath = join(output, 'session-57a-granite-results.json');
  await writeFile(oldReportPath, `${JSON.stringify(oldReport, null, 2)}\n`, { mode: 0o600 });
  return { root, output, sourceBudget, oldReportPath };
}

function mockedFetch(): ReturnType<typeof vi.fn<typeof fetch>> {
  return vi.fn<typeof fetch>(async (_input, init) => {
    const body = JSON.parse(String(init?.body)) as {
      messages: { content: string }[];
    };
    const ids = [...body.messages[0]!.content.matchAll(/Ball ([12]):/g)].map((match) => match[1]);
    const text = ids.map((id) => `${id}|A single off the bat.`).join('\n');
    return new Response(
      JSON.stringify({
        success: true,
        result: {
          response: text,
          usage: { prompt_tokens: 72, completion_tokens: 12 },
        },
      }),
      { headers: { 'content-type': 'application/json' } },
    );
  });
}

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true })));
});

describe('Granite accuracy-v2 frozen evaluation', () => {
  it('prepares an immutable, fresh adjacent-pair manifest and compares prompt cost offline', async () => {
    const local = await fixture();
    const originalReport = await readFile(local.oldReportPath, 'utf8');
    const manifest = await prepareGraniteAccuracyV2(local.output, local.sourceBudget);
    const repeated = await prepareGraniteAccuracyV2(local.output, local.sourceBudget);

    expect(manifest.digest).toBe(repeated.digest);
    expect(manifest.seed).toBe(20_261_225);
    expect(manifest.pairs).toHaveLength(10);
    expect(new Set(manifest.pairs.map((pair) => pair.normalizedPairKey)).size).toBe(10);
    expect(
      manifest.pairs.every(
        (pair) =>
          pair.identities[0].sequence + 1 === pair.identities[1].sequence &&
          pair.identities[0].cycleNumber === pair.identities[1].cycleNumber &&
          pair.identities[0].innings === pair.identities[1].innings,
      ),
    ).toBe(true);
    expect(manifest.pairs.map((pair) => pair.category)).toEqual([
      ['single', 'wide-running'],
      ['wide-running', 'single'],
      ['dot', 'wicket-caught'],
      ['wicket-caught', 'dot'],
      ['no-ball-bat-runs', 'free-hit'],
      ['leg-bye', 'single'],
      ['single', 'leg-bye'],
      ['dot', 'bye'],
      ['four', 'leg-bye'],
      ['six', 'wicket-caught'],
    ]);
    expect(manifest.pairs[0]?.prompt).toContain('batter runs');
    expect(manifest.pairs[0]?.prompt).toContain('wide');
    expect(manifest.pairs[0]?.prompt).not.toContain('S1010');
    expect(await readFile(local.oldReportPath, 'utf8')).toBe(originalReport);
    expect((await stat(join(local.output, GRANITE_ACCURACY_V2_MANIFEST_FILE))).mode & 0o777).toBe(
      0o600,
    );

    const comparison = compareAccuracyV2PromptDesigns(manifest.pairs);
    expect(comparison).toHaveLength(2);
    expect(comparison.every((candidate) => candidate.estimatedNeuronsPerDay < 8_000)).toBe(true);
    expect(comparison[0]?.design).toBe('broadcast-labeled-v2');
  });

  it('runs at most ten sequential mocked calls, keeps the old report intact, and preserves failures in coverage', async () => {
    const local = await fixture();
    const originalReport = await readFile(local.oldReportPath, 'utf8');
    const manifest = await prepareGraniteAccuracyV2(local.output, local.sourceBudget);
    const fetch = mockedFetch();
    const result = await runGraniteAccuracyV2({
      outputDirectory: local.output,
      sourceBudgetPath: local.sourceBudget,
      accountId: '0123456789abcdef0123456789abcdef',
      apiToken: 'never-logged-test-token',
      model: CLOUDFLARE_GRANITE_MODEL,
      fetchImplementation: fetch,
    });

    expect(result.report.requests).toHaveLength(10);
    expect(result.report.requests.every((request) => request.expectedCount === 2)).toBe(true);
    expect(result.budget.attempts).toBe(ORIGINAL_ATTEMPTS + 10);
    expect(result.budget.inFlight).toBeNull();
    expect(fetch).toHaveBeenCalledTimes(10);
    expect(await readFile(local.oldReportPath, 'utf8')).toBe(originalReport);
    await expect(
      runGraniteAccuracyV2({
        outputDirectory: local.output,
        sourceBudgetPath: local.sourceBudget,
        accountId: '0123456789abcdef0123456789abcdef',
        apiToken: 'never-logged-test-token',
        model: CLOUDFLARE_GRANITE_MODEL,
        fetchImplementation: fetch,
      }),
    ).rejects.toThrow(/already complete/);
    expect(fetch).toHaveBeenCalledTimes(10);

    const reportPath = join(local.output, GRANITE_ACCURACY_V2_OUTPUT_FILE);
    const persisted = JSON.parse(await readFile(reportPath, 'utf8')) as typeof result.report;
    const reviews: Record<string, AccuracyV2Review> = {};
    let incorrectUsed = false;
    let falseRejectionUsed = false;
    for (const request of persisted.requests) {
      for (const id of request.deliveryIds) {
        const line = request.validation?.lines.find((item) => item.id === id);
        if (line?.accepted && !incorrectUsed) {
          incorrectUsed = true;
          reviews[id] = {
            factualAssessment: 'incorrect',
            readability: 'unreadable',
            rejectionReason: 'deliberately adversarial unit-test review',
            note: 'This label is synthetic test data, not a human audit.',
          };
        } else if (line?.accepted) {
          reviews[id] = {
            factualAssessment: 'correct',
            readability: 'natural',
            rejectionReason: null,
            note: 'This label is synthetic test data, not a human audit.',
          };
        } else if (line && !falseRejectionUsed) {
          falseRejectionUsed = true;
          reviews[id] = {
            factualAssessment: 'correct',
            readability: 'natural',
            rejectionReason: null,
            note: 'This line is intentionally marked as a validator false rejection.',
          };
        } else if (line) {
          reviews[id] = {
            factualAssessment: 'uncertain',
            readability: 'unreadable',
            rejectionReason: 'mock line not accepted',
            note: 'This label is synthetic test data, not a human audit.',
          };
        } else {
          reviews[id] = {
            factualAssessment: 'not_generated',
            readability: 'not_applicable',
            rejectionReason: 'mock line not accepted',
            note: 'This label is synthetic test data, not a human audit.',
          };
        }
      }
    }
    const reviewed = await recordGraniteAccuracyV2Reviews(local.output, reviews);
    const summary = summarizeGraniteAccuracyV2(manifest, reviewed);
    expect(summary).toMatchObject({
      requests: 10,
      expectedLines: 20,
      independentlyReviewedLines: 20,
      factualIncorrect: 1,
      falseAcceptance: 1,
      falseRejection: 1,
    });
    expect(summary.readableAiLines).toBeGreaterThan(0);
    const original = await readFile(reportPath, 'utf8');
    const ledgerPath = join(local.output, 'session-57a-budget.json');
    const ledger = await readFile(ledgerPath, 'utf8');
    const audit = await auditGraniteAccuracyV2(local.output);
    expect(audit.offline.lines).toHaveLength(20);
    expect(audit.offline.fallbackNeeded + audit.offline.usable).toBe(20);
    await expect(recordGraniteAccuracyV2Reviews(local.output, reviews)).rejects.toThrow(/already recorded/);
    expect(await readFile(reportPath, 'utf8')).toBe(original);
    expect(await readFile(ledgerPath, 'utf8')).toBe(ledger);
    const changed = JSON.parse(original);
    changed.requests[1] = changed.requests[0];
    await writeFile(reportPath, JSON.stringify(changed));
    await expect(auditGraniteAccuracyV2(local.output)).rejects.toThrow(/pair order/);
    const badUsage = JSON.parse(original);
    badUsage.requests[0].promptTokens++;
    await writeFile(reportPath, JSON.stringify(badUsage));
    await expect(auditGraniteAccuracyV2(local.output)).rejects.toThrow(/token usage/);
    expect(fetch).toHaveBeenCalledTimes(10);
  });

  it('reviews natural commentary independently from the frozen scorer', () => {
    const deliveries = generateSyntheticBenchmarkDeliveries(2_000, 20_261_225);
    function check(id: string, text: string, strictBroadcast = true) {
      const row = deliveries.find(item => item.id === id)!;
      return validateCommentaryBatch(`1|${text}`, [row], new Map(), {
        responseIdMap: new Map([['1', id]]), includesTrackingFacts: false, strictBroadcast,
      }).acceptedCount;
    }
    expect(check('S28', 'Caught! Wicket down.', false)).toBe(0);
    expect(check('S28', 'Caught! Wicket down.')).toBe(1);
    expect(check('S27', 'Caught! Wicket down.')).toBe(0);
    expect(check('S27', 'Six! Six boundaries!')).toBe(0);
    expect(check('S988', 'Wide wide wide')).toBe(0);
    expect(check('S988', 'Two wides added')).toBe(1);
    expect(check('S1010', '1 run, 1 run by batter.')).toBe(0);
    expect(check('S1010', 'A single off the bat.')).toBe(1);
  });

  it('blocks before inference when a reservation cannot fit under the cumulative cap', async () => {
    const local = await fixture({ attempts: 49, neurons: 99 });
    await prepareGraniteAccuracyV2(local.output, local.sourceBudget);
    const fetch = mockedFetch();
    await expect(
      runGraniteAccuracyV2({
        outputDirectory: local.output,
        sourceBudgetPath: local.sourceBudget,
        accountId: '0123456789abcdef0123456789abcdef',
        apiToken: 'never-logged-test-token',
        model: CLOUDFLARE_GRANITE_MODEL,
        fetchImplementation: fetch,
      }),
    ).rejects.toThrow(/reservation would exceed/);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('resumes after retained provider failures without retrying failed pairs or shrinking coverage', async () => {
    const local = await fixture();
    const manifest = await prepareGraniteAccuracyV2(local.output, local.sourceBudget);
    const failedPair = manifest.pairs[0]!;
    const chargedReservation = 2.10792;
    const partialRequest: AccuracyV2Request = {
      pairId: failedPair.pairId,
      deliveryIds: failedPair.identities.map((identity) => `S${identity.sequence}`) as [
        string,
        string,
      ],
      output: null,
      validation: null,
      parsedCount: 0,
      acceptedCount: 0,
      expectedCount: 2,
      promptTokens: null,
      completionTokens: null,
      estimatedNeurons: chargedReservation,
      latencyMs: null,
      truncated: false,
      errorCode: 'NETWORK_ERROR',
      reviews: null,
    };
    const partialReport: AccuracyV2Report = {
      version: 2,
      createdAt: '2026-12-24T11:00:00.000Z',
      updatedAt: '2026-12-24T11:00:00.000Z',
      manifestDigest: manifest.digest,
      model: manifest.model,
      seed: manifest.seed,
      promptVersion: manifest.promptVersion,
      scorerVersion: manifest.scorerVersion,
      startingBudget: { attempts: ORIGINAL_ATTEMPTS, estimatedNeurons: ORIGINAL_NEURONS },
      requests: [partialRequest],
      completed: false,
      stoppedReason: 'NETWORK_ERROR',
    };
    await writeFile(
      join(local.output, GRANITE_ACCURACY_V2_OUTPUT_FILE),
      `${JSON.stringify(partialReport)}\n`,
      { mode: 0o600 },
    );
    const ledgerPath = join(local.output, 'session-57a-budget.json');
    const ledger = JSON.parse(await readFile(ledgerPath, 'utf8')) as {
      attempts: number;
      failedRequests: number;
      estimatedNeurons: number;
    };
    ledger.attempts += 1;
    ledger.failedRequests += 1;
    ledger.estimatedNeurons += chargedReservation;
    await writeFile(ledgerPath, `${JSON.stringify(ledger)}\n`, { mode: 0o600 });

    const resumedFetch = mockedFetch();
    const resumed = await runGraniteAccuracyV2({
      outputDirectory: local.output,
      sourceBudgetPath: local.sourceBudget,
      accountId: '0123456789abcdef0123456789abcdef',
      apiToken: 'never-logged-test-token',
      model: CLOUDFLARE_GRANITE_MODEL,
      fetchImplementation: resumedFetch,
    });
    expect(resumedFetch).toHaveBeenCalledTimes(9);
    expect(resumed.report.requests).toHaveLength(10);
    expect(resumed.report.requests[0]?.pairId).toBe(failedPair.pairId);
    expect(resumed.report.requests[0]?.errorCode).toBe('NETWORK_ERROR');
    expect(resumed.report.requests.slice(1).every((request) => request.errorCode === null)).toBe(
      true,
    );
    expect(resumed.report.requests.reduce((sum, request) => sum + request.expectedCount, 0)).toBe(
      20,
    );
    const summary = summarizeGraniteAccuracyV2(manifest, resumed.report);
    expect(summary).toMatchObject({
      requests: 10,
      expectedLines: 20,
      parsedLines: 18,
      independentlyReviewedLines: 0,
    });
  });

  it('blocks inference when an earlier reservation was interrupted', async () => {
    const local = await fixture();
    await prepareGraniteAccuracyV2(local.output, local.sourceBudget);
    const ledgerPath = join(local.output, 'session-57a-budget.json');
    const ledger = JSON.parse(await readFile(ledgerPath, 'utf8')) as {
      attempts: number;
      estimatedNeurons: number;
      inFlight: null | { reservedNeurons: number };
    };
    ledger.attempts += 1;
    ledger.estimatedNeurons += 1;
    ledger.inFlight = { reservedNeurons: 1 };
    await writeFile(ledgerPath, `${JSON.stringify(ledger)}\n`, { mode: 0o600 });
    const fetch = mockedFetch();
    await expect(
      runGraniteAccuracyV2({
        outputDirectory: local.output,
        sourceBudgetPath: local.sourceBudget,
        accountId: '0123456789abcdef0123456789abcdef',
        apiToken: 'never-logged-test-token',
        model: CLOUDFLARE_GRANITE_MODEL,
        fetchImplementation: fetch,
      }),
    ).rejects.toThrow(/do not reconcile/);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('rejects a changed frozen manifest without making a provider request', async () => {
    const local = await fixture();
    await prepareGraniteAccuracyV2(local.output, local.sourceBudget);
    const manifestPath = join(local.output, GRANITE_ACCURACY_V2_MANIFEST_FILE);
    const manifest = JSON.parse(await readFile(manifestPath, 'utf8')) as {
      digest: string;
    };
    manifest.digest = '0'.repeat(64);
    await writeFile(manifestPath, `${JSON.stringify(manifest)}\n`, { mode: 0o600 });
    const fetch = mockedFetch();
    await expect(
      runGraniteAccuracyV2({
        outputDirectory: local.output,
        sourceBudgetPath: local.sourceBudget,
        accountId: '0123456789abcdef0123456789abcdef',
        apiToken: 'never-logged-test-token',
        model: CLOUDFLARE_GRANITE_MODEL,
        fetchImplementation: fetch,
      }),
    ).rejects.toThrow(/digest does not match/);
    expect(fetch).not.toHaveBeenCalled();
  });
});
