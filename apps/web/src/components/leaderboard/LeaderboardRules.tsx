import { ChevronDown, HelpCircle } from 'lucide-react';

export function LeaderboardRules() {
  return (
    <section aria-label="Ranking rules" className="surface-card p-4 sm:p-5">
      <details className="group">
        <summary className="flex cursor-pointer list-none items-center justify-between gap-2 text-[13.5px] font-semibold text-[var(--text-primary)] select-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]">
          <span className="flex items-center gap-2">
            <HelpCircle size={15} aria-hidden="true" className="text-[var(--primary)]" />
            <span>How rankings work</span>
          </span>
          <ChevronDown
            size={16}
            aria-hidden="true"
            className="text-[var(--text-muted)] transition-transform duration-150 group-open:rotate-180"
          />
        </summary>

        <ul className="mt-3 list-disc space-y-1.5 border-t border-[var(--border)] pt-3 pl-4 text-[12.5px] leading-relaxed text-[var(--text-secondary)]">
          <li>Exact prediction earns +10 points; adjacent earns +3 points; opposite earns 0 points.</li>
          <li>Only settled predictions count; incomplete or unplayed overs are marked void.</li>
          <li>Higher total points rank first; exact prediction count breaks a points tie.</li>
          <li>Fans with matching points and exact counts share the same competitive rank.</li>
          <li>Accuracy equals exact predictions divided by settled predictions.</li>
          <li>Points carry across demo match cycles.</li>
          <li>Movement indicators reflect changes observed during your current live session.</li>
        </ul>
      </details>
    </section>
  );
}
