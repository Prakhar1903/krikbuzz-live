import { chmod, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  acquireGraniteBenchmarkLock,
  loadOrImportGraniteBudget,
  validateGraniteBenchmarkBudget,
  writeGraniteBudget,
  type GraniteBenchmarkBudget,
} from '../../src/modules/ai/granite.budget.js';

const directories: string[] = [];

async function createFixture(): Promise<{
  readonly directory: string;
  readonly source: string;
  readonly destination: string;
}> {
  const directory = await mkdtemp(join(tmpdir(), 'granite-budget-'));
  directories.push(directory);
  const source = join(directory, 'source-budget.json');
  const destination = join(directory, 'output', 'session-57a-budget.json');
  return { directory, source, destination };
}

function baseline(overrides: Partial<GraniteBenchmarkBudget> = {}): GraniteBenchmarkBudget {
  return {
    version: 1,
    createdAt: '2026-12-24T10:11:09.763Z',
    updatedAt: '2026-12-24T10:11:48.710Z',
    attempts: 15,
    successfulRequests: 12,
    failedRequests: 3,
    unknownUsageRequests: 0,
    estimatedNeurons: 39.24401999999,
    inFlight: null,
    ...overrides,
  };
}

afterEach(async () => {
  await Promise.all(directories.splice(0).map((directory) => rm(directory, { recursive: true })));
});

describe('Granite benchmark budget safety', () => {
  it('imports the validated source once and keeps the existing destination on restart', async () => {
    const { directory, source, destination } = await createFixture();
    await writeFile(source, JSON.stringify(baseline()), { mode: 0o600 });

    const first = await loadOrImportGraniteBudget(destination, source);
    expect(first).toMatchObject({ imported: true, state: baseline() });
    expect((await stat(destination)).mode & 0o777).toBe(0o600);
    expect((await stat(join(directory, 'output'))).mode & 0o777).toBe(0o700);

    await writeFile(source, JSON.stringify(baseline({ attempts: 16, failedRequests: 4 })), {
      mode: 0o600,
    });
    await expect(loadOrImportGraniteBudget(destination, source)).rejects.toThrow(/Divergent/);
    expect(JSON.parse(await readFile(destination, 'utf8'))).toMatchObject(baseline());
  });

  it('refuses missing, inconsistent, permissive, or unresolved source ledgers', async () => {
    const { source, destination } = await createFixture();
    await expect(loadOrImportGraniteBudget(destination, source)).rejects.toThrow();

    await writeFile(source, JSON.stringify(baseline({ successfulRequests: 11 })), { mode: 0o600 });
    await expect(loadOrImportGraniteBudget(destination, source)).rejects.toThrow(
      /internally inconsistent/,
    );

    await writeFile(
      source,
      JSON.stringify(baseline({ attempts: 16, inFlight: { reservedNeurons: 1 } })),
      { mode: 0o600 },
    );
    await expect(loadOrImportGraniteBudget(destination, source)).rejects.toThrow(
      /unresolved reservation/,
    );

    await writeFile(source, JSON.stringify(baseline()), { mode: 0o600 });
    await chmod(source, 0o644);
    await expect(loadOrImportGraniteBudget(destination, source)).rejects.toThrow(
      /permissions are not private/,
    );
  });

  it('preserves an existing destination and rejects invalid totals', async () => {
    const { source, destination } = await createFixture();
    await writeFile(source, JSON.stringify(baseline()), { mode: 0o600 });
    const newer = baseline({
      attempts: 16,
      successfulRequests: 12,
      failedRequests: 4,
      estimatedNeurons: 42,
      updatedAt: '2026-12-24T11:00:00.000Z',
    });
    await writeGraniteBudget(destination, newer);

    const loaded = await loadOrImportGraniteBudget(destination, source);
    expect(loaded).toMatchObject({ imported: false, state: newer });
    expect(() =>
      validateGraniteBenchmarkBudget({
        ...baseline(),
        failedRequests: -1,
      }),
    ).toThrow(/internally inconsistent/);
  });

  it('uses an exclusive lock and releases it only through its owner', async () => {
    const { directory } = await createFixture();
    const release = await acquireGraniteBenchmarkLock(directory);
    await expect(acquireGraniteBenchmarkLock(directory)).rejects.toThrow(/lock already exists/);
    await release();

    const releaseAfterRestart = await acquireGraniteBenchmarkLock(directory);
    await releaseAfterRestart();
  });
});
