import { Check, History } from 'lucide-react';
import { useAuth } from '../../hooks/useAuth';
import type { PublicPrediction } from '../../types/predictions';
import { formatPredictionBucket } from '../../utils/predictionHelpers';

export interface PredictionHistoryProps {
  readonly recentResults: readonly PublicPrediction[];
  readonly currentCycleNumber: number | null;
}

export function PredictionHistory({
  recentResults,
  currentCycleNumber,
}: PredictionHistoryProps) {
  const { isAuthenticated } = useAuth();
  const items = recentResults.slice(0, 5);

  return (
    <section
      aria-labelledby="recent-results-heading"
      className="surface-card p-4 sm:p-5"
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 text-[11.5px] font-bold tracking-[0.07em] text-[var(--text-secondary)] uppercase">
          <History size={13.5} aria-hidden="true" className="text-[var(--primary)]" />
          <h2 id="recent-results-heading">Recent Results</h2>
        </div>
        {items.length > 0 && (
          <span className="text-[11.5px] font-medium text-[var(--text-muted)] tabular-nums">
            Latest {items.length}
          </span>
        )}
      </div>

      {!isAuthenticated ? (
        <div className="mt-4 rounded-[10px] border border-dashed border-[var(--border-strong)] bg-[var(--surface-muted)] px-4 py-5 text-center">
          <p className="text-[13.5px] font-semibold text-[var(--text-primary)]">
            Sign in to track your picks
          </p>
          <p className="mt-1 text-[12.5px] text-[var(--text-secondary)]">
            Your settled overs and awarded points will appear here.
          </p>
        </div>
      ) : items.length === 0 ? (
        <div className="mt-4 rounded-[10px] border border-dashed border-[var(--border-strong)] bg-[var(--surface-muted)] px-4 py-5 text-center">
          <p className="text-[13.5px] font-semibold text-[var(--text-primary)]">No results yet</p>
          <p className="mt-1 text-[12.5px] text-[var(--text-secondary)]">
            Your first result will appear when a predicted over ends.
          </p>
        </div>
      ) : (
        <ul className="mt-3 divide-y divide-[var(--border)]">
          {items.map((item) => {
            const isVoid = item.status === 'void';
            const pts = item.pointsAwarded;
            const isExact = !isVoid && pts === 10;
            const isAdjacent = !isVoid && pts === 3;
            const showCycle =
              currentCycleNumber !== null && item.cycleNumber !== currentCycleNumber;

            return (
              <li
                key={item.id}
                className="flex items-center justify-between gap-3 py-2.5 first:pt-1 last:pb-0"
              >
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                    <span className="text-[13.5px] font-semibold text-[var(--text-primary)] tabular-nums">
                      Over {item.displayOver}
                    </span>
                    <span className="text-[12px] text-[var(--text-muted)]">
                      {item.innings === 1 ? '1st inn' : '2nd inn'}
                      {showCycle ? ` · Match #${item.cycleNumber}` : ''}
                    </span>
                  </div>
                  <p className="mt-0.5 text-[12.5px] text-[var(--text-secondary)] tabular-nums">
                    Pick {formatPredictionBucket(item.bucket)}
                    {isVoid
                      ? ' · Over incomplete or unplayed'
                      : item.actualRuns !== null
                        ? ` · Actual ${item.actualRuns} ${item.actualRuns === 1 ? 'run' : 'runs'}`
                        : ''}
                  </p>
                </div>

                <div className="shrink-0 text-right">
                  {isVoid ? (
                    <span className="inline-flex items-center rounded-[7px] border border-dashed border-[var(--border-strong)] px-2 py-0.5 text-[11.5px] font-semibold text-[var(--text-muted)]">
                      Void
                    </span>
                  ) : isExact ? (
                    <span className="inline-flex items-center gap-1 rounded-[7px] border border-[#9ed126] bg-[var(--accent)] px-2 py-0.5 text-[12px] font-bold text-[#050d20] tabular-nums">
                      <Check size={11} strokeWidth={3} aria-hidden="true" />
                      +10
                    </span>
                  ) : isAdjacent ? (
                    <span className="inline-flex items-center rounded-[7px] border border-[var(--border-strong)] bg-[var(--primary-soft)] px-2 py-0.5 text-[12px] font-bold text-[var(--primary)] tabular-nums">
                      +3 Close
                    </span>
                  ) : (
                    <span className="inline-flex items-center rounded-[7px] bg-[var(--surface-muted)] px-2 py-0.5 text-[12px] font-semibold text-[var(--text-muted)] tabular-nums">
                      {pts !== null ? `${pts} pts` : '—'}
                    </span>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
