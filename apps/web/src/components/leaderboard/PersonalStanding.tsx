import { ArrowRight, LogIn } from 'lucide-react';
import { Link } from 'react-router-dom';
import { useAuth } from '../../hooks/useAuth';
import type { PersonalLeaderboardStats } from '../../types/predictions';
import { formatAccuracy } from '../../utils/leaderboardHelpers';
import { FanAvatar } from './FanAvatar';
import { RankMovement } from './RankMovement';

export interface PersonalStandingProps {
  readonly me: PersonalLeaderboardStats | null;
  readonly rankDelta: number | null;
  readonly hasPendingPrediction: boolean;
  readonly onGoToPredictions: () => void;
}

export function PersonalStanding({
  me,
  rankDelta,
  hasPendingPrediction,
  onGoToPredictions,
}: PersonalStandingProps) {
  const { user, isAuthenticated, status: authStatus } = useAuth();

  if (authStatus === 'restoring') {
    return null;
  }

  if (!isAuthenticated || !user) {
    return (
      <section
        aria-label="Join the standings"
        className="surface-card flex flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-5"
      >
        <p className="text-[13px] text-[var(--text-secondary)]">
          Sign in to lock in over predictions and climb the live standings.
        </p>
        <Link
          to="/login?next=%2F%3Ftab%3Dleaderboard"
          className="inline-flex min-h-[38px] shrink-0 items-center gap-1.5 rounded-[var(--radius-control)] bg-[var(--primary)] px-3.5 py-1.5 text-[13px] font-semibold text-[var(--primary-contrast)] transition-colors duration-150 hover:bg-[var(--primary-hover)]"
        >
          <LogIn size={14} aria-hidden="true" />
          <span>Sign in to predict</span>
        </Link>
      </section>
    );
  }

  // Authenticated but unranked (zero settled predictions)
  if (!me || me.rank === null) {
    return (
      <section
        aria-label="Your standing"
        className="surface-card border-l-[3px] border-l-[var(--accent)] px-4 py-3.5 sm:px-5"
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex min-w-0 items-center gap-3">
            <FanAvatar userId={user.id} name={user.name} size="sm" isMe />
            <div className="min-w-0">
              <p className="text-[11.5px] font-bold tracking-[0.06em] text-[var(--text-muted)] uppercase">
                Your position
              </p>
              <p className="text-[14px] font-semibold text-[var(--text-primary)]">
                You&apos;re unranked
              </p>
              <p className="text-[12.5px] text-[var(--text-secondary)]">
                {hasPendingPrediction
                  ? 'Your first result is pending.'
                  : 'Complete your first predicted over to enter the standings.'}
              </p>
            </div>
          </div>

          {!hasPendingPrediction && (
            <button
              type="button"
              onClick={onGoToPredictions}
              className="inline-flex min-h-[40px] shrink-0 items-center gap-1.5 rounded-[var(--radius-control)] bg-[var(--primary)] px-3.5 py-2 text-[13px] font-semibold text-[var(--primary-contrast)] transition-colors duration-150 hover:bg-[var(--primary-hover)]"
            >
              <span>Predict now</span>
              <ArrowRight size={14} aria-hidden="true" />
            </button>
          )}
        </div>
      </section>
    );
  }

  return (
    <section
      aria-label="Your standing"
      className="surface-card border-l-[3px] border-l-[var(--accent)] bg-[var(--surface)] px-4 py-3.5 sm:px-5"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-3">
          <div className="flex items-center gap-1.5">
            <span className="font-display text-[26px] font-bold leading-none text-[var(--text-primary)] tabular-nums sm:text-[30px]">
              #{me.rank}
            </span>
            {rankDelta !== null && rankDelta !== 0 && <RankMovement delta={rankDelta} />}
          </div>

          <FanAvatar userId={user.id} name={user.name} size="sm" isMe />

          <div className="min-w-0">
            <p className="text-[11px] font-bold tracking-[0.06em] text-[var(--text-muted)] uppercase">
              Your position
            </p>
            <p title={user.name} className="truncate text-[14.5px] font-semibold text-[var(--text-primary)]">
              {user.name}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-4 sm:gap-6">
          <div>
            <p className="font-display text-[22px] font-bold leading-none text-[var(--text-primary)] tabular-nums sm:text-[24px]">
              {me.points}
              <span className="ml-1 font-sans text-[11.5px] font-semibold text-[var(--text-muted)]">
                pts
              </span>
            </p>
            <p className="mt-0.5 text-[11.5px] text-[var(--text-muted)]">Points</p>
          </div>

          <div>
            <p className="font-display text-[22px] font-bold leading-none text-[var(--text-primary)] tabular-nums sm:text-[24px]">
              {formatAccuracy(me.accuracy)}
            </p>
            <p className="mt-0.5 text-[11.5px] text-[var(--text-muted)]">Accuracy</p>
          </div>

          <div className="hidden sm:block">
            <p className="font-display text-[22px] font-bold leading-none text-[var(--text-primary)] tabular-nums sm:text-[24px]">
              {me.exactPredictions}/{me.settledPredictions}
            </p>
            <p className="mt-0.5 text-[11.5px] text-[var(--text-muted)]">Exact</p>
          </div>
        </div>
      </div>
    </section>
  );
}
