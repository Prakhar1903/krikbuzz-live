import { useMemo, useState } from 'react';
import { ArrowLeft, ArrowLeftRight, Search } from 'lucide-react';
import type { PlayerProfileResponse, PlayerRosterOption } from '../../types/players';
import { getTeamAbbreviation } from '../../utils/format';

function fmtRatio(value: number | null, digits = 2): string {
  return value === null ? '—' : value.toFixed(digits);
}

interface CompareRowProps {
  readonly label: string;
  readonly leftVal: number | null;
  readonly rightVal: number | null;
  readonly leftText: string;
  readonly rightText: string;
  readonly lowerIsBetter?: boolean;
}

function CompareRow({
  label,
  leftVal,
  rightVal,
  leftText,
  rightText,
  lowerIsBetter = false,
}: CompareRowProps) {
  const max = Math.max(leftVal ?? 0, rightVal ?? 0, 1);
  const leftPct = leftVal !== null ? Math.min(100, Math.round((leftVal / max) * 100)) : 0;
  const rightPct = rightVal !== null ? Math.min(100, Math.round((rightVal / max) * 100)) : 0;

  let winner: 'left' | 'right' | 'tie' | null = null;
  if (leftVal !== null && rightVal !== null) {
    if (Math.abs(leftVal - rightVal) < 0.001) winner = 'tie';
    else if (lowerIsBetter) winner = leftVal < rightVal ? 'left' : 'right';
    else winner = leftVal > rightVal ? 'left' : 'right';
  }

  return (
    <div className="space-y-1">
      <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-2 text-[13px] tabular-nums">
        <span
          className={`font-semibold ${
            winner === 'left' ? 'text-[var(--primary)]' : 'text-[var(--text-primary)]'
          }`}
        >
          {winner === 'left' && <span className="sr-only">Leads · </span>}
          {leftText}
        </span>
        <span className="text-[11px] font-semibold uppercase tracking-[0.06em] text-[var(--text-muted)]">
          {label}
        </span>
        <span
          className={`text-right font-semibold ${
            winner === 'right' ? 'kb-winning-stat' : 'text-[var(--text-primary)]'
          }`}
        >
          {winner === 'right' && <span className="sr-only">Leads · </span>}
          {rightText}
        </span>
      </div>
      <div className="grid grid-cols-2 gap-1.5" aria-hidden="true">
        <div className="flex h-1.5 justify-end overflow-hidden rounded-full bg-[var(--surface-muted)]">
          <div
            style={{ width: `${leftPct}%` }}
            className={`h-full rounded-full transition-[width] duration-200 ${
              winner === 'left' ? 'bg-[var(--primary)]' : 'bg-[var(--border-strong)]'
            }`}
          />
        </div>
        <div className="flex h-1.5 justify-start overflow-hidden rounded-full bg-[var(--surface-muted)]">
          <div
            style={{ width: `${rightPct}%` }}
            className={`h-full rounded-full transition-[width] duration-200 ${
              winner === 'right' ? 'bg-[#c5f64a]' : 'bg-[var(--border-strong)]'
            }`}
          />
        </div>
      </div>
    </div>
  );
}

export interface PlayerCompareViewProps {
  readonly primary: PlayerProfileResponse;
  readonly secondary: PlayerProfileResponse | null;
  readonly secondaryLoading: boolean;
  readonly onRetry: () => void;
  readonly secondaryError: string | null;
  readonly roster: readonly PlayerRosterOption[];
  readonly limit: 5 | 10;
  readonly onChangeLimit: (limit: 5 | 10) => void;
  readonly onSelectOpponent: (playerId: string) => void;
  readonly onSwap: () => void;
  readonly onBack: () => void;
}

export function PlayerCompareView({
  primary,
  secondary,
  secondaryLoading,
  secondaryError,
  onRetry,
  roster,
  limit,
  onChangeLimit,
  onSelectOpponent,
  onSwap,
  onBack,
}: PlayerCompareViewProps) {
  const [discipline, setDiscipline] = useState<'batting' | 'bowling'>('batting');
  const [search, setSearch] = useState('');

  const options = useMemo(() => {
    const q = search.trim().toLowerCase();
    return roster.filter(
      (p) =>
        p.id !== primary.player.id &&
        (q === '' || p.name.toLowerCase().includes(q) || p.teamName.toLowerCase().includes(q)),
    );
  }, [roster, primary.player.id, search]);

  const leftBat = primary.recentForm.totals.batting;
  const rightBat = secondary?.recentForm.totals.batting ?? null;
  const leftBowl = primary.recentForm.totals.bowling;
  const rightBowl = secondary?.recentForm.totals.bowling ?? null;

  const alignedCycles = useMemo(() => {
    const map = new Map<number, { cycle: number; left: number | null; right: number | null }>();
    for (const m of primary.recentForm.matches) {
      const val =
        discipline === 'batting'
          ? m.batting.didBat
            ? m.batting.runs
            : null
          : m.bowling.didBowl
            ? m.bowling.wickets
            : null;
      map.set(m.cycleNumber, { cycle: m.cycleNumber, left: val, right: null });
    }
    if (secondary) {
      for (const m of secondary.recentForm.matches) {
        const val =
          discipline === 'batting'
            ? m.batting.didBat
              ? m.batting.runs
              : null
            : m.bowling.didBowl
              ? m.bowling.wickets
              : null;
        const existing = map.get(m.cycleNumber) ?? {
          cycle: m.cycleNumber,
          left: null,
          right: null,
        };
        existing.right = val;
        map.set(m.cycleNumber, existing);
      }
    }
    return [...map.values()].sort((a, b) => a.cycle - b.cycle);
  }, [primary, secondary, discipline]);

  const maxChartVal = Math.max(1, ...alignedCycles.flatMap((c) => [c.left ?? 0, c.right ?? 0]));

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <button
          type="button"
          onClick={onBack}
          className="inline-flex min-h-10 items-center gap-1.5 rounded-[10px] border border-[var(--border)] bg-[var(--surface-muted)] px-3 text-[13px] font-semibold text-[var(--text-primary)] hover:bg-[var(--surface-hover)] cursor-pointer"
        >
          <ArrowLeft size={14} aria-hidden="true" />
          Back to profile
        </button>

        <div className="inline-flex items-center gap-1 rounded-[10px] border border-[var(--border)] bg-[var(--surface-muted)] p-0.5">
          {([5, 10] as const).map((val) => (
            <button
              key={val}
              type="button"
              onClick={() => onChangeLimit(val)}
              aria-pressed={limit === val}
              className={`min-h-11 rounded-[8px] px-2.5 text-[12px] font-semibold cursor-pointer ${
                limit === val
                  ? 'bg-[var(--surface)] text-[var(--text-primary)] shadow-xs'
                  : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
              }`}
            >
              Last {val}
            </button>
          ))}
        </div>
      </div>

      {/* Opponent selector */}
      <div className="space-y-2 rounded-xl border border-[var(--border)] bg-[var(--surface-muted)]/60 p-3">
        <label
          htmlFor="compare-player-search"
          className="block text-[11px] font-bold uppercase tracking-[0.1em] text-[var(--text-muted)]"
        >
          Compare with teammate or opponent
        </label>
        <div className="relative">
          <Search
            size={14}
            aria-hidden="true"
            className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-[var(--text-muted)]"
          />
          <input
            id="compare-player-search"
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Find a player or team…"
            className="kb-input min-h-10 pl-9 text-[13.5px]"
          />
        </div>
        <div className="flex flex-nowrap gap-1.5 overflow-x-auto py-1">
          {options.map((p) => {
            const selected = secondary?.player.id === p.id;
            return (
              <button
                key={p.id}
                type="button"
                aria-pressed={selected}
                onClick={() => onSelectOpponent(p.id)}
                className={`inline-flex shrink-0 min-h-11 items-center gap-1.5 rounded-full border px-2.5 text-[12px] font-medium cursor-pointer ${
                  selected
                    ? 'border-[var(--primary)] bg-[var(--primary-soft)] text-[var(--primary)] font-semibold'
                    : 'border-[var(--border)] bg-[var(--surface)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                }`}
              >
                <span className="truncate">{p.name}</span>
                <span className="text-[10px] uppercase text-[var(--text-muted)]">
                  {getTeamAbbreviation(p.teamName)}
                </span>
              </button>
            );
          })}
          {options.length === 0 && (
            <p className="text-[12.5px] text-[var(--text-muted)]">No matching players.</p>
          )}
        </div>
      </div>

      {/* Selected pair header */}
      <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-2 rounded-xl border border-[var(--border)] bg-[var(--surface)] p-3">
        <div className="min-w-0">
          <p className="break-words font-display text-[17px] leading-tight sm:text-[20px] font-extrabold uppercase text-[var(--text-primary)]">
            {primary.player.name}
          </p>
          <p className="text-[11px] text-[var(--text-muted)]">
            {primary.player.teamName} · {primary.scope.completedCyclesSampled} cycles
          </p>
        </div>

        <button
          type="button"
          onClick={onSwap}
          disabled={!secondary}
          aria-label="Swap compared players"
          className="inline-flex min-h-10 min-w-10 shrink-0 items-center justify-center rounded-full border border-[var(--border-strong)] bg-[var(--surface-muted)] text-[var(--text-primary)] hover:bg-[var(--surface-hover)] disabled:opacity-40 cursor-pointer"
        >
          <ArrowLeftRight size={15} aria-hidden="true" />
        </button>

        <div className="min-w-0 text-right">
          <p className="break-words font-display text-[17px] leading-tight sm:text-[20px] font-extrabold uppercase text-[var(--text-primary)]">
            {secondary ? secondary.player.name : 'Select player'}
          </p>
          <p className="text-[11px] text-[var(--text-muted)]">
            {secondary
              ? `${secondary.player.teamName} · ${secondary.scope.completedCyclesSampled} cycles`
              : 'Pick from list above'}
          </p>
        </div>
      </div>

      {secondaryLoading && (
        <p className="text-[13px] text-[var(--text-secondary)]">Loading comparison…</p>
      )}
      {secondaryError && (
        <p role="alert" className="text-[13px] text-[var(--danger)]">
          {secondaryError}{' '}
          <button onClick={onRetry} className="min-h-11 underline">
            Retry comparison
          </button>
        </p>
      )}

      {secondary && (
        <>
          <div className="inline-flex w-full rounded-[10px] border border-[var(--border)] bg-[var(--surface-muted)] p-0.5">
            {(['batting', 'bowling'] as const).map((tab) => (
              <button
                key={tab}
                type="button"
                onClick={() => setDiscipline(tab)}
                aria-pressed={discipline === tab}
                className={`min-h-11 flex-1 rounded-[8px] text-[13px] font-semibold capitalize cursor-pointer ${
                  discipline === tab
                    ? 'bg-[var(--surface)] text-[var(--text-primary)] shadow-xs'
                    : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                }`}
              >
                {tab}
              </button>
            ))}
          </div>

          <div className="space-y-3.5 rounded-xl border border-[var(--border)] bg-[var(--surface)] p-4">
            {discipline === 'batting' ? (
              <>
                <CompareRow
                  label="Runs"
                  leftVal={leftBat.innings > 0 ? leftBat.runs : null}
                  rightVal={rightBat && rightBat.innings > 0 ? rightBat.runs : null}
                  leftText={leftBat.innings > 0 ? String(leftBat.runs) : '—'}
                  rightText={rightBat && rightBat.innings > 0 ? String(rightBat.runs) : '—'}
                />
                <CompareRow
                  label="Strike rate"
                  leftVal={leftBat.strikeRate}
                  rightVal={rightBat?.strikeRate ?? null}
                  leftText={fmtRatio(leftBat.strikeRate, 1)}
                  rightText={fmtRatio(rightBat?.strikeRate ?? null, 1)}
                />
                <CompareRow
                  label="Average"
                  leftVal={leftBat.average}
                  rightVal={rightBat?.average ?? null}
                  leftText={fmtRatio(leftBat.average, 1)}
                  rightText={fmtRatio(rightBat?.average ?? null, 1)}
                />
                <CompareRow
                  label="Boundaries"
                  leftVal={leftBat.innings > 0 ? leftBat.fours + leftBat.sixes : null}
                  rightVal={
                    rightBat && rightBat.innings > 0 ? rightBat.fours + rightBat.sixes : null
                  }
                  leftText={leftBat.innings > 0 ? `${leftBat.fours}×4 · ${leftBat.sixes}×6` : '—'}
                  rightText={
                    rightBat && rightBat.innings > 0
                      ? `${rightBat.fours}×4 · ${rightBat.sixes}×6`
                      : '—'
                  }
                />
              </>
            ) : (
              <>
                <CompareRow
                  label="Wickets"
                  leftVal={leftBowl.innings > 0 ? leftBowl.wickets : null}
                  rightVal={rightBowl && rightBowl.innings > 0 ? rightBowl.wickets : null}
                  leftText={leftBowl.innings > 0 ? String(leftBowl.wickets) : '—'}
                  rightText={rightBowl && rightBowl.innings > 0 ? String(rightBowl.wickets) : '—'}
                />
                <CompareRow
                  label="Economy"
                  leftVal={leftBowl.economy}
                  rightVal={rightBowl?.economy ?? null}
                  leftText={fmtRatio(leftBowl.economy, 2)}
                  rightText={fmtRatio(rightBowl?.economy ?? null, 2)}
                  lowerIsBetter
                />
                <CompareRow
                  label="Overs"
                  leftVal={leftBowl.innings > 0 ? leftBowl.legalBalls : null}
                  rightVal={rightBowl && rightBowl.innings > 0 ? rightBowl.legalBalls : null}
                  leftText={leftBowl.innings > 0 ? leftBowl.overs : '—'}
                  rightText={rightBowl && rightBowl.innings > 0 ? rightBowl.overs : '—'}
                />
              </>
            )}
          </div>

          {/* Chronological Recent Form Chart + Accessible Table */}
          {alignedCycles.length > 0 && (
            <div className="space-y-2.5 rounded-xl border border-[var(--border)] bg-[var(--surface)] p-4">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-[12px] font-bold uppercase tracking-[0.1em] text-[var(--text-muted)]">
                  Recent {discipline === 'batting' ? 'runs' : 'wickets'} by cycle
                </h3>
                <span className="text-[11px] text-[var(--text-muted)]">Simulated</span>
              </div>

              <div className="flex items-end gap-2 overflow-x-auto pb-1">
                {alignedCycles.map((entry) => (
                  <div
                    key={entry.cycle}
                    className="flex min-w-[42px] flex-1 flex-col items-center gap-1"
                  >
                    <div className="flex h-20 w-full items-end justify-center gap-1">
                      <span
                        title={`${primary.player.name}: ${entry.left === null ? 'DNB/Did not bowl' : entry.left}`}
                        style={{
                          height:
                            entry.left === null
                              ? '2px'
                              : `${Math.max(8, Math.round((entry.left / maxChartVal) * 76))}px`,
                        }}
                        className={`w-2.5 rounded-t ${
                          entry.left === null ? 'bg-[var(--border)]' : 'bg-[var(--primary)]'
                        }`}
                      />
                      <span
                        title={`${secondary.player.name}: ${entry.right === null ? 'DNB/Did not bowl' : entry.right}`}
                        style={{
                          height:
                            entry.right === null
                              ? '2px'
                              : `${Math.max(8, Math.round((entry.right / maxChartVal) * 76))}px`,
                        }}
                        className={`w-2.5 rounded-t ${
                          entry.right === null ? 'bg-[var(--border)]' : 'bg-[#c5f64a]'
                        }`}
                      />
                    </div>
                    <span className="text-[10.5px] font-medium text-[var(--text-muted)] tabular-nums">
                      C{entry.cycle}
                    </span>
                  </div>
                ))}
              </div>

              <table className="w-full border-collapse text-left text-[12px] tabular-nums">
                <thead>
                  <tr className="border-b border-[var(--border)] text-[var(--text-muted)]">
                    <th className="py-1 font-medium">Cycle</th>
                    <th className="py-1 text-right font-medium">
                      {primary.player.name.split(' ')[0]}
                    </th>
                    <th className="py-1 text-right font-medium">
                      {secondary.player.name.split(' ')[0]}
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border)]">
                  {alignedCycles.map((entry) => (
                    <tr key={entry.cycle}>
                      <td className="py-1 text-[var(--text-secondary)]">Cycle {entry.cycle}</td>
                      <td className="py-1 text-right text-[var(--text-primary)]">
                        {entry.left === null ? '—' : entry.left}
                      </td>
                      <td className="py-1 text-right text-[var(--text-primary)]">
                        {entry.right === null ? '—' : entry.right}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
    </div>
  );
}
