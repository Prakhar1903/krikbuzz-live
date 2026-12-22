import type { ScorecardInningsView } from '../../types/liveMatch';
import { formatPartnershipText, formatRate } from '../../utils/scoreFormat';

export interface LiveBattersProps {
  readonly innings: ScorecardInningsView | null;
  readonly freeHitPending: boolean;
  readonly staleInningsPending?: boolean;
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
}: LiveBattersProps) {
  if (staleInningsPending) {
    return (
      <section aria-labelledby="at-the-crease-heading" className="surface-card p-4 sm:p-5">
        <h2 id="at-the-crease-heading" className="text-[16px] font-semibold text-[var(--text-primary)]">
          At the crease
        </h2>
        <p className="mt-2 text-[14px] text-[var(--text-secondary)]">
          Updating innings details…
        </p>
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
  const bowlerStats = innings.bowlingScorecard.find(
    (b) => b.playerId === innings.currentBowler.id,
  );

  const activeBatters = [
    { ref: innings.striker, stats: strikerStats, onStrike: true },
    { ref: innings.nonStriker, stats: nonStrikerStats, onStrike: false },
  ];

  return (
    <section aria-labelledby="at-the-crease-heading" className="surface-card p-4 sm:p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="at-the-crease-heading" className="text-[16px] font-semibold text-[var(--text-primary)]">
          At the crease
        </h2>
        {freeHitPending && (
          <span className="inline-flex items-center gap-1.5 rounded-full border border-amber-500/40 bg-[var(--warning-soft)] px-2.5 py-0.5 text-[12px] font-bold tracking-[0.04em] text-[var(--warning)] uppercase">
            Free Hit Next
          </span>
        )}
      </div>

      {/* Batters table */}
      <div className="mt-3 overflow-x-auto">
        <table className="w-full border-collapse text-left text-[14px]">
          <thead>
            <tr className="border-b border-[var(--border)] text-[12px] font-semibold text-[var(--text-muted)] uppercase">
              <th scope="col" className="py-2 pr-3">
                Batter
              </th>
              <th scope="col" className="py-2 px-2 text-right tabular-nums">
                R
              </th>
              <th scope="col" className="py-2 px-2 text-right tabular-nums">
                B
              </th>
              <th scope="col" className="hidden py-2 px-2 text-right tabular-nums sm:table-cell">
                4s
              </th>
              <th scope="col" className="hidden py-2 px-2 text-right tabular-nums sm:table-cell">
                6s
              </th>
              <th scope="col" className="py-2 pl-2 text-right tabular-nums">
                SR
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[var(--border)]">
            {activeBatters.map(({ ref, stats, onStrike }) => (
              <tr
                key={ref.id}
                className={onStrike ? 'bg-[var(--primary-soft)]/50' : ''}
              >
                <td className="py-2.5 pr-3 font-medium text-[var(--text-primary)]">
                  <span className="inline-flex items-center gap-2">
                    <span
                      aria-hidden="true"
                      className={`inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[10px] font-bold ${
                        onStrike
                          ? 'bg-[var(--primary)] text-[var(--primary-contrast)]'
                          : 'bg-[var(--surface-muted)] text-[var(--text-secondary)] border border-[var(--border)]'
                      }`}
                    >
                      {getInitials(ref.name)}
                    </span>
                    <span className="truncate">{ref.name}</span>
                    {onStrike && (
                      <span
                        className="font-bold text-[var(--primary)]"
                        aria-label="On strike"
                        title="On strike"
                      >
                        *
                      </span>
                    )}
                  </span>
                </td>
                <td className="py-2.5 px-2 text-right font-semibold text-[var(--text-primary)] tabular-nums">
                  {stats?.runs ?? 0}
                </td>
                <td className="py-2.5 px-2 text-right text-[var(--text-secondary)] tabular-nums">
                  {stats?.ballsFaced ?? 0}
                </td>
                <td className="hidden py-2.5 px-2 text-right text-[var(--text-secondary)] tabular-nums sm:table-cell">
                  {stats?.fours ?? 0}
                </td>
                <td className="hidden py-2.5 px-2 text-right text-[var(--text-secondary)] tabular-nums sm:table-cell">
                  {stats?.sixes ?? 0}
                </td>
                <td className="py-2.5 pl-2 text-right text-[var(--text-secondary)] tabular-nums">
                  {formatRate(stats?.strikeRate ?? 0)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* Bowler table */}
      <div className="mt-4 overflow-x-auto border-t border-[var(--border)] pt-3">
        <table className="w-full border-collapse text-left text-[14px]">
          <thead>
            <tr className="border-b border-[var(--border)] text-[12px] font-semibold text-[var(--text-muted)] uppercase">
              <th scope="col" className="py-1.5 pr-3">
                Bowler
              </th>
              <th scope="col" className="py-1.5 px-2 text-right tabular-nums">
                O
              </th>
              <th scope="col" className="py-1.5 px-2 text-right tabular-nums">
                R
              </th>
              <th scope="col" className="py-1.5 px-2 text-right tabular-nums">
                W
              </th>
              <th scope="col" className="py-1.5 pl-2 text-right tabular-nums">
                ECON
              </th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td className="py-2 pr-3 font-medium text-[var(--text-primary)]">
                {innings.currentBowler.name}
              </td>
              <td className="py-2 px-2 text-right text-[var(--text-secondary)] tabular-nums">
                {bowlerStats?.overs ?? '0.0'}
              </td>
              <td className="py-2 px-2 text-right text-[var(--text-secondary)] tabular-nums">
                {bowlerStats?.runsConceded ?? 0}
              </td>
              <td className="py-2 px-2 text-right font-semibold text-[var(--text-primary)] tabular-nums">
                {bowlerStats?.wickets ?? 0}
              </td>
              <td className="py-2 pl-2 text-right text-[var(--text-secondary)] tabular-nums">
                {formatRate(bowlerStats?.economy ?? 0)}
              </td>
            </tr>
          </tbody>
        </table>
      </div>

      {/* Partnership */}
      <div className="mt-3 flex items-center justify-between border-t border-[var(--border)] pt-3 text-[13px]">
        <span className="font-medium text-[var(--text-secondary)]">Partnership</span>
        <span className="font-semibold text-[var(--text-primary)] tabular-nums">
          {formatPartnershipText(
            innings.currentPartnership.runs,
            innings.currentPartnership.balls,
          )}
        </span>
      </div>
    </section>
  );
}
