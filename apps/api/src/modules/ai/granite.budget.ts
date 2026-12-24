import { randomUUID } from 'node:crypto';
import {
  chmod,
  link,
  mkdir,
  open,
  readFile,
  rename,
  stat,
  unlink,
  writeFile,
} from 'node:fs/promises';
import { dirname, resolve } from 'node:path';

export interface GraniteBenchmarkBudget {
  readonly version: 1;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly attempts: number;
  readonly successfulRequests: number;
  readonly failedRequests: number;
  readonly unknownUsageRequests: number;
  readonly estimatedNeurons: number;
  readonly inFlight: { readonly reservedNeurons: number } | null;
}

export interface LoadedGraniteBudget {
  readonly state: GraniteBenchmarkBudget;
  readonly imported: boolean;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isNonNegativeCount(value: unknown): value is number {
  return Number.isSafeInteger(value) && typeof value === 'number' && value >= 0;
}

function isFiniteNonNegative(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0;
}

export function validateGraniteBenchmarkBudget(value: unknown): GraniteBenchmarkBudget {
  if (
    !isRecord(value) ||
    value.version !== 1 ||
    typeof value.createdAt !== 'string' ||
    !Number.isFinite(Date.parse(value.createdAt)) ||
    typeof value.updatedAt !== 'string' ||
    !Number.isFinite(Date.parse(value.updatedAt)) ||
    !isNonNegativeCount(value.attempts) ||
    !isNonNegativeCount(value.successfulRequests) ||
    !isNonNegativeCount(value.failedRequests) ||
    !isNonNegativeCount(value.unknownUsageRequests) ||
    !isFiniteNonNegative(value.estimatedNeurons) ||
    value.successfulRequests + value.failedRequests + (value.inFlight === null ? 0 : 1) !==
      value.attempts ||
    value.unknownUsageRequests > value.successfulRequests
  ) {
    throw new Error('Stored Granite benchmark budget is invalid or internally inconsistent.');
  }

  let inFlight: GraniteBenchmarkBudget['inFlight'] = null;
  if (value.inFlight !== null) {
    if (
      !isRecord(value.inFlight) ||
      !isFiniteNonNegative(value.inFlight.reservedNeurons) ||
      value.inFlight.reservedNeurons <= 0 ||
      value.estimatedNeurons < value.inFlight.reservedNeurons
    ) {
      throw new Error('Stored Granite benchmark reservation is invalid.');
    }
    inFlight = { reservedNeurons: value.inFlight.reservedNeurons };
  }

  return {
    version: 1,
    createdAt: value.createdAt,
    updatedAt: value.updatedAt,
    attempts: value.attempts,
    successfulRequests: value.successfulRequests,
    failedRequests: value.failedRequests,
    unknownUsageRequests: value.unknownUsageRequests,
    estimatedNeurons: value.estimatedNeurons,
    inFlight,
  };
}

async function readBudget(path: string): Promise<GraniteBenchmarkBudget> {
  const fileInfo = await stat(path);
  if ((fileInfo.mode & 0o077) !== 0) {
    throw new Error('Granite benchmark budget file permissions are not private.');
  }
  const value: unknown = JSON.parse(await readFile(path, 'utf8'));
  return validateGraniteBenchmarkBudget(value);
}

async function writeTemporaryBudget(path: string, state: GraniteBenchmarkBudget): Promise<string> {
  const temporary = `${path}.${randomUUID()}.tmp`;
  await writeFile(temporary, `${JSON.stringify(state, null, 2)}\n`, {
    flag: 'wx',
    mode: 0o600,
  });
  await chmod(temporary, 0o600);
  return temporary;
}

export async function loadOrImportGraniteBudget(
  destinationPath: string,
  sourcePath: string,
  expectedSource?: { attempts: number; estimatedNeurons: number },
): Promise<LoadedGraniteBudget> {
  const destination = resolve(destinationPath);
  await mkdir(dirname(destination), { recursive: true, mode: 0o700 });
  await chmod(dirname(destination), 0o700);

  // Both worktrees share one historical allowance. Never merge competing runs.
  try {
    await stat(resolve(dirname(sourcePath), 'session-57a-budget.lock'));
    throw new Error('Source benchmark is locked.');
  } catch (error) {
    if (!(error instanceof Error && 'code' in error && error.code === 'ENOENT')) throw error;
  }
  const source = await readBudget(resolve(sourcePath));
  if (
    expectedSource &&
    (source.attempts !== expectedSource.attempts ||
      Math.abs(source.estimatedNeurons - expectedSource.estimatedNeurons) > 1e-6)
  ) {
    throw new Error('Original worktree usage changed. Reconcile before running live.');
  }
  if (source.inFlight !== null) {
    throw new Error(
      'The original Granite budget has an unresolved reservation; refusing live use.',
    );
  }
  try {
    const current = await readBudget(destination);
    if (
      current.createdAt !== source.createdAt ||
      current.attempts < source.attempts ||
      current.estimatedNeurons < source.estimatedNeurons ||
      current.failedRequests < source.failedRequests ||
      current.successfulRequests < source.successfulRequests ||
      current.unknownUsageRequests < source.unknownUsageRequests
    ) {
      throw new Error('Divergent benchmark budgets. Reconcile both worktrees before running.');
    }
    return { state: current, imported: false };
  } catch (error) {
    if (!(error instanceof Error && 'code' in error && error.code === 'ENOENT')) throw error;
  }

  const temporary = await writeTemporaryBudget(destination, source);
  try {
    await link(temporary, destination);
    return { state: source, imported: true };
  } catch (error) {
    if (!(error instanceof Error && 'code' in error && error.code === 'EEXIST')) throw error;
    return { state: await readBudget(destination), imported: false };
  } finally {
    await unlink(temporary);
  }
}

export async function writeGraniteBudget(
  path: string,
  state: GraniteBenchmarkBudget,
): Promise<void> {
  const destination = resolve(path);
  await mkdir(dirname(destination), { recursive: true, mode: 0o700 });
  await chmod(dirname(destination), 0o700);
  const validated = validateGraniteBenchmarkBudget(state);
  const temporary = await writeTemporaryBudget(destination, validated);
  try {
    await rename(temporary, destination);
  } finally {
    await unlink(temporary).catch((error: unknown) => {
      if (!(error instanceof Error && 'code' in error && error.code === 'ENOENT')) throw error;
    });
  }
}

export async function acquireGraniteBenchmarkLock(
  outputDirectory: string,
): Promise<() => Promise<void>> {
  const directory = resolve(outputDirectory);
  await mkdir(directory, { recursive: true, mode: 0o700 });
  await chmod(directory, 0o700);
  const lockPath = resolve(directory, 'session-57a-budget.lock');
  let lock;
  try {
    lock = await open(lockPath, 'wx', 0o600);
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'EEXIST') {
      throw new Error(
        'A benchmark budget lock already exists. Do not start another live run or clear the lock automatically.',
      );
    }
    throw error;
  }

  return async () => {
    await lock.close();
    await unlink(lockPath);
  };
}
