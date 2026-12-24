import { useEffect, useState, type KeyboardEvent } from 'react';
import type { InningsOverMomentum } from '../../types/inningsSummary';

export interface InningsMomentumChartProps {
  readonly battingTeam: string;
  readonly momentum: readonly InningsOverMomentum[];
  readonly focusedOverNumber?: number | null;
}

export function InningsMomentumChart({
  battingTeam,
  momentum,
  focusedOverNumber,
}: InningsMomentumChartProps) {
  const maxRuns = momentum.length > 0 ? Math.max(...momentum.map((o) => o.runs), 1) : 1;
  const peakOverRuns = momentum.length > 0 ? Math.max(...momentum.map((o) => o.runs)) : 0;

  const defaultSelected =
    momentum.find((o) => o.runs === peakOverRuns && peakOverRuns > 0)?.overNumber ??
    momentum[momentum.length - 1]?.overNumber ??
    null;

  const [selectedOver, setSelectedOver] = useState<number | null>(defaultSelected);

  useEffect(() => {
    if (focusedOverNumber && momentum.some((o) => o.overNumber === focusedOverNumber)) {
      setSelectedOver(focusedOverNumber);
    }
  }, [focusedOverNumber, momentum]);

  useEffect(() => {
    if (selectedOver === null || !momentum.some((o) => o.overNumber === selectedOver)) {
      setSelectedOver(defaultSelected);
    }
  }, [defaultSelected, momentum, selectedOver]);

  if (momentum.length === 0) return null;

  const activeOver =
    momentum.find((o) => o.overNumber === selectedOver) ?? momentum[momentum.length - 1]!;

  const handleKeyDown = (e: KeyboardEvent<HTMLButtonElement>, idx: number) => {
    if (e.key === 'ArrowRight' || e.key === 'ArrowDown') {
      e.preventDefault();
      const next = momentum[Math.min(momentum.length - 1, idx + 1)];
      if (next) {
        setSelectedOver(next.overNumber);
        document.getElementById(`recap-over-${next.overNumber}`)?.focus();
      }
    } else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') {
      e.preventDefault();
      const prev = momentum[Math.max(0, idx - 1)];
      if (prev) {
        setSelectedOver(prev.overNumber);
        document.getElementById(`recap-over-${prev.overNumber}`)?.focus();
      }
    }
  };

  return (
    <section
      aria-labelledby="innings-momentum-heading"
      className="surface-card flex min-w-0 flex-col p-4 sm:p-5"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border)] pb-3">
        <div>
          <h3
            id="innings-momentum-heading"
            className="font-display text-[15px] font-bold tracking-[0.06em] text-[var(--text-primary)] uppercase"
          >
            Runs Per Over
          </h3>
          <p className="text-[12px] text-[var(--text-muted)]">
            Select an over to inspect runs, wickets, and deliveries
          </p>
        </div>

        {/* Legend */}
        <div className="flex flex-wrap items-center gap-3 text-[11px] font-medium text-[var(--text-secondary)]">
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-[2px] bg-[var(--primary)]" aria-hidden="true" />
            <span>Runs</span>
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-[2px] bg-emerald-500" aria-hidden="true" />
            <span>Peak over</span>
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2 w-2 rounded-full bg-[var(--danger)]" aria-hidden="true" />
            <span>Wicket</span>
          </span>
        </div>
      </div>

      {/* Interactive Bar Chart (only played overs, zero-padded cleanly) */}
      <div
        role="group"
        aria-label={`Runs per over chart for ${battingTeam}`}
        className="mt-4 flex items-end gap-1 sm:gap-1.5 overflow-x-auto pb-2 pt-5"
      >
        {momentum.map((over, idx) => {
          const isSelected = over.overNumber === activeOver.overNumber;
          const isPeak = peakOverRuns > 0 && over.runs === peakOverRuns;
          const heightPct = over.runs === 0 ? 4 : Math.max(10, Math.round((over.runs / maxRuns) * 100));

          const barColor = isPeak
            ? 'bg-emerald-500'
            : over.phase === 'death'
              ? 'bg-[var(--primary)]'
              : over.phase === 'middle'
                ? 'bg-[var(--primary)]/80'
                : 'bg-[var(--primary)]/65';

          return (
            <button
              key={over.overNumber}
              id={`recap-over-${over.overNumber}`}
              tabIndex={isSelected ? 0 : -1}
              type="button"
              onClick={() => setSelectedOver(over.overNumber)}
              onKeyDown={(e) => handleKeyDown(e, idx)}
              aria-pressed={isSelected}
              aria-label={`Over ${over.overNumber}${over.isCompleted ? '' : ' (incomplete)'}: ${over.runs} runs, ${over.wickets} ${over.wickets === 1 ? 'wicket' : 'wickets'}, ${battingTeam} ${over.cumulativeRuns}/${over.cumulativeWickets}`}
              className={`group flex min-w-[20px] flex-1 flex-col items-center rounded-[6px] px-0.5 py-1 transition-colors focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--primary)] ${
                isSelected ? 'bg-[var(--surface-muted)] ring-1 ring-[var(--primary)]' : 'hover:bg-[var(--surface-muted)]/60'
              }`}
            >
              {/* Wicket dots above bar */}
              <div className="mb-1 flex h-3 items-center justify-center gap-0.5" aria-hidden="true">
                {Array.from({ length: Math.min(over.wickets, 3) }).map((_, wIdx) => (
                  <span key={wIdx} className="h-1.5 w-1.5 rounded-full bg-[var(--danger)]" />
                ))}
              </div>

              {/* Bar container */}
              <div className="flex h-28 w-full items-end justify-center" aria-hidden="true">
                <div
                  className={`w-full max-w-[22px] rounded-t-[3px] motion-safe:transition-all ${
                    over.runs === 0 ? 'bg-[var(--border-strong)] opacity-60' : barColor
                  } ${!over.isCompleted ? 'opacity-80' : ''}`}
                  style={{ height: `${heightPct}%` }}
                />
              </div>

              {/* Over label */}
              <span
                className={`mt-1.5 text-[10.5px] font-semibold tabular-nums ${
                  isSelected ? 'text-[var(--primary)]' : 'text-[var(--text-muted)]'
                }`}
              >
                {over.overNumber}
              </span>
            </button>
          );
        })}
      </div>

      {/* Selected Over Detail Panel */}
      <div
        aria-live="polite"
        className="mt-3 rounded-[10px] border border-[var(--border)] bg-[var(--surface-muted)] p-3"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-baseline gap-2">
            <span className="font-display text-[15px] font-bold text-[var(--text-primary)] uppercase">
              Over {activeOver.overNumber}
              {!activeOver.isCompleted ? ' (Partial)' : ''}
            </span>
            <span className="text-[12.5px] font-medium text-[var(--text-secondary)] tabular-nums">
              {activeOver.runs} {activeOver.runs === 1 ? 'run' : 'runs'} ·{' '}
              {activeOver.wickets} {activeOver.wickets === 1 ? 'wicket' : 'wickets'}
            </span>
          </div>
          <span className="text-[12.5px] font-bold text-[var(--text-primary)] tabular-nums">
            {battingTeam} {activeOver.cumulativeRuns}/{activeOver.cumulativeWickets}
          </span>
        </div>

        {activeOver.deliveries.length > 0 && (
          <div className="mt-2.5 flex flex-wrap gap-1.5">
            {activeOver.deliveries.map((d) => (
              <span
                key={d.seq}
                className={`inline-flex min-w-[26px] items-center justify-center rounded-full border px-1.5 py-0.5 text-[11px] font-bold tabular-nums ${
                  d.isWicket
                    ? 'border-[var(--danger)]/40 bg-[var(--danger-soft)] text-[var(--danger)]'
                    : d.isBoundary
                      ? 'border-[var(--primary)]/40 bg-[var(--primary-soft)] text-[var(--primary)]'
                      : 'border-[var(--border)] bg-[var(--surface)] text-[var(--text-secondary)]'
                }`}
              >
                {d.marker}
              </span>
            ))}
          </div>
        )}
      </div>

      {/* Screen-reader accessible table */}
      <table className="sr-only">
        <caption>{battingTeam} runs per over</caption>
        <thead>
          <tr>
            <th>Over</th>
            <th>Runs</th>
            <th>Wickets</th>
            <th>Score</th>
          </tr>
        </thead>
        <tbody>
          {momentum.map((o) => (
            <tr key={o.overNumber}>
              <td>{o.overNumber}</td>
              <td>{o.runs}</td>
              <td>{o.wickets}</td>
              <td>{o.cumulativeRuns}/{o.cumulativeWickets}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}
