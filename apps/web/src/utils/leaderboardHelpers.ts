import type { LeaderboardEntry } from '../types/predictions';

export const LEADERBOARD_PAGE_SIZE = 25;

const AVATAR_PALETTE_DARK = [
  { bg: 'bg-sky-500/20', text: 'text-sky-300', ring: 'border-sky-400/40' },
  { bg: 'bg-emerald-500/20', text: 'text-emerald-300', ring: 'border-emerald-400/40' },
  { bg: 'bg-amber-500/20', text: 'text-amber-300', ring: 'border-amber-400/40' },
  { bg: 'bg-violet-500/20', text: 'text-violet-300', ring: 'border-violet-400/40' },
  { bg: 'bg-rose-500/20', text: 'text-rose-300', ring: 'border-rose-400/40' },
  { bg: 'bg-cyan-500/20', text: 'text-cyan-300', ring: 'border-cyan-400/40' },
] as const;

const AVATAR_PALETTE_LIGHT = [
  { bg: 'bg-sky-100', text: 'text-sky-800', ring: 'border-sky-300' },
  { bg: 'bg-emerald-100', text: 'text-emerald-800', ring: 'border-emerald-300' },
  { bg: 'bg-amber-100', text: 'text-amber-800', ring: 'border-amber-300' },
  { bg: 'bg-violet-100', text: 'text-violet-800', ring: 'border-violet-300' },
  { bg: 'bg-rose-100', text: 'text-rose-800', ring: 'border-rose-300' },
  { bg: 'bg-cyan-100', text: 'text-cyan-800', ring: 'border-cyan-300' },
] as const;

export function getFanInitials(name: string): string {
  const trimmed = name.trim();
  if (!trimmed) return '?';

  const words = trimmed.split(/\s+/).filter(Boolean);
  if (words.length === 1) {
    const chars = Array.from(words[0]!);
    return (chars[0] ?? '?').toUpperCase();
  }

  const first = Array.from(words[0]!)[0] ?? '';
  const last = Array.from(words[words.length - 1]!)[0] ?? '';
  const combined = `${first}${last}`.toUpperCase();
  return combined || '?';
}

export function hashUserId(userId: string): number {
  let hash = 2166136261;
  for (let i = 0; i < userId.length; i += 1) {
    hash ^= userId.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

export function getAvatarColorClasses(userId: string): {
  readonly light: string;
  readonly dark: string;
} {
  const idx = hashUserId(userId) % AVATAR_PALETTE_LIGHT.length;
  const l = AVATAR_PALETTE_LIGHT[idx]!;
  const d = AVATAR_PALETTE_DARK[idx]!;
  return {
    light: `${l.bg} ${l.text} ${l.ring}`,
    dark: `${d.bg} ${d.text} ${d.ring}`,
  };
}

export type PodiumMedal = 'gold' | 'silver' | 'bronze';

export interface PodiumSlot {
  readonly entry: LeaderboardEntry;
  readonly medal: PodiumMedal;
  readonly heightTier: 1 | 2 | 3;
  readonly visualOrder: number;
}

export interface PodiumLayout {
  readonly slots: readonly PodiumSlot[];
  readonly hasSharedFirst: boolean;
  readonly hasOverflowTies: boolean;
  readonly mode: 'empty' | 'single' | 'double' | 'triple';
}

export function medalForRank(rank: number): PodiumMedal {
  if (rank === 1) return 'gold';
  if (rank === 2) return 'silver';
  return 'bronze';
}

export function heightTierForRank(rank: number): 1 | 2 | 3 {
  if (rank === 1) return 1;
  if (rank === 2) return 2;
  return 3;
}

/**
 * Builds a podium layout from page-1 leaderboard entries while respecting
 * competitive PostgreSQL RANK() ties ([1,1,3], [1,2,2], [1,1,1], etc.).
 */
export function buildPodiumLayout(
  entries: readonly LeaderboardEntry[],
  offset: number,
): PodiumLayout {
  if (offset !== 0 || entries.length === 0) {
    return {
      slots: [],
      hasSharedFirst: false,
      hasOverflowTies: false,
      mode: 'empty',
    };
  }

  const top = entries.slice(0, 3);
  const firstPlaceCount = top.filter((e) => e.rank === 1).length;
  const hasSharedFirst = firstPlaceCount > 1;
  const thirdRank = top[2]?.rank ?? null;
  const hasOverflowTies =
    entries.length > 3 && thirdRank !== null && entries[3]!.rank === thirdRank;

  if (top.length === 1) {
    const e0 = top[0]!;
    return {
      slots: [
        {
          entry: e0,
          medal: medalForRank(e0.rank),
          heightTier: heightTierForRank(e0.rank),
          visualOrder: 0,
        },
      ],
      hasSharedFirst: false,
      hasOverflowTies: false,
      mode: 'single',
    };
  }

  if (top.length === 2) {
    const [e0, e1] = [top[0]!, top[1]!];
    return {
      slots: [
        {
          entry: e0,
          medal: medalForRank(e0.rank),
          heightTier: heightTierForRank(e0.rank),
          visualOrder: 0,
        },
        {
          entry: e1,
          medal: medalForRank(e1.rank),
          heightTier: heightTierForRank(e1.rank),
          visualOrder: 1,
        },
      ],
      hasSharedFirst,
      hasOverflowTies: false,
      mode: 'double',
    };
  }

  const [e0, e1, e2] = [top[0]!, top[1]!, top[2]!];
  // Classic 2-1-3 arrangement only when ranks are strictly [1, 2, >=3]
  const isClassicOrder = e0.rank === 1 && e1.rank === 2 && e2.rank >= 3;

  const slots: PodiumSlot[] = isClassicOrder
    ? [
        { entry: e1, medal: 'silver', heightTier: 2, visualOrder: 0 },
        { entry: e0, medal: 'gold', heightTier: 1, visualOrder: 1 },
        { entry: e2, medal: 'bronze', heightTier: 3, visualOrder: 2 },
      ]
    : [
        {
          entry: e0,
          medal: medalForRank(e0.rank),
          heightTier: heightTierForRank(e0.rank),
          visualOrder: 0,
        },
        {
          entry: e1,
          medal: medalForRank(e1.rank),
          heightTier: heightTierForRank(e1.rank),
          visualOrder: 1,
        },
        {
          entry: e2,
          medal: medalForRank(e2.rank),
          heightTier: heightTierForRank(e2.rank),
          visualOrder: 2,
        },
      ];

  return {
    slots,
    hasSharedFirst,
    hasOverflowTies,
    mode: 'triple',
  };
}

export interface EntryDelta {
  readonly rankDelta: number;
  readonly pointsDelta: number;
}

export interface RankSnapshotEntry {
  readonly rank: number;
  readonly points: number;
}

export function computeEntryDeltas(params: {
  readonly previousByUser: ReadonlyMap<string, RankSnapshotEntry> | null;
  readonly nextEntries: readonly LeaderboardEntry[];
}): ReadonlyMap<string, EntryDelta> {
  const { previousByUser, nextEntries } = params;
  const deltas = new Map<string, EntryDelta>();
  if (!previousByUser) return deltas;

  for (const entry of nextEntries) {
    const prev = previousByUser.get(entry.userId);
    if (!prev) continue;
    const rankDelta = prev.rank - entry.rank;
    const pointsDelta = entry.points - prev.points;
    if (rankDelta !== 0 || pointsDelta !== 0) {
      deltas.set(entry.userId, { rankDelta, pointsDelta });
    }
  }

  return deltas;
}

export function hasAnyRankOrPointsChange(
  previousByUser: ReadonlyMap<string, RankSnapshotEntry> | null,
  nextEntries: readonly LeaderboardEntry[],
): boolean {
  if (!previousByUser) return false;
  for (const entry of nextEntries) {
    const prev = previousByUser.get(entry.userId);
    if (!prev) continue;
    if (prev.rank !== entry.rank || prev.points !== entry.points) {
      return true;
    }
  }
  return false;
}

export interface PaginationSummary {
  readonly currentPage: number;
  readonly totalPages: number;
  readonly startRow: number;
  readonly endRow: number;
  readonly canPrevious: boolean;
  readonly canNext: boolean;
}

export function computePaginationSummary(params: {
  readonly limit: number;
  readonly offset: number;
  readonly rowCount: number;
  readonly totalParticipants: number;
  readonly hasMore: boolean;
}): PaginationSummary {
  const { limit, offset, rowCount, totalParticipants, hasMore } = params;
  const safeLimit = Math.max(1, limit);
  const currentPage = Math.floor(Math.max(0, offset) / safeLimit) + 1;
  const totalPages = Math.max(1, Math.ceil(totalParticipants / safeLimit));
  const startRow = rowCount === 0 ? 0 : offset + 1;
  const endRow = rowCount === 0 ? 0 : offset + rowCount;

  return {
    currentPage,
    totalPages,
    startRow,
    endRow,
    canPrevious: offset > 0,
    canNext: hasMore,
  };
}

export function formatAccuracy(accuracy: number | null): string {
  if (accuracy === null || Number.isNaN(accuracy)) return '—';
  const rounded = Math.round(accuracy * 10) / 10;
  return `${rounded}%`;
}
