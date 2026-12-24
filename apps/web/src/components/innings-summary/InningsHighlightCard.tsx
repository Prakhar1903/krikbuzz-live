import {
  Activity,
  ArrowUpRight,
  CircleDot,
  Flame,
  Trophy,
  Users,
} from 'lucide-react';
import type {
  InningsHighlight,
  InningsHighlightCategory,
  InningsOverMomentum,
} from '../../types/inningsSummary';

export interface InningsHighlightCardProps {
  readonly highlight: InningsHighlight;
  readonly index: number;
  readonly overMomentum?: InningsOverMomentum | null;
  readonly onViewScorecard?: () => void;
  readonly onInspectOver?: (overNumber: number) => void;
}

const CATEGORY_META: Record<
  InningsHighlightCategory,
  {
    readonly label: string;
    readonly accentClass: string;
    readonly badgeClass: string;
  }
> = {
  batting: {
    label: 'Batting',
    accentClass: 'border-t-[var(--primary)]',
    badgeClass: 'bg-[var(--primary-soft)] text-[var(--primary)]',
  },
  bowling: {
    label: 'Bowling',
    accentClass: 'border-t-[var(--danger)]',
    badgeClass: 'bg-[var(--danger-soft)] text-[var(--danger)]',
  },
  momentum: {
    label: 'Momentum',
    accentClass: 'border-t-emerald-500',
    badgeClass: 'bg-emerald-500/12 text-emerald-700 dark:text-emerald-300',
  },
  partnership: {
    label: 'Partnership',
    accentClass: 'border-t-amber-500',
    badgeClass: 'bg-amber-500/12 text-amber-700 dark:text-amber-300',
  },
  result: {
    label: 'Result',
    accentClass: 'border-t-[var(--primary)]',
    badgeClass: 'bg-[var(--primary-soft)] text-[var(--primary)]',
  },
  observation: {
    label: 'Innings note',
    accentClass: 'border-t-[var(--border-strong)]',
    badgeClass: 'bg-[var(--surface-muted)] text-[var(--text-secondary)]',
  },
};

function CategoryIcon({ category }: { readonly category: InningsHighlightCategory }) {
  switch (category) {
    case 'batting':
      return <Flame size={14} aria-hidden="true" />;
    case 'bowling':
      return <CircleDot size={14} aria-hidden="true" />;
    case 'partnership':
      return <Users size={14} aria-hidden="true" />;
    case 'result':
      return <Trophy size={14} aria-hidden="true" />;
    case 'momentum':
    case 'observation':
    default:
      return <Activity size={14} aria-hidden="true" />;
  }
}

export function InningsHighlightCard({
  highlight,
  index,
  overMomentum,
  onViewScorecard,
  onInspectOver,
}: InningsHighlightCardProps) {
  const meta = CATEGORY_META[highlight.category] ?? CATEGORY_META.observation;
  const ordinal = String(index + 1).padStart(2, '0');

  return (
    <article
      className={`surface-card flex min-w-0 flex-col justify-between border-t-[3px] ${meta.accentClass} p-4 transition-colors hover:border-[var(--border-strong)]`}
    >
      <div>
        {/* Header: 01 + Category Badge */}
        <div className="flex items-center justify-between gap-2">
          <span className="font-display text-[14px] font-bold tracking-[0.08em] text-[var(--text-muted)] tabular-nums">
            {ordinal}
          </span>
          <span
            className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-semibold uppercase tracking-[0.05em] ${meta.badgeClass}`}
          >
            <CategoryIcon category={highlight.category} />
            <span>{meta.label}</span>
          </span>
        </div>

        {/* Primary Metric */}
        <div className="mt-3">
          <p className="font-display text-[32px] font-extrabold leading-none text-[var(--text-primary)] tabular-nums">
            {highlight.primaryMetric.value}
          </p>
          <p className="mt-0.5 text-[11px] font-semibold tracking-[0.06em] text-[var(--text-muted)] uppercase">
            {highlight.primaryMetric.label}
          </p>
        </div>

        {/* Title & Description */}
        <h3 className="mt-3 text-[15.5px] font-bold leading-snug text-[var(--text-primary)]">
          {highlight.title}
        </h3>
        <p className="mt-1.5 text-[13px] leading-relaxed text-[var(--text-secondary)]">
          {highlight.description}
        </p>

        {/* Recorded delivery markers for over-based highlights */}
        {overMomentum && overMomentum.deliveries.length > 0 && (
          <div className="mt-3 flex flex-wrap gap-1.5" aria-label={`Deliveries in Over ${overMomentum.overNumber}`}>
            {overMomentum.deliveries.map((d) => (
              <span
                key={d.seq}
                className={`inline-flex min-w-[26px] items-center justify-center rounded-full border px-1.5 py-0.5 text-[11px] font-bold tabular-nums ${
                  d.isWicket
                    ? 'border-[var(--danger)]/40 bg-[var(--danger-soft)] text-[var(--danger)]'
                    : d.isBoundary
                      ? 'border-[var(--primary)]/40 bg-[var(--primary-soft)] text-[var(--primary)]'
                      : 'border-[var(--border)] bg-[var(--surface-muted)] text-[var(--text-secondary)]'
                }`}
              >
                {d.marker}
              </span>
            ))}
          </div>
        )}
      </div>

      {/* Supporting metrics & optional action */}
      <div className="mt-4 border-t border-[var(--border)] pt-3">
        {highlight.secondaryMetrics.length > 0 && (
          <dl className="flex flex-wrap gap-x-4 gap-y-1.5 text-[12px] tabular-nums">
            {highlight.secondaryMetrics.map((m) => (
              <div key={m.label} className="flex items-baseline gap-1.5">
                <dt className="text-[var(--text-muted)]">{m.label}</dt>
                <dd className="font-semibold text-[var(--text-primary)]">{m.value}</dd>
              </div>
            ))}
          </dl>
        )}

        {(highlight.category === 'batting' || highlight.category === 'bowling') &&
          onViewScorecard && (
            <button
              type="button"
              onClick={onViewScorecard}
              className="mt-2.5 inline-flex items-center gap-1 text-[12px] font-semibold text-[var(--primary)] hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--primary)]"
            >
              <span>View scorecard</span>
              <ArrowUpRight size={13} aria-hidden="true" />
            </button>
          )}

        {highlight.overNumber !== undefined && onInspectOver && (
          <button
            type="button"
            onClick={() => onInspectOver(highlight.overNumber!)}
            className="mt-2.5 inline-flex items-center gap-1 text-[12px] font-semibold text-[var(--primary)] hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--primary)]"
          >
            <span>Inspect Over {highlight.overNumber} in chart</span>
            <ArrowUpRight size={13} aria-hidden="true" />
          </button>
        )}
      </div>
    </article>
  );
}
