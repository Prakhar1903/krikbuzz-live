import type { ScorecardResponse } from '../types/liveMatch';

export const SNAPSHOT_SCHEMA_VERSION = 1;

export const PWA_API_CACHE = 'kriqbuzz-api-v1';

export interface ScorecardSnapshotEnvelope {
  readonly schemaVersion: number;
  readonly matchId: string;
  readonly cycleId: string | null;
  readonly cycleNumber: number;
  readonly latestSeq: number;
  /** Absolute timestamp (ISO string) the snapshot was verified and saved. */
  readonly savedAt: string;
  /** Sanitized public scorecard payload — no credentials or personal data. */
  readonly payload: ScorecardResponse;
}

export function createScorecardEnvelope(scorecard: ScorecardResponse): ScorecardSnapshotEnvelope {
  return {
    schemaVersion: SNAPSHOT_SCHEMA_VERSION,
    matchId: scorecard.match.id,
    cycleId: scorecard.match.cycleId,
    cycleNumber: scorecard.match.cycleNumber ?? 0,
    latestSeq: scorecard.match.latestSeq,
    savedAt: new Date().toISOString(),
    payload: {
      match: scorecard.match,
      currentInnings: scorecard.currentInnings,
      completedInnings: scorecard.completedInnings,
      result: scorecard.result,
      recentDeliveries: [],
    },
  };
}

/**
 * True when a candidate snapshot must NOT overwrite the stored one: it is from
 * an older cycle, or the same cycle with a lower/equal sequence. This keeps
 * stale async saves (out-of-order fetches, two open tabs) from clobbering
 * newer verified data.
 */
export function isStaleEnvelope(stored: ScorecardSnapshotEnvelope, candidate: ScorecardSnapshotEnvelope): boolean {
  if (stored.matchId !== candidate.matchId) return true;
  if (candidate.cycleNumber < stored.cycleNumber || candidate.latestSeq < stored.latestSeq) return true;
  if (candidate.cycleNumber === stored.cycleNumber && candidate.cycleId !== stored.cycleId) return true;
  if (candidate.cycleNumber === stored.cycleNumber && candidate.latestSeq <= stored.latestSeq) {
    return true;
  }
  return false;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

/**
 * Validate a raw stored value (unknown, e.g. read back from IndexedDB or a
 * corrupted record) as an envelope. Wrong match identity, wrong schema,
 * missing cycle/seq/timestamp or a structurally invalid payload all fail.
 */
export function isValidScorecardEnvelope(
  raw: unknown,
  expectedMatchId?: string,
): raw is ScorecardSnapshotEnvelope {
  if (!isRecord(raw)) return false;
  if (raw.schemaVersion !== SNAPSHOT_SCHEMA_VERSION) return false;
  if (typeof raw.matchId !== 'string' || raw.matchId.length === 0) return false;
  if (expectedMatchId !== undefined && raw.matchId !== expectedMatchId) return false;
  if (raw.cycleId !== null && typeof raw.cycleId !== 'string') return false;
  if (typeof raw.cycleNumber !== 'number' || !Number.isInteger(raw.cycleNumber) || raw.cycleNumber < 1) {
    return false;
  }
  if (typeof raw.latestSeq !== 'number' || !Number.isInteger(raw.latestSeq) || raw.latestSeq < 0) {
    return false;
  }
  if (typeof raw.savedAt !== 'string' || Number.isNaN(Date.parse(raw.savedAt))) return false;

  const payload = raw.payload;
  if (!isRecord(payload)) return false;
  const match = payload.match;
  if (!isRecord(match)) return false;
  if (match.id !== raw.matchId || typeof match.id !== 'string') return false;
  if (typeof match.latestSeq !== 'number' || match.latestSeq !== raw.latestSeq) return false;

  if (!raw.cycleId || raw.cycleId !== match.cycleId || raw.cycleNumber !== match.cycleNumber) return false;
  const age = Date.now() - Date.parse(raw.savedAt);
  if (age < -60000 || age > 30 * 86400000) return false;
  if (typeof match.teamA !== 'string' || typeof match.teamB !== 'string') return false;
  if (!Array.isArray(payload.completedInnings) || !Array.isArray(payload.recentDeliveries)) return false;
  const innings = [...payload.completedInnings];
  if (payload.currentInnings !== null) innings.push(payload.currentInnings);
  return innings.length > 0 && innings.length <= 2 && innings.every(inn =>
    isRecord(inn) && (inn.inningsNumber === 1 || inn.inningsNumber === 2) &&
    typeof inn.battingTeam === 'string' && typeof inn.bowlingTeam === 'string' &&
    Number.isInteger(inn.runs) && Number.isInteger(inn.wickets) && typeof inn.overs === 'string' &&
    isRecord(inn.extras) && Array.isArray(inn.fallOfWickets) && inn.fallOfWickets.every(isRecord) &&
    [inn.battingScorecard, inn.bowlingScorecard].every(rows =>
      Array.isArray(rows) && rows.every(row => isRecord(row) && typeof row.name === 'string' &&
        typeof row.playerId === 'string' && (typeof row.runs === 'number' || typeof row.runsConceded === 'number'))));
}
