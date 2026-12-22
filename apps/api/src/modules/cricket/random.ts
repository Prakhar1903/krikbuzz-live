import type { RandomSource, SeededRng } from './types.js';

/**
 * Deterministic 32-bit PRNG (mulberry32) used exclusively for cricket simulation
 * and reproducible tests. Never use for security, tokens, or authentication.
 */
export function createSeededRng(seed: number): SeededRng {
  let state = seed >>> 0;

  return {
    next(): number {
      state = (state + 0x6d2b79f5) >>> 0;
      let t = Math.imul(state ^ (state >>> 15), 1 | state);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    },
    getState(): number {
      return state >>> 0;
    },
  };
}

export function restoreRng(savedState: number): SeededRng {
  return createSeededRng(savedState);
}

export interface WeightedItem<T> {
  readonly value: T;
  readonly weight: number;
}

export function pickWeighted<T>(items: readonly WeightedItem<T>[], rng: RandomSource): T {
  let totalWeight = 0;
  for (const item of items) {
    if (item.weight < 0 || !Number.isFinite(item.weight)) {
      throw new Error('Outcome weights must be finite non-negative numbers.');
    }
    totalWeight += item.weight;
  }

  if (totalWeight <= 0) {
    throw new Error('At least one outcome weight must be greater than zero.');
  }

  const target = rng.next() * totalWeight;
  let cumulative = 0;

  for (const item of items) {
    if (item.weight <= 0) continue;
    cumulative += item.weight;
    if (target < cumulative) {
      return item.value;
    }
  }

  // Numerical fallback for rng.next() very close to 1.0
  for (let i = items.length - 1; i >= 0; i -= 1) {
    if (items[i]!.weight > 0) {
      return items[i]!.value;
    }
  }

  throw new Error('Weighted selection failed.');
}

export function randomIntInclusive(min: number, max: number, rng: RandomSource): number {
  return min + Math.floor(rng.next() * (max - min + 1));
}
