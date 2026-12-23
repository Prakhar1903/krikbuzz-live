import { ChevronDown, HelpCircle } from 'lucide-react';

export function PredictionRules() {
  return (
    <section aria-label="Prediction scoring rules" className="surface-card p-4 sm:p-5">
      <details className="group" open>
        <summary className="flex cursor-pointer list-none items-center justify-between gap-2 text-[13.5px] font-semibold text-[var(--text-primary)] select-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]">
          <span className="flex items-center gap-2">
            <HelpCircle size={15} aria-hidden="true" className="text-[var(--primary)]" />
            <span>How scoring works</span>
          </span>
          <ChevronDown
            size={16}
            aria-hidden="true"
            className="text-[var(--text-muted)] transition-transform duration-150 group-open:rotate-180"
          />
        </summary>

        <div className="mt-3 space-y-3 border-t border-[var(--border)] pt-3 text-[12.5px] text-[var(--text-secondary)]">
          <div className="grid grid-cols-3 gap-2 text-center">
            <div className="rounded-[8px] border border-[var(--success-border)] bg-[var(--success-soft)] px-2 py-2">
              <p className="font-display text-[18px] font-bold leading-none text-[var(--success)] tabular-nums">
                +10
              </p>
              <p className="mt-1 text-[11px] font-semibold text-[var(--text-primary)]">Exact</p>
            </div>
            <div className="rounded-[8px] border border-[var(--border-strong)] bg-[var(--primary-soft)] px-2 py-2">
              <p className="font-display text-[18px] font-bold leading-none text-[var(--primary)] tabular-nums">
                +3
              </p>
              <p className="mt-1 text-[11px] font-semibold text-[var(--text-primary)]">Adjacent</p>
            </div>
            <div className="rounded-[8px] border border-[var(--border)] bg-[var(--surface-muted)] px-2 py-2">
              <p className="font-display text-[18px] font-bold leading-none text-[var(--text-muted)] tabular-nums">
                0
              </p>
              <p className="mt-1 text-[11px] font-semibold text-[var(--text-secondary)]">Opposite</p>
            </div>
          </div>

          <p className="rounded-[8px] bg-[var(--surface-muted)] px-3 py-2 text-[12px] text-[var(--text-secondary)]">
            <span className="font-semibold text-[var(--text-primary)]">Example:</span> Pick 6–10
            runs, actual 11 runs → <span className="font-semibold text-[var(--primary)]">+3 pts</span>{' '}
            (adjacent range).
          </p>

          <ul className="list-disc space-y-1 pl-4 text-[12px] leading-relaxed text-[var(--text-secondary)]">
            <li>One prediction per over; locked permanently once submitted.</li>
            <li>The first delivery of an over locks predictions, including wides and no-balls.</li>
            <li>Extras count toward the over total.</li>
            <li>Incomplete or unplayed overs are marked void.</li>
            <li>Points carry across demo match cycles.</li>
          </ul>
        </div>
      </details>
    </section>
  );
}
