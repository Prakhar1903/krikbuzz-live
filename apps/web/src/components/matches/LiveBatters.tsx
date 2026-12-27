import type { ScorecardInningsView } from '../../types/liveMatch';
import { formatPartnershipText, formatRate } from '../../utils/scoreFormat';

export interface LiveBattersProps {
  readonly innings: ScorecardInningsView | null;
  readonly freeHitPending: boolean;
  readonly staleInningsPending?: boolean;
  readonly onSelectPlayer?: (playerId: string) => void;
}

function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/);
  if (parts.length === 0) return '?';
  if (parts.length === 1) return (parts[0]?.slice(0, 2) ?? '?').toUpperCase();
  return `${parts[0]?.[0] ?? ''}${parts[parts.length - 1]?.[0] ?? ''}`.toUpperCase();
}

export function LiveBatters({
  innings,
  freeHitPending,
  staleInningsPending = false,
  onSelectPlayer,
}: LiveBattersProps) {
  if (staleInningsPending) {
    return (
      <section aria-labelledby="at-the-crease-heading" className="surface-card p-4 sm:p-5">
        <h2 id="at-the-crease-heading" className="text-[16px] font-semibold text-[var(--text-primary)]">
          At the crease
        </h2>
        <p className="mt-2 text-[14px] text-[var(--text-secondary)]">Updating innings details…</p>
      </section>
    );
  }

  if (!innings) {
    return (
      <section aria-labelledby="at-the-crease-heading" className="surface-card p-4 sm:p-5">
        <h2 id="at-the-crease-heading" className="text-[16px] font-semibold text-[var(--text-primary)]">
          At the crease
        </h2>
        <p className="mt-2 text-[14px] text-[var(--text-secondary)]">
          Batters and bowler statistics will appear once the innings begins.
        </p>
      </section>
    );
  }

  const strikerStats = innings.battingScorecard.find(
    (b) => b.playerId === innings.striker.id && !b.isOut,
  );
  const nonStrikerStats = innings.battingScorecard.find(
    (b) => b.playerId === innings.nonStriker.id && !b.isOut,
  );
  const bowlerStats = innings.bowlingScorecard.find((b) => b.playerId === innings.currentBowler.id);

  // Keep rows in batting order when strike rotates. A new batter may lack figures.
  const battingOrder = (stats: typeof strikerStats) =>
    stats ? innings.battingScorecard.indexOf(stats) : innings.battingScorecard.length;
  const activeBatters = [
    { ref: innings.striker, stats: strikerStats, onStrike: true },
    { ref: innings.nonStriker, stats: nonStrikerStats, onStrike: false },
  ].sort((a, b) => battingOrder(a.stats) - battingOrder(b.stats));

  return (
    <section
      aria-labelledby="at-the-crease-heading"
      className="surface-card min-w-0 overflow-hidden text-sm tabular-nums"
    >
      <div className="grid grid-cols-[1fr_auto] items-center gap-1 border-b border-[var(--border)] px-3 py-2 sm:flex sm:flex-wrap sm:justify-between sm:px-5 sm:py-3">
        <h2 id="at-the-crease-heading" className="font-display text-lg uppercase tracking-wide">
          At the crease
        </h2>
        {freeHitPending && <strong className="text-[var(--warning)]">Free hit</strong>}
        <span className="col-span-full text-xs text-[var(--text-secondary)]">
          Partnership ·{' '}
          {formatPartnershipText(innings.currentPartnership.runs, innings.currentPartnership.balls)}
        </span>
      </div>
      {activeBatters.map(({ ref, stats, onStrike }) => (
        <div
          key={ref.id}
          className={`flex min-h-12 items-center gap-2 px-3 sm:px-5 ${onStrike ? 'bg-[var(--primary-soft)]' : ''}`}
        >
          <span
            aria-hidden
            className={`grid size-7 shrink-0 place-items-center rounded-full text-[11px] font-bold ${onStrike ? 'bg-[var(--primary)] text-[var(--primary-contrast)]' : 'bg-[var(--surface-muted)]'}`}
          >
            {getInitials(ref.name)}
          </span>
          <button
            type="button"
            disabled={!onSelectPlayer}
            onClick={() => onSelectPlayer?.(ref.id)}
            className="min-h-10 min-w-0 text-left font-medium enabled:hover:underline"
          >
            {ref.name}{' '}
            {onStrike && (
              <span aria-label="On strike" className="text-[var(--primary)]">
                *
              </span>
            )}
          </button>
          <span className="ml-auto whitespace-nowrap">
            <strong className="text-base">{stats?.runs ?? 0}</strong> ({stats?.ballsFaced ?? 0})
          </span>
          <span className="hidden w-24 text-right text-xs text-[var(--text-secondary)] sm:block">
            SR {formatRate(stats?.strikeRate ?? 0)}
          </span>
        </div>
      ))}
      <div className="flex min-h-12 items-center gap-2 border-t border-[var(--border)] px-3 sm:px-5">
        <span className="text-xs text-[var(--text-secondary)]">Bowling</span>
        <button
          type="button"
          disabled={!onSelectPlayer}
          onClick={() => onSelectPlayer?.(innings.currentBowler.id)}
          className="min-h-10 text-left font-medium enabled:hover:underline"
        >
          {innings.currentBowler.name}
        </button>
        <span className="ml-auto whitespace-nowrap">
          <strong>
            {bowlerStats?.wickets ?? 0}/{bowlerStats?.runsConceded ?? 0}
          </strong>{' '}
          ({bowlerStats?.overs ?? '0.0'})
        </span>
        <span className="hidden w-24 text-right text-xs text-[var(--text-secondary)] sm:block">
          Econ {formatRate(bowlerStats?.economy ?? 0)}
        </span>
      </div>
    </section>
  );
}
