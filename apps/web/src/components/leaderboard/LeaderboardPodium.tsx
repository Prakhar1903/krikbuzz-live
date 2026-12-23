import type { LeaderboardEntry } from '../../types/predictions';
import {
  buildPodiumLayout,
  type EntryDelta,
  type PodiumMedal,
  type PodiumSlot,
} from '../../utils/leaderboardHelpers';
import { FanAvatar } from './FanAvatar';
import { RankMovement } from './RankMovement';

export interface LeaderboardPodiumProps {
  readonly entries: readonly LeaderboardEntry[];
  readonly offset: number;
  readonly deltasByUser: ReadonlyMap<string, EntryDelta>;
}

const PEDESTAL_HEIGHT_CLASS: Record<1 | 2 | 3, string> = {
  1: 'h-[82px] sm:h-[98px]',
  2: 'h-[62px] sm:h-[76px]',
  3: 'h-[48px] sm:h-[60px]',
};

const MEDAL_STYLES: Record<
  PodiumMedal,
  {
    readonly pedestal: string;
    readonly rim: string;
    readonly rankText: string;
  }
> = {
  gold: {
    pedestal:
      'border-[var(--medal-gold-border)] bg-gradient-to-b from-[var(--medal-gold-soft)] to-[var(--surface-muted)]',
    rim: 'bg-[var(--medal-gold)]',
    rankText: 'text-[var(--medal-gold-text)]',
  },
  silver: {
    pedestal:
      'border-[var(--medal-silver-border)] bg-gradient-to-b from-[var(--medal-silver-soft)] to-[var(--surface-muted)]',
    rim: 'bg-[var(--medal-silver)]',
    rankText: 'text-[var(--medal-silver-text)]',
  },
  bronze: {
    pedestal:
      'border-[var(--medal-bronze-border)] bg-gradient-to-b from-[var(--medal-bronze-soft)] to-[var(--surface-muted)]',
    rim: 'bg-[var(--medal-bronze)]',
    rankText: 'text-[var(--medal-bronze-text)]',
  },
};

function ChampionCrown() {
  return (
    <svg
      viewBox="0 0 28 20"
      fill="none"
      aria-hidden="true"
      className="h-4 w-5 text-[var(--medal-gold-text)] sm:h-[18px] sm:w-6"
    >
      <path
        d="M3 15.5L1.5 5.5L8.5 10.5L14 2.5L19.5 10.5L26.5 5.5L25 15.5H3Z"
        fill="var(--medal-gold)"
        fillOpacity="0.92"
        stroke="currentColor"
        strokeWidth="1.4"
        strokeLinejoin="round"
      />
      <line
        x1="4"
        y1="18"
        x2="24"
        y2="18"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
      />
    </svg>
  );
}

function PodiumColumn({
  slot,
  delta,
}: {
  readonly slot: PodiumSlot;
  readonly delta: EntryDelta | undefined;
}) {
  const { entry, medal, heightTier } = slot;
  const styles = MEDAL_STYLES[medal];
  const isFirstRank = entry.rank === 1;

  return (
    <div
      className={`relative flex min-w-0 flex-col items-center justify-end kb-podium-slot kb-podium-${medal}`}
    >
      <span className="sr-only">Rank {entry.rank}</span>
      {/* Crown for rank 1 */}
      <div className="mb-1 flex h-5 items-center justify-center">
        {isFirstRank && <ChampionCrown />}
      </div>

      {/* Avatar + You badge */}
      <div className="kb-medal-avatar relative">
        <FanAvatar
          userId={entry.userId}
          name={entry.name}
          size={isFirstRank ? 'lg' : 'md'}
          medal={medal}
        />
        {entry.isMe && (
          <span className="absolute -bottom-1.5 left-1/2 -translate-x-1/2 rounded-full border border-[#9ed126] bg-[var(--accent)] px-1.5 py-[1px] text-[9.5px] font-bold tracking-[0.04em] text-[#050d20] uppercase">
            You
          </span>
        )}
      </div>

      {/* Name, points & movement */}
      <div className="mt-2.5 w-full min-w-0 px-1 text-center">
        <p
          title={entry.name}
          className="truncate text-[13px] font-semibold text-[var(--text-primary)] sm:text-[14.5px]"
        >
          {entry.name}
        </p>

        <div className="mt-0.5 flex flex-wrap items-center justify-center gap-1">
          <span
            className={`font-display text-[20px] font-bold leading-none tabular-nums sm:text-[24px] ${
              delta && delta.pointsDelta > 0 ? 'kb-points-pop' : ''
            } text-[var(--text-primary)]`}
          >
            {entry.points}
            <span className="ml-0.5 font-sans text-[11px] font-semibold text-[var(--text-muted)]">
              pts
            </span>
          </span>
          {delta && delta.pointsDelta > 0 && (
            <span className="kb-pred-reveal rounded bg-emerald-500/15 px-1 py-0.5 text-[10.5px] font-bold text-emerald-600 tabular-nums dark:text-emerald-400">
              +{delta.pointsDelta}
            </span>
          )}
        </div>

        <p className="mt-0.5 hidden text-[11.5px] text-[var(--text-muted)] tabular-nums sm:block">
          {entry.exactPredictions} exact · {entry.settledPredictions} {entry.settledPredictions === 1 ? 'pick' : 'picks'}
        </p>
      </div>

      {/* Pedestal with top rim & translucent rank numeral */}
      <div
        className={`kb-pedestal relative mt-2.5 flex w-full flex-col items-center justify-center overflow-hidden rounded-t-[10px] border border-b-0 ${styles.pedestal} ${PEDESTAL_HEIGHT_CLASS[heightTier]}`}
      >
        <span aria-hidden="true" className={`absolute inset-x-0 top-0 h-[3px] ${styles.rim}`} />
        <div className="flex items-center gap-1.5">
          <span
            aria-hidden="true"
            className={`font-display text-[32px] font-extrabold leading-none tabular-nums sm:text-[40px] ${styles.rankText}`}
          >
            {entry.rank}
          </span>
          {delta && delta.rankDelta !== 0 && (
            <RankMovement delta={delta.rankDelta} compact />
          )}
        </div>
      </div>
    </div>
  );
}

export function LeaderboardPodium({
  entries,
  offset,
  deltasByUser,
}: LeaderboardPodiumProps) {
  const layout = buildPodiumLayout(entries, offset);
  if (layout.mode === 'empty') return null;

  const gridColsClass =
    layout.mode === 'single'
      ? 'mx-auto max-w-[240px] grid-cols-1'
      : layout.mode === 'double'
        ? 'mx-auto max-w-[460px] grid-cols-2 gap-3 sm:gap-5'
        : 'mx-auto max-w-[640px] grid-cols-3 gap-2 sm:gap-4';

  return (
    <section
      aria-label="Top ranked predictors"
      className="surface-card kb-podium relative overflow-hidden px-3 pt-5 pb-0 sm:px-6 sm:pt-6"
    >
      {/* Subtle cricket field & floodlight backdrop */}
      <svg
        viewBox="0 0 640 240"
        fill="none"
        preserveAspectRatio="xMidYMax slice"
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 h-full w-full text-[var(--primary)] opacity-[0.09]"
      >
        {/* Upper corner floodlight beams */}
        <polygon points="0,0 180,0 70,220 0,160" fill="currentColor" fillOpacity="0.35" />
        <polygon points="640,0 460,0 570,220 640,160" fill="currentColor" fillOpacity="0.35" />
        {/* Faint cricket boundary arc & crease lines */}
        <path
          d="M -20 250 Q 320 40 660 250 M -20 265 Q 320 55 660 265"
          stroke="currentColor"
          strokeWidth="1.5"
        />
        <line x1="250" y1="195" x2="390" y2="195" stroke="currentColor" strokeWidth="1.2" />
        <line x1="280" y1="184" x2="280" y2="206" stroke="currentColor" strokeWidth="1.2" />
        <line x1="360" y1="184" x2="360" y2="206" stroke="currentColor" strokeWidth="1.2" />
      </svg>

      {(layout.hasSharedFirst || layout.hasOverflowTies) && (
        <div className="relative mb-2 flex flex-wrap items-center justify-center gap-2 text-[11.5px] font-semibold text-[var(--text-secondary)]">
          {layout.hasSharedFirst && (
            <span className="rounded-full border border-[var(--medal-gold-border)] bg-[var(--medal-gold-soft)] px-2.5 py-0.5 text-[var(--medal-gold-text)]">
              Shared first place
            </span>
          )}
          {layout.hasOverflowTies && (
            <span className="rounded-full border border-[var(--border-strong)] bg-[var(--surface-muted)] px-2.5 py-0.5">
              More fans share this rank
            </span>
          )}
        </div>
      )}

      <div className={`relative grid items-end ${layout.mode === 'triple' && !layout.hasSharedFirst && layout.slots[0]?.entry.rank === 1 ? 'kb-tied-second' : ''} ${gridColsClass}`}>
        {layout.slots.map((slot) => (
          <PodiumColumn
            key={slot.entry.userId}
            slot={slot}
            delta={deltasByUser.get(slot.entry.userId)}
          />
        ))}
      </div>
    </section>
  );
}
