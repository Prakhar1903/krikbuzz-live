import { describe, expect, it } from 'vitest';
import type { LeaderboardEntry } from '../src/types/predictions';
import {
  buildPodiumLayout,
  computeEntryDeltas,
  computePaginationSummary,
  formatAccuracy,
  getAvatarColorClasses,
  getFanInitials,
  hasAnyRankOrPointsChange,
  type RankSnapshotEntry,
} from '../src/utils/leaderboardHelpers';

function makeEntry(overrides: Partial<LeaderboardEntry> = {}): LeaderboardEntry {
  return {
    rank: 1,
    userId: 'user-1',
    name: 'Aarav Kumar',
    points: 100,
    settledPredictions: 12,
    exactPredictions: 8,
    adjacentPredictions: 2,
    incorrectPredictions: 2,
    accuracy: 66.67,
    isMe: false,
    ...overrides,
  };
}

describe('A. Podium selection and competitive tie handling', () => {
  it('handles empty, single, and two-participant leaderboards', () => {
    expect(buildPodiumLayout([], 0)).toMatchObject({ mode: 'empty', slots: [] });

    const one = buildPodiumLayout([makeEntry({ rank: 1, userId: 'u1' })], 0);
    expect(one.mode).toBe('single');
    expect(one.slots).toHaveLength(1);
    expect(one.slots[0]?.medal).toBe('gold');
    expect(one.slots[0]?.heightTier).toBe(1);

    const two = buildPodiumLayout(
      [makeEntry({ rank: 1, userId: 'u1' }), makeEntry({ rank: 2, userId: 'u2' })],
      0,
    );
    expect(two.mode).toBe('double');
    expect(two.slots.map((s) => s.medal)).toEqual(['gold', 'silver']);
  });

  it('arranges classic [1, 2, 3] as 2-1-3 and never derives podium on page 2', () => {
    const entries = [
      makeEntry({ rank: 1, userId: 'u1', name: 'First' }),
      makeEntry({ rank: 2, userId: 'u2', name: 'Second' }),
      makeEntry({ rank: 3, userId: 'u3', name: 'Third' }),
    ];

    const page1 = buildPodiumLayout(entries, 0);
    expect(page1.mode).toBe('triple');
    expect(page1.slots.map((s) => s.entry.userId)).toEqual(['u2', 'u1', 'u3']);
    expect(page1.slots.map((s) => s.medal)).toEqual(['silver', 'gold', 'bronze']);
    expect(page1.hasSharedFirst).toBe(false);

    // Page 2 (offset > 0) never derives a podium
    expect(buildPodiumLayout(entries, 25)).toMatchObject({ mode: 'empty', slots: [] });
  });

  it('handles tied ranks [1, 1, 3], [1, 2, 2], [1, 1, 1], and overflow ties', () => {
    const tiedFirst = buildPodiumLayout(
      [
        makeEntry({ rank: 1, userId: 'u1' }),
        makeEntry({ rank: 1, userId: 'u2' }),
        makeEntry({ rank: 3, userId: 'u3' }),
      ],
      0,
    );
    expect(tiedFirst.hasSharedFirst).toBe(true);
    expect(tiedFirst.slots.map((s) => s.medal)).toEqual(['gold', 'gold', 'bronze']);
    expect(tiedFirst.slots.map((s) => s.heightTier)).toEqual([1, 1, 3]);

    const tiedSecond = buildPodiumLayout(
      [
        makeEntry({ rank: 1, userId: 'u1' }),
        makeEntry({ rank: 2, userId: 'u2' }),
        makeEntry({ rank: 2, userId: 'u3' }),
      ],
      0,
    );
    expect(tiedSecond.hasSharedFirst).toBe(false);
    expect(tiedSecond.slots.map((s) => s.medal)).toEqual(['gold', 'silver', 'silver']);

    const threeLeaders = buildPodiumLayout(
      [
        makeEntry({ rank: 1, userId: 'u1' }),
        makeEntry({ rank: 1, userId: 'u2' }),
        makeEntry({ rank: 1, userId: 'u3' }),
        makeEntry({ rank: 1, userId: 'u4' }),
      ],
      0,
    );
    expect(threeLeaders.hasSharedFirst).toBe(true);
    expect(threeLeaders.hasOverflowTies).toBe(true);
    expect(threeLeaders.slots.map((s) => s.medal)).toEqual(['gold', 'gold', 'gold']);
  });
});

describe('B. FanAvatar initials and deterministic colors', () => {
  it('formats single, multi-word, spaced, Unicode, and empty names safely', () => {
    expect(getFanInitials('Aarav Kumar')).toBe('AK');
    expect(getFanInitials('Rahul')).toBe('R');
    expect(getFanInitials('  Prakhar   Dev   Mishra  ')).toBe('PM');
    expect(getFanInitials('Åsa Öberg')).toBe('ÅÖ');
    expect(getFanInitials('   ')).toBe('?');
  });

  it('produces deterministic color classes keyed by userId', () => {
    const a1 = getAvatarColorClasses('user-abc-123');
    const a2 = getAvatarColorClasses('user-abc-123');
    expect(a1).toEqual(a2);

    // Same display name with different IDs remains independently keyed
    const b1 = getAvatarColorClasses('user-xyz-999');
    expect(b1.light.length).toBeGreaterThan(0);
    expect(b1.dark.length).toBeGreaterThan(0);
  });
});

describe('C & D. Rank movement and points deltas', () => {
  it('computes up/down/unchanged rank and points deltas without inventing movement for new users', () => {
    const prev = new Map<string, RankSnapshotEntry>([
      ['u1', { rank: 4, points: 50 }],
      ['u2', { rank: 2, points: 60 }],
      ['u3', { rank: 3, points: 55 }],
    ]);

    const next: LeaderboardEntry[] = [
      makeEntry({ userId: 'u1', rank: 1, points: 70 }), // +3 rank, +20 pts (catch-up)
      makeEntry({ userId: 'u3', rank: 3, points: 55 }), // unchanged
      makeEntry({ userId: 'u2', rank: 4, points: 60 }), // -2 rank, +0 pts
      makeEntry({ userId: 'u4', rank: 5, points: 40 }), // newly visible: no delta
    ];

    expect(hasAnyRankOrPointsChange(prev, next)).toBe(true);
    const deltas = computeEntryDeltas({ previousByUser: prev, nextEntries: next });

    expect(deltas.get('u1')).toEqual({ rankDelta: 3, pointsDelta: 20 });
    expect(deltas.get('u2')).toEqual({ rankDelta: -2, pointsDelta: 0 });
    expect(deltas.has('u3')).toBe(false);
    expect(deltas.has('u4')).toBe(false);

    // Identical snapshot produces no changes
    const sameMap = new Map<string, RankSnapshotEntry>(
      next.map((e) => [e.userId, { rank: e.rank, points: e.points }]),
    );
    expect(hasAnyRankOrPointsChange(sameMap, next)).toBe(false);
  });

  it('formats null and numeric accuracy cleanly', () => {
    expect(formatAccuracy(null)).toBe('—');
    expect(formatAccuracy(0)).toBe('0%');
    expect(formatAccuracy(66.666)).toBe('66.7%');
  });
});

describe('E. Pagination summary', () => {
  it('computes visible range, page count, and button availability accurately', () => {
    expect(
      computePaginationSummary({
        limit: 25,
        offset: 0,
        rowCount: 25,
        totalParticipants: 62,
        hasMore: true,
      }),
    ).toEqual({
      currentPage: 1,
      totalPages: 3,
      startRow: 1,
      endRow: 25,
      canPrevious: false,
      canNext: true,
    });

    expect(
      computePaginationSummary({
        limit: 25,
        offset: 50,
        rowCount: 12,
        totalParticipants: 62,
        hasMore: false,
      }),
    ).toEqual({
      currentPage: 3,
      totalPages: 3,
      startRow: 51,
      endRow: 62,
      canPrevious: true,
      canNext: false,
    });
  });
});
