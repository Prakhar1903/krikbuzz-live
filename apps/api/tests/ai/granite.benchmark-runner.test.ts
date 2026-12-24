import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  GRANITE_BENCHMARK_CANDIDATES,
  GRANITE_BENCHMARK_MAX_NEURONS,
  HISTORICAL_GRANITE_BASELINE,
  runGraniteBenchmarkPhase,
  rescoreGraniteReport,
  summarizeGraniteBenchmark,
} from '../../src/modules/ai/granite.benchmark-runner.js';
import { CLOUDFLARE_GRANITE_MODEL } from '../../src/modules/ai/cloudflare.provider.js';

const directories: string[] = [];

async function createFixture(): Promise<{
  readonly root: string;
  readonly output: string;
  readonly sourceBudget: string;
}> {
  const root = await mkdtemp(join(tmpdir(), 'granite-runner-'));
  directories.push(root);
  const output = join(root, 'api', '.benchmark-output');
  const sourceBudget = join(root, 'original', 'session-57a-budget.json');
  await mkdir(join(root, 'original'), { recursive: true });
  await writeFile(
    sourceBudget,
    `${JSON.stringify({
      version: 1,
      createdAt: '2026-12-24T10:11:09.763Z',
      updatedAt: '2026-12-24T10:11:48.710Z',
      attempts: 15,
      successfulRequests: 12,
      failedRequests: 3,
      unknownUsageRequests: 0,
      estimatedNeurons: 39.24401999999,
      inFlight: null,
    })}\n`,
    { mode: 0o600 },
  );
  return { root, output, sourceBudget };
}

function responseForPrompt(prompt: string, jsonMode: boolean): string {
  const rows = prompt
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => /^\d+:/.test(line));
  const lines = rows.map((row) => {
    const [id, ...facts] = row.replace(':', '').split(' ');
    const getValue = (key: string): string | undefined =>
      facts.find((field) => field.startsWith(`${key}=`))?.slice(key.length + 1);
    const boundary = getValue('boundary');
    const wicket = getValue('wicket');
    const extras = getValue('extra');
    const total = Number(getValue('runs') ?? 0);
    const bat = Number(getValue('bat') ?? 0);
    const prefix = getValue('freehit') === '1' ? 'Free hit: ' : '';
    let text: string;
    const wicketText =
      wicket === 'caught'
        ? `Caught, batter is out.`
        : wicket === 'bowled'
          ? `Bowled, batter is out.`
          : wicket === 'lbw'
            ? `Out lbw, batter is gone.`
            : null;
    if (getValue('match-end') === '1') {
      text = [wicketText, 'Match is over.'].filter(Boolean).join(' ');
    } else if (getValue('innings-end') === '1') {
      text = [wicketText, 'End of the innings.'].filter(Boolean).join(' ');
    } else if (wicketText) text = wicketText;
    else if (boundary === '4') text = 'FOUR!';
    else if (boundary === '6') text = 'SIX!';
    else if (extras === 'wide') text = `${total} wides.`;
    else if (extras === 'no_ball') {
      text = bat === 0 ? 'No-ball, no run off the bat.' : `${bat} runs off the bat on a no-ball.`;
    } else if (extras === 'bye') text = `${total} bye.`;
    else if (extras === 'leg_bye') text = `${total} leg-bye.`;
    else if (total === 0) text = 'No run.';
    else if (total === 1) text = 'A single.';
    else text = `${total} runs.`;
    return { id: id!, text: `${prefix}${text}` };
  });
  return jsonMode
    ? JSON.stringify({ lines })
    : lines.map((line) => `${line.id}|${line.text}`).join('\n');
}

function successfulFetchMock(): ReturnType<typeof vi.fn<typeof fetch>> {
  return vi.fn<typeof fetch>(async (_input, init) => {
    const body = JSON.parse(String(init?.body)) as {
      messages: { content: string }[];
      response_format?: unknown;
    };
    const text = responseForPrompt(body.messages[0]!.content, body.response_format !== undefined);
    return new Response(
      JSON.stringify({
        success: true,
        result: {
          response: text,
          usage: {
            prompt_tokens: Math.ceil(body.messages[0]!.content.length / 4),
            completion_tokens: Math.ceil(text.length / 4),
          },
        },
      }),
      { headers: { 'content-type': 'application/json' } },
    );
  });
}

const config = {
  accountId: '0123456789abcdef0123456789abcdef',
  apiToken: 'test-token-never-logged',
  model: CLOUDFLARE_GRANITE_MODEL,
  timeoutMs: 1_000,
};

afterEach(async () => {
  await Promise.all(directories.splice(0).map((directory) => rm(directory, { recursive: true })));
});

describe('Granite benchmark phase runner', () => {
  it('runs paired comparisons and held-out validation using only mocked inference', async () => {
    const fixture = await createFixture();
    const fetchMock = successfulFetchMock();
    const shared = {
      ...config,
      outputDirectory: fixture.output,
      sourceBudgetPath: fixture.sourceBudget,
      fetchImplementation: fetchMock,
    };

    const diagnostic = await runGraniteBenchmarkPhase({ ...shared, phase: 'diagnostic' });
    expect(diagnostic.ledgerImported).toBe(true);
    expect(diagnostic.report.historicalBaseline).toEqual(HISTORICAL_GRANITE_BASELINE);
    expect(diagnostic.report.requests).toHaveLength(2);
    expect(diagnostic.report.requests.every((record) => record.acceptedCount === 2)).toBe(true);

    const comparison = await runGraniteBenchmarkPhase({ ...shared, phase: 'comparison' });
    expect(
      comparison.report.requests.filter((record) => record.phase === 'comparison'),
    ).toHaveLength(16);
    expect(comparison.report.unseenAllowance?.neurons).toBeGreaterThan(0);

    const heldOut = await runGraniteBenchmarkPhase({ ...shared, phase: 'unseen-validation' });
    expect(heldOut.ledgerImported).toBe(false);
    expect(
      heldOut.report.requests.filter((record) => record.phase === 'unseen-validation'),
    ).toHaveLength(8);
    expect(heldOut.report.completedPhases).toEqual([
      'diagnostic',
      'comparison',
      'unseen-validation',
    ]);
    expect(heldOut.summary).toMatchObject({
      current: {
        attemptsThisRun: 26,
        expectedLines: 52,
        acceptedLines: 52,
        winner: expect.stringMatching(/compact-local|json-local/),
      },
    });
    expect(heldOut.budget.attempts).toBe(41);
    expect(heldOut.budget.estimatedNeurons).toBeLessThan(GRANITE_BENCHMARK_MAX_NEURONS);
    expect(fetchMock).toHaveBeenCalledTimes(26);
    expect((await stat(join(fixture.output, 'session-57a-budget.json'))).mode & 0o777).toBe(0o600);
    expect(
      (await stat(join(fixture.output, 'session-57a-granite-results.json'))).mode & 0o777,
    ).toBe(0o600);

    const persisted = JSON.parse(
      await readFile(join(fixture.output, 'session-57a-granite-results.json'), 'utf8'),
    ) as { requests: unknown[] };
    expect(persisted.requests).toHaveLength(26);
    const novel = await runGraniteBenchmarkPhase({ ...shared, phase: 'novel-pairs' });
    const prior = new Set(heldOut.report.requests.flatMap((r) => r.deliveryIds));
    const extra = novel.report.requests.filter((r) => r.phase === 'novel-pairs');
    expect(extra).toHaveLength(8);
    expect(extra.every((r) => r.deliveryIds.every((id) => !prior.has(id)))).toBe(true);
    const ledger = join(fixture.output, 'session-57a-budget.json');
    const before = await readFile(ledger, 'utf8');
    const rescored = await rescoreGraniteReport(fixture.output);
    expect(rescored.requests).toHaveLength(34);
    expect(await readFile(ledger, 'utf8')).toEqual(before);
    expect(fetchMock).toHaveBeenCalledTimes(34);
  });

  it('retains failed-call reservations and the expected-line denominator on early stop', async () => {
    const fixture = await createFixture();
    const fetchMock = vi.fn<typeof fetch>(
      async () => new Response('provider unavailable', { status: 503 }),
    );
    const options = {
      ...config,
      phase: 'diagnostic' as const,
      outputDirectory: fixture.output,
      sourceBudgetPath: fixture.sourceBudget,
      fetchImplementation: fetchMock,
    };

    await expect(runGraniteBenchmarkPhase(options)).rejects.toThrow(/Two requests failed/);
    const report = JSON.parse(
      await readFile(join(fixture.output, 'session-57a-granite-results.json'), 'utf8'),
    ) as {
      requests: Array<{
        expectedCount: number;
        parsedCount: number;
        acceptedCount: number;
        fallbackCount: number;
        errorCode: string | null;
      }>;
      stoppedReason: string;
    };
    expect(report.requests).toHaveLength(2);
    expect(report.requests.map((record) => record.expectedCount)).toEqual([2, 2]);
    expect(report.requests.map((record) => record.parsedCount)).toEqual([0, 0]);
    expect(report.requests.map((record) => record.acceptedCount)).toEqual([0, 0]);
    expect(report.requests.map((record) => record.fallbackCount)).toEqual([2, 2]);
    expect(report.requests.every((record) => record.errorCode === 'PROVIDER_UNAVAILABLE')).toBe(
      true,
    );
    expect(report.stoppedReason).toMatch(/Two requests failed/);

    const budget = JSON.parse(
      await readFile(join(fixture.output, 'session-57a-budget.json'), 'utf8'),
    ) as {
      attempts: number;
      failedRequests: number;
      estimatedNeurons: number;
      inFlight: unknown;
    };
    expect(budget).toMatchObject({ attempts: 17, failedRequests: 5, inFlight: null });
    expect(budget.estimatedNeurons).toBeGreaterThan(39.24401999999);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    await expect(runGraniteBenchmarkPhase(options)).rejects.toThrow(
      /Diagnostic phase can only start once/,
    );
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('keeps failures and missing outputs in every strategy denominator', () => {
    const report = {
      version: 1 as const,
      createdAt: '2026-12-24T00:00:00.000Z',
      updatedAt: '2026-12-24T00:00:00.000Z',
      model: CLOUDFLARE_GRANITE_MODEL,
      seed: 20_261_224,
      syntheticDeliveryCount: 2_000,
      comparisonDeliveryIds: [],
      heldOutDeliveryIds: [],
      categoryCounts: {},
      historicalBaseline: HISTORICAL_GRANITE_BASELINE,
      startingBudget: { attempts: 15, estimatedNeurons: 39.24402 },
      requests: [
        {
          phase: 'diagnostic' as const,
          strategy: GRANITE_BENCHMARK_CANDIDATES[0],
          temperature: 0 as const,
          maxTokens: 48,
          deliveryIds: ['S1', 'S2'],
          fixtures: [],
          promptCharacters: 100,
          output: null,
          validation: null,
          expectedCount: 2,
          parsedCount: 0,
          acceptedCount: 0,
          fallbackCount: 2,
          promptTokens: null,
          completionTokens: null,
          estimatedNeurons: 1,
          latencyMs: null,
          finishReason: null,
          truncated: false,
          errorCode: 'PROVIDER_UNAVAILABLE',
        },
      ],
      completedPhases: [],
      unseenAllowance: null,
      stoppedReason: null,
    };
    const summary = summarizeGraniteBenchmark(report);
    expect(summary).toMatchObject({
      current: {
        expectedLines: 2,
        parsedLines: 0,
        acceptedLines: 0,
        fallbackLines: 2,
        strategies: [
          { strategy: 'compact-local', total: { expected: 2, accepted: 0, fallback: 2 } },
          { strategy: 'json-local', total: { expected: 0, accepted: 0, fallback: 0 } },
        ],
        winner: null,
      },
    });
  });
});
