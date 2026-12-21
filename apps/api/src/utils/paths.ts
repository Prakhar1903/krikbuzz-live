import path from 'node:path';
import { fileURLToPath } from 'node:url';

const currentDir = path.dirname(fileURLToPath(import.meta.url));

/**
 * Resolves the repository root regardless of whether code runs from
 * apps/api/src/utils (tsx/vitest) or apps/api/dist/utils (compiled JS).
 */
export function getRepoRoot(): string {
  return path.resolve(currentDir, '../../../../');
}

export function getMigrationsDir(): string {
  return path.join(getRepoRoot(), 'database', 'migrations');
}

export function getSeedsDir(): string {
  return path.join(getRepoRoot(), 'database', 'seeds');
}

export function getWebDistDir(): string {
  return path.join(getRepoRoot(), 'apps', 'web', 'dist');
}
