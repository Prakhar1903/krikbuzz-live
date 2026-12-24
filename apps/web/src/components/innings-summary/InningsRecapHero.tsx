import { Sparkles, Database, Trophy } from 'lucide-react';
import type { PublicInningsSummary } from '../../types/inningsSummary';
import { TeamFlag } from '../matches/TeamDisplay';

export interface InningsRecapHeroProps {
  readonly summary: PublicInningsSummary;
  readonly cycleNumber: number;
  readonly isPreviousCycle: boolean;
}

export function InningsRecapHero({
  summary,
  cycleNumber,
  isPreviousCycle,
}: InningsRecapHeroProps) {
  const stats = summary.statistics;
  const isAi = summary.source === 'gemini';

  return (
    <section
      aria-labelledby="recap-hero-headline"
      className="surface-card relative overflow-hidden p-4 sm:p-6"
    >
      {/* Subtle decorative cricket boundary arcs (not ball tracking) */}
      <svg
        viewBox="0 0 420 180"
        fill="none"
        aria-hidden="true"
        className="pointer-events-none absolute -right-10 -top-8 h-48 w-80 text-[var(--border-strong)] opacity-25"
      >
        <ellipse cx="260" cy="90" rx="145" ry="72" stroke="currentColor" strokeWidth="1" strokeDasharray="4 4" />
        <ellipse cx="260" cy="90" rx="95" ry="46" stroke="currentColor" strokeWidth="1" />
        <rect x="242" y="54" width="36" height="72" rx="3" stroke="currentColor" strokeWidth="1" />
      </svg>

      <div className="relative flex flex-col gap-4">
        {/* Top Meta Bar */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-[11px] font-bold tracking-[0.12em] text-[var(--primary)] uppercase">
              Innings Review
            </span>
            <span className="text-[var(--text-muted)]" aria-hidden="true">·</span>
            <span className="text-[12px] font-medium text-[var(--text-secondary)]">
              {summary.innings === 1 ? 'First innings' : 'Second innings'}
            </span>
            {isPreviousCycle && (
              <span className="rounded-full border border-[var(--border-strong)] bg-[var(--surface-muted)] px-2 py-0.5 text-[11px] font-semibold text-[var(--text-secondary)]">
                Previous match (#{cycleNumber})
              </span>
            )}
          </div>

          <span
            className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${
              isAi
                ? 'border-[var(--primary)]/30 bg-[var(--primary-soft)] text-[var(--primary)]'
                : 'border-[var(--border-strong)] bg-[var(--surface-muted)] text-[var(--text-secondary)]'
            }`}
          >
            {isAi ? (
              <Sparkles size={11} aria-hidden="true" />
            ) : (
              <Database size={11} aria-hidden="true" />
            )}
            <span>{isAi ? 'AI summary' : 'Match data recap'}</span>
          </span>
        </div>

        {/* Team + Score Row */}
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div className="flex min-w-0 items-center gap-3">
            <TeamFlag teamName={summary.battingTeam} />
            <div className="min-w-0">
              <p className="font-display text-[22px] sm:text-[26px] font-bold tracking-[0.02em] text-[var(--text-primary)] uppercase leading-tight truncate">
                {summary.battingTeam}
              </p>
              <p className="text-[12.5px] text-[var(--text-muted)]">
                vs {summary.bowlingTeam}
              </p>
            </div>
          </div>

          {stats && (
            <div className="text-right">
              <p className="font-display text-[32px] sm:text-[38px] font-extrabold leading-none text-[var(--text-primary)] tabular-nums">
                {stats.runs}/{stats.wickets}
              </p>
              <p className="mt-1 text-[12.5px] font-medium text-[var(--text-secondary)] tabular-nums">
                {stats.overs} overs · RR {stats.runRate}
              </p>
            </div>
          )}
        </div>

        {/* Editorial Headline & Summary */}
        <div className="border-t border-[var(--border)] pt-3.5">
          <h2
            id="recap-hero-headline"
            className="font-display text-[22px] sm:text-[26px] font-bold leading-snug text-[var(--text-primary)]"
          >
            {summary.headline}
          </h2>
          <p className="mt-2 max-w-3xl text-[14.5px] leading-relaxed text-[var(--text-secondary)]">
            {summary.summary}
          </p>
        </div>

        {/* Second-innings result banner + compact stat strip */}
        {stats && (
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[var(--border)] pt-3 text-[12.5px] text-[var(--text-secondary)] tabular-nums">
            {stats.result ? (
              <div className="inline-flex items-center gap-2 font-semibold text-[var(--text-primary)]">
                <Trophy size={14} className="shrink-0 text-[var(--primary)]" aria-hidden="true" />
                <span>{stats.result.description}</span>
              </div>
            ) : (
              <span>
                {stats.endReason === 'all_out'
                  ? 'All out'
                  : '20-over allocation completed'}
              </span>
            )}

            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[var(--text-muted)]">
              <span>{stats.fours} fours · {stats.sixes} sixes</span>
              <span>{stats.extras.total} extras</span>
              <span>{stats.dotBalls} dots</span>
            </div>
          </div>
        )}
      </div>
    </section>
  );
}
