import { useState } from 'react';
import { ArrowUpRight, ChevronDown, ChevronUp } from 'lucide-react';
import type { PublicBall, ScorecardInningsView, ScorecardResponse } from '../../types/liveMatch';
import { EXPLORE_CATEGORIES } from '../../utils/askSuggestions';
import { getDeliveryMarker, type DeliveryTone } from '../../utils/deliveryFormat';
import { computeRunRate, formatOversFromLegalBalls } from '../../utils/scoreFormat';

const MINI_BADGE_CLASSES: Record<DeliveryTone, string> = {
  dot: 'border border-[var(--border-strong)] bg-[var(--surface-muted)] text-[var(--text-secondary)]',
  run: 'border border-[var(--border)] bg-[var(--surface-hover)] text-[var(--text-primary)]',
  four: 'bg-[#155EEF] text-white',
  six: 'bg-violet-600 text-white',
  wicket: 'bg-[var(--danger)] text-white',
  extra: 'bg-amber-500 text-slate-950',
  bye: 'border border-cyan-500/40 bg-cyan-500/15 text-cyan-700 dark:text-cyan-300',
};

export interface AskMatchPulseProps {
  readonly scorecard: ScorecardResponse | null;
  readonly currentInnings: ScorecardInningsView | null;
  readonly recentDeliveries: readonly PublicBall[];
  readonly activeRuns: number | null;
  readonly activeWickets: number | null;
  readonly activeLegalBalls: number | null;
  readonly disabled?: boolean;
  readonly onSelectQuestion: (question: string) => void;
}

export function AskMatchPulse({
  scorecard,
  currentInnings,
  recentDeliveries,
  activeRuns,
  activeWickets,
  activeLegalBalls,
  disabled = false,
  onSelectQuestion,
}: AskMatchPulseProps) {
  const [openCategory, setOpenCategory] = useState<string>('batting');

  const runs = activeRuns ?? currentInnings?.runs ?? 0;
  const wickets = activeWickets ?? currentInnings?.wickets ?? 0;
  const legalBalls = activeLegalBalls ?? currentInnings?.legalBalls ?? 0;
  const overs = formatOversFromLegalBalls(legalBalls);
  const crr = computeRunRate(runs, legalBalls);
  const isChase = currentInnings?.inningsNumber === 2 && currentInnings.target !== null;
  const target = isChase ? currentInnings.target! : null;
  const needed = target !== null ? Math.max(0, target - runs) : null;
  const ballsLeft = Math.max(0, 120 - legalBalls);
  const rrr = needed !== null && ballsLeft > 0 ? computeRunRate(needed, ballsLeft) : null;
  const recentSix = recentDeliveries.filter((ball) => ball.innings === currentInnings?.inningsNumber).slice(-6);

  return (
    <aside aria-label="Match pulse and suggested topics" className="space-y-4">
      <div className="surface-card p-4">
        <h3 className="text-[11.5px] font-bold tracking-[0.08em] text-[var(--text-muted)] uppercase">
          Match Pulse
        </h3>

        {currentInnings ? (
          <div className="mt-2.5">
            <div className="flex items-baseline justify-between gap-2">
              <span className="text-[13.5px] font-semibold text-[var(--text-primary)]">
                {currentInnings.battingTeam}
              </span>
              <span className="font-display text-[22px] font-bold text-[var(--text-primary)] tabular-nums">
                {runs}/{wickets}{' '}
                <span className="text-[13px] font-normal text-[var(--text-muted)]">({overs} ov)</span>
              </span>
            </div>

            <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-[12px] text-[var(--text-secondary)] tabular-nums">
              <span>CRR {crr?.toFixed(2) ?? '—'}</span>
              {scorecard?.match.status !== 'completed' && needed !== null && needed > 0 && (
                <span>
                  Need {needed} off {ballsLeft}{rrr !== null && ` · RRR ${rrr.toFixed(2)}`}
                </span>
              )}
            </div>

            {recentSix.length > 0 && (
              <div className="mt-3 flex flex-wrap items-center gap-1.5" aria-label="Recent deliveries">
                {recentSix.map((b) => {
                  const m = getDeliveryMarker(b);
                  return (
                    <span
                      key={`${b.matchId}-${b.seq}-pulse`}
                      role="img"
                      aria-label={m.ariaLabel}
                      title={m.ariaLabel}
                      className={`inline-flex h-6 min-w-6 items-center justify-center rounded-full px-1.5 font-display text-[11px] font-bold tabular-nums ${MINI_BADGE_CLASSES[m.tone]}`}
                    >
                      {m.symbol}
                    </span>
                  );
                })}
              </div>
            )}
          </div>
        ) : (
          <p className="mt-2 text-[13px] text-[var(--text-muted)]">
            {scorecard ? 'Waiting for the first delivery.' : 'Loading match pulse…'}
          </p>
        )}

        <div className="mt-3 grid grid-cols-2 gap-1.5 border-t border-[var(--border)] pt-3">
          <button
            type="button"
            disabled={disabled}
            onClick={() =>
              onSelectQuestion(
                isChase ? 'How many runs are required?' : 'Give me the current match situation.',
              )
            }
            className="inline-flex min-h-[34px] items-center justify-between gap-1 rounded-[8px] border border-[var(--border)] bg-[var(--surface-muted)] px-2.5 py-1.5 text-[11.5px] font-semibold text-[var(--text-primary)] hover:border-[var(--primary)] hover:text-[var(--primary)] disabled:opacity-50"
          >
            <span className="truncate">{isChase ? 'Explain chase' : 'Situation'}</span>
            <ArrowUpRight size={12} aria-hidden="true" className="shrink-0 text-[var(--text-muted)]" />
          </button>
          <button
            type="button"
            disabled={disabled}
            onClick={() => onSelectQuestion('Who is the top scorer?')}
            className="inline-flex min-h-[34px] items-center justify-between gap-1 rounded-[8px] border border-[var(--border)] bg-[var(--surface-muted)] px-2.5 py-1.5 text-[11.5px] font-semibold text-[var(--text-primary)] hover:border-[var(--primary)] hover:text-[var(--primary)] disabled:opacity-50"
          >
            <span className="truncate">Top scorer</span>
            <ArrowUpRight size={12} aria-hidden="true" className="shrink-0 text-[var(--text-muted)]" />
          </button>
        </div>
      </div>

      <div className="surface-card p-4">
        <h3 className="text-[11.5px] font-bold tracking-[0.08em] text-[var(--text-muted)] uppercase">
          Explore Questions
        </h3>
        <div className="mt-2.5 space-y-1.5">
          {EXPLORE_CATEGORIES.map((cat) => {
            const isOpen = openCategory === cat.id;
            return (
              <div key={cat.id} className="rounded-[10px] border border-[var(--border)] bg-[var(--surface-muted)]">
                <button
                  type="button"
                  aria-expanded={isOpen}
                  onClick={() => setOpenCategory(isOpen ? '' : cat.id)}
                  className="flex w-full items-center justify-between px-3 py-2 text-left text-[12.5px] font-semibold text-[var(--text-primary)] hover:text-[var(--primary)]"
                >
                  <span>{cat.title}</span>
                  {isOpen ? (
                    <ChevronUp size={14} aria-hidden="true" className="text-[var(--text-muted)]" />
                  ) : (
                    <ChevronDown size={14} aria-hidden="true" className="text-[var(--text-muted)]" />
                  )}
                </button>
                {isOpen && (
                  <div className="space-y-1 border-t border-[var(--border)] px-2.5 py-2">
                    {cat.questions.map((q) => (
                      <button
                        key={q}
                        type="button"
                        disabled={disabled}
                        onClick={() => onSelectQuestion(q)}
                        className="flex w-full items-center justify-between gap-2 rounded-[6px] px-2 py-1.5 text-left text-[12px] text-[var(--text-secondary)] hover:bg-[var(--surface-hover)] hover:text-[var(--primary)] disabled:opacity-50"
                      >
                        <span className="truncate">{q}</span>
                        <ArrowUpRight size={12} aria-hidden="true" className="shrink-0 text-[var(--text-muted)]" />
                      </button>
                    ))}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>
    </aside>
  );
}
