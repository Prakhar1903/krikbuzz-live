import type { InningsPhaseSummary } from '../../types/inningsSummary';

export interface InningsPhaseBreakdownProps {
  readonly phases: readonly InningsPhaseSummary[];
  readonly totalRuns: number;
}

const PHASE_BAR_CLASSES: Record<InningsPhaseSummary['phase'], string> = {
  powerplay: 'bg-[var(--primary)]',
  middle: 'bg-amber-500',
  death: 'bg-emerald-500',
};

export function InningsPhaseBreakdown({
  phases,
  totalRuns,
}: InningsPhaseBreakdownProps) {
  if (phases.length === 0) return null;

  return (
    <section
      aria-labelledby="innings-phases-heading"
      className="surface-card flex min-w-0 flex-col p-4 sm:p-5"
    >
      <div className="flex items-center justify-between gap-2 border-b border-[var(--border)] pb-3">
        <div>
          <h3
            id="innings-phases-heading"
            className="font-display text-[15px] font-bold tracking-[0.06em] text-[var(--text-primary)] uppercase"
          >
            Innings Phases
          </h3>
          <p className="text-[12px] text-[var(--text-muted)]">
            Runs, wickets &amp; tempo by phase
          </p>
        </div>
      </div>

      <div className="mt-4 space-y-4">
        {phases.map((phase) => {
          const sharePct =
            totalRuns > 0 ? Math.min(100, Math.round((phase.runs / totalRuns) * 100)) : 0;
          return (
            <div key={phase.phase} className="space-y-1.5">
              <div className="flex items-baseline justify-between gap-2">
                <div className="min-w-0">
                  <span className="text-[13px] font-bold text-[var(--text-primary)]">
                    {phase.label}
                  </span>
                  <span className="ml-2 text-[11.5px] text-[var(--text-muted)]">
                    {phase.oversRange}
                    {phase.isPartial ? ' (partial)' : ''}
                  </span>
                </div>
                <div className="shrink-0 text-right tabular-nums">
                  <span className="font-display text-[16px] font-bold text-[var(--text-primary)]">
                    {phase.runs}/{phase.wickets}
                  </span>
                  <span className="ml-2 text-[11.5px] font-medium text-[var(--text-secondary)]">
                    {phase.runRate} RR
                  </span>
                </div>
              </div>

              <div
                className="h-2 w-full overflow-hidden rounded-full bg-[var(--surface-muted)]"
                aria-hidden="true"
              >
                <div
                  className={`h-full rounded-full ${PHASE_BAR_CLASSES[phase.phase]}`}
                  style={{ width: `${Math.max(sharePct, phase.runs > 0 ? 4 : 0)}%` }}
                />
              </div>

              <div className="flex items-center justify-between text-[11px] text-[var(--text-muted)] tabular-nums">
                <span>{phase.boundaries} boundaries</span>
                <span>{sharePct}% of total</span>
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}
