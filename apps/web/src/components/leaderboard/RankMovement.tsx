import { ArrowDown, ArrowUp } from 'lucide-react';

export interface RankMovementProps {
  readonly delta: number;
  readonly compact?: boolean;
}

export function RankMovement({ delta, compact = false }: RankMovementProps) {
  if (delta === 0) return null;

  const isUp = delta > 0;
  const abs = Math.abs(delta);
  const label = isUp
    ? `Up ${abs} ${abs === 1 ? 'position' : 'positions'}`
    : `Down ${abs} ${abs === 1 ? 'position' : 'positions'}`;

  return (
    <span
      className={`kb-pred-reveal inline-flex items-center gap-0.5 rounded px-1 py-0.5 text-[11px] font-bold tabular-nums ${
        isUp
          ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
          : 'bg-rose-500/15 text-rose-600 dark:text-rose-400'
      }`}
      aria-label={label}
      title={label}
    >
      {isUp ? (
        <ArrowUp size={compact ? 10 : 11} strokeWidth={2.75} aria-hidden="true" />
      ) : (
        <ArrowDown size={compact ? 10 : 11} strokeWidth={2.75} aria-hidden="true" />
      )}
      <span>{abs}</span>
    </span>
  );
}
