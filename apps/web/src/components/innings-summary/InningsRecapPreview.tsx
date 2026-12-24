import { ArrowRight, Sparkles, Database } from 'lucide-react';
import type { PublicInningsSummary } from '../../types/inningsSummary';
import { TeamFlag } from '../matches/TeamDisplay';

export interface InningsRecapPreviewProps {
  readonly summary: PublicInningsSummary;
  readonly onViewRecap: () => void;
}

export function InningsRecapPreview({
  summary,
  onViewRecap,
}: InningsRecapPreviewProps) {
  const isCompleted = summary.status === 'ready' || summary.status === 'fallback';
  const isAi = summary.source === 'gemini';
  const firstHighlight = summary.highlights[0] ?? null;

  return (
    <section
      aria-label={`${summary.battingTeam} innings recap preview`}
      className="surface-card border-l-[3px] border-l-[var(--primary)] p-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2.5 min-w-0">
          <TeamFlag teamName={summary.battingTeam} />
          <div className="min-w-0">
            <p className="text-[11px] font-bold tracking-[0.08em] text-[var(--primary)] uppercase">
              Innings {summary.innings} Recap
            </p>
            <p className="truncate text-[13.5px] font-bold text-[var(--text-primary)]">
              {summary.battingTeam}
              {summary.statistics
                ? ` · ${summary.statistics.runs}/${summary.statistics.wickets} (${summary.statistics.overs})`
                : ''}
            </p>
          </div>
        </div>

        {isCompleted && (
          <span
            className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10.5px] font-semibold ${
              isAi
                ? 'border-[var(--primary)]/30 bg-[var(--primary-soft)] text-[var(--primary)]'
                : 'border-[var(--border)] bg-[var(--surface-muted)] text-[var(--text-secondary)]'
            }`}
          >
            {isAi ? <Sparkles size={10} aria-hidden="true" /> : <Database size={10} aria-hidden="true" />}
            <span>{isAi ? 'AI summary' : 'Match data recap'}</span>
          </span>
        )}
      </div>

      {isCompleted ? (
        <>
          <p className="mt-2.5 text-[14px] font-semibold text-[var(--text-primary)]">
            {summary.headline}
          </p>
          {firstHighlight && (
            <p className="mt-1 text-[12.5px] text-[var(--text-secondary)]">
              <span className="font-semibold text-[var(--text-primary)]">{firstHighlight.title}:</span>{' '}
              {firstHighlight.description}
            </p>
          )}
        </>
      ) : (
        <p className="mt-2.5 text-[13px] text-[var(--text-muted)]">
          Preparing your innings recap…
        </p>
      )}

      <button
        type="button"
        onClick={onViewRecap}
        className="mt-3 inline-flex items-center gap-1.5 text-[12.5px] font-semibold text-[var(--primary)] hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--primary)]"
      >
        <span>View innings recap</span>
        <ArrowRight size={13} aria-hidden="true" />
      </button>
    </section>
  );
}
