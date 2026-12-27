import { Link } from 'react-router-dom';
import { Award } from 'lucide-react';
import { useAuth } from '../../hooks/useAuth';
import type { PersonalLeaderboardStats } from '../../types/predictions';
import { Skeleton } from '../common/Skeleton';

export interface PredictionStatsProps {
  readonly stats: PersonalLeaderboardStats | null;
  readonly loading: boolean;
}

export function PredictionStats({ stats, loading }: PredictionStatsProps) {
  const { isAuthenticated, status: authStatus } = useAuth();

  if (authStatus === 'restoring' || (isAuthenticated && loading && !stats)) {
    return (
      <section aria-label="Personal prediction statistics" className="surface-card p-4 sm:p-5">
        <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
          <Skeleton className="h-12 w-full" />
          <Skeleton className="h-12 w-full" />
          <Skeleton className="h-12 w-full" />
          <Skeleton className="h-12 w-full" />
        </div>
      </section>
    );
  }

  if (!isAuthenticated) return null;

  if (!stats) {
    return (
      <p role="status" className="surface-card px-4 py-3 text-sm text-[var(--text-secondary)]">
        Prediction stats are temporarily unavailable.
      </p>
    );
  }

  const points = stats?.points ?? 0;
  const exact = stats?.exactPredictions ?? 0;
  const settled = stats?.settledPredictions ?? 0;
  const accuracy =
    stats?.accuracy !== null && stats?.accuracy !== undefined
      ? `${Number(stats.accuracy.toFixed(1))}%`
      : '—';
  const rank =
    stats?.rank !== null && stats?.rank !== undefined ? `#${stats.rank}` : 'Unranked';

  return (
    <section
      aria-label="Personal prediction statistics"
      className="surface-card overflow-hidden"
    >
      <div className="flex items-center justify-between gap-2 border-b border-[var(--border)] bg-[var(--surface-muted)]/60 px-4 py-2 sm:px-5">
        <span className="text-[11.5px] font-bold uppercase tracking-[0.08em] text-[var(--text-muted)]">
          Your match progress
        </span>
        <Link
          to="/account"
          className="inline-flex items-center gap-1 text-[12px] font-semibold text-[var(--primary)] hover:underline"
        >
          <Award size={13} aria-hidden="true" />
          Streaks &amp; achievements →
        </Link>
      </div>
      <div className="grid grid-cols-2 gap-px bg-[var(--border)] sm:grid-cols-4 [&>div]:bg-[var(--surface)]">
        <div className="px-4 py-3.5 sm:px-5">
          <p className="font-display text-[28px] font-bold leading-none text-[var(--text-primary)] tabular-nums sm:text-[32px]">
            {points}
            <span className="ml-1 font-sans text-[12px] font-semibold text-[var(--text-muted)]">
              pts
            </span>
          </p>
          <p className="mt-1 text-[12px] font-medium text-[var(--text-secondary)]">
            Total points
          </p>
        </div>

        <div className="px-4 py-3.5 sm:px-5">
          <p className="font-display text-[28px] font-bold leading-none text-[var(--text-primary)] tabular-nums sm:text-[32px]">
            {exact}
            <span className="font-sans text-[14px] font-semibold text-[var(--text-muted)]">
              /{settled}
            </span>
          </p>
          <p className="mt-1 text-[12px] font-medium text-[var(--text-secondary)]">
            Exact picks
          </p>
        </div>

        <div className="px-4 py-3.5 sm:px-5">
          <p className="font-display text-[28px] font-bold leading-none text-[var(--text-primary)] tabular-nums sm:text-[32px]">
            {accuracy}
          </p>
          <p className="mt-1 text-[12px] font-medium text-[var(--text-secondary)]">Accuracy</p>
        </div>

        <div className="px-4 py-3.5 sm:px-5">
          <p className="font-display text-[28px] font-bold leading-none text-[var(--text-primary)] tabular-nums sm:text-[32px]">
            {rank}
          </p>
          <p className="mt-1 text-[12px] font-medium text-[var(--text-secondary)]">Match rank</p>
        </div>
      </div>
    </section>
  );
}
