import type { OverProgressInfo } from '../../utils/predictionHelpers';

export interface OverProgressProps {
  readonly progress: OverProgressInfo;
  readonly compact?: boolean;
}

const TOTAL_SLOTS = 6;

export function OverProgress({ progress, compact = false }: OverProgressProps) {
  const { currentDisplayOver, legalBalls, illegalDeliveries, statusText } = progress;

  return (
    <div className="space-y-1.5">
      <div className="flex flex-wrap items-center justify-between gap-2 text-[12px]">
        <div className="flex items-center gap-2">
          <span className="font-semibold text-[var(--text-secondary)] tabular-nums">
            {currentDisplayOver !== null ? `Over ${currentDisplayOver}` : 'Pre-over'}
          </span>
          <div
            className="flex items-center gap-1.5"
            aria-label={
              currentDisplayOver !== null
                ? `Over ${currentDisplayOver}: ${legalBalls} of 6 legal balls bowled`
                : `${legalBalls} of 6 legal balls bowled`
            }
          >
            {Array.from({ length: TOTAL_SLOTS }).map((_, idx) => {
              const filled = idx < legalBalls;
              return (
                <span
                  key={idx}
                  aria-hidden="true"
                  className={`inline-block h-2.5 w-2.5 rounded-full transition-colors duration-200 ${
                    filled
                      ? 'bg-[var(--primary)] shadow-[0_0_0_1px_rgba(21,94,239,0.2)]'
                      : 'border border-[var(--border-strong)] bg-transparent'
                  }`}
                />
              );
            })}
          </div>
          {illegalDeliveries > 0 && (
            <span className="rounded bg-[var(--warning-soft)] px-1.5 py-0.5 text-[10.5px] font-semibold text-[var(--warning)] tabular-nums">
              +{illegalDeliveries} ext
            </span>
          )}
        </div>
        {!compact && (
          <span className="text-[11.5px] font-medium text-[var(--text-muted)] tabular-nums">
            {legalBalls} of 6 legal balls
          </span>
        )}
      </div>

      <p className="text-[12px] text-[var(--text-muted)]">{statusText}</p>
    </div>
  );
}
