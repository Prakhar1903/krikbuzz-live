import type { ScorecardResponse } from '../types/liveMatch';
import {
  PWA_API_CACHE,
  SNAPSHOT_SCHEMA_VERSION,
  createScorecardEnvelope,
  isValidScorecardEnvelope,
  isStaleEnvelope,
  type ScorecardSnapshotEnvelope,
} from '../pwa/pwaCore';

const SNAPSHOT_KEY = (matchId: string) => `/snapshot:${matchId}`;

// Serialize the compare-and-write across tabs. The worker never handles API reads.
export const offlineSnapshot = {
  async save(matchId: string, scorecard: ScorecardResponse): Promise<boolean> {
    try {
      const snapshot = createScorecardEnvelope(scorecard);
      if (!isValidScorecardEnvelope(snapshot, matchId)) return false;
      return await navigator.locks.request(PWA_API_CACHE, async () => {
        const stored = await offlineSnapshot.load(matchId);
        if (stored && isStaleEnvelope(stored, snapshot)) return false;
        const cache = await caches.open(PWA_API_CACHE);
        await cache.put(SNAPSHOT_KEY(matchId), Response.json({ snapshot }));
        return true;
      });
    } catch {
      return false;
    }
  },

  async load(matchId: string): Promise<ScorecardSnapshotEnvelope | null> {
    try {
      const cache = await caches.open(PWA_API_CACHE);
      const record = await cache.match(SNAPSHOT_KEY(matchId));
      if (!record) return null;
      const parsed: unknown = await record.json();
      const snapshot = (parsed as { snapshot?: unknown } | null)?.snapshot ?? null;
      return isValidScorecardEnvelope(snapshot, matchId) ? snapshot : null;
    } catch {
      return null;
    }
  },
};

/** Absolute last-updated time for the "Saved score" label (empty if unknown). */
export function formatSavedAt(savedAt: string | null | undefined): string {
  if (!savedAt) return '';
  const date = new Date(savedAt);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleString([], {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
}

export { SNAPSHOT_SCHEMA_VERSION };
export type { ScorecardSnapshotEnvelope };
