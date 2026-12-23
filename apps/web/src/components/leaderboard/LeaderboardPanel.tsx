import { ArrowRight, Lock, RefreshCw, Trophy } from 'lucide-react';
import { Link } from 'react-router-dom';
import { useAuth } from '../../hooks/useAuth';
import type { UseLeaderboardResult } from '../../hooks/useLeaderboard';
import type { ConnectionStatus } from '../../types/liveMatch';
import { Button } from '../common/Button';
import { Skeleton } from '../common/Skeleton';
import { LeaderboardPagination } from './LeaderboardPagination';
import { LeaderboardPodium } from './LeaderboardPodium';
import { LeaderboardRules } from './LeaderboardRules';
import { LeaderboardTable } from './LeaderboardTable';
import { PersonalStanding } from './PersonalStanding';

export interface LeaderboardPanelProps {
  readonly leaderboard: UseLeaderboardResult;
  readonly connectionStatus: ConnectionStatus;
  readonly hasPendingPrediction: boolean;
  readonly onGoToPredictions: () => void;
}

function EmptyLeaderboardIllustration() {
  return (
    <svg
      viewBox="0 0 80 56"
      fill="none"
      aria-hidden="true"
      className="mx-auto h-12 w-[72px] text-[var(--primary)]"
    >
      <path
        d="M 10 48 C 26 36, 54 36, 70 48"
        stroke="currentColor"
        strokeOpacity="0.28"
        strokeWidth="1.5"
        strokeLinecap="round"
      />
      <line x1="33" y1="16" x2="33" y2="44" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
      <line x1="40" y1="16" x2="40" y2="44" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
      <line x1="47" y1="16" x2="47" y2="44" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
      <line x1="32" y1="16" x2="39" y2="16" stroke="var(--accent)" strokeWidth="2.4" strokeLinecap="round" />
      <line x1="41" y1="16" x2="48" y2="16" stroke="var(--accent)" strokeWidth="2.4" strokeLinecap="round" />
    </svg>
  );
}

export function LeaderboardPanel({
  leaderboard,
  connectionStatus,
  hasPendingPrediction,
  onGoToPredictions,
}: LeaderboardPanelProps) {
  const { isAuthenticated } = useAuth();
  const {
    data,
    entries,
    me,
    totalParticipants,
    pageSize,
    loading,
    refreshing,
    error,
    stale,
    deltasByUser,
    myRankDelta,
    myAnnouncement,
    setPage,
    retry,
  } = leaderboard;

  const isLiveConnected = connectionStatus === 'live' && !!data && !stale && !error;
  const offset = data?.pagination.offset ?? 0;
  const hasMore = data?.pagination.hasMore ?? false;

  return (
    <div className="space-y-4 sm:space-y-5">
      {/* Focused screen-reader announcement for personal rank changes only */}
      <div className="sr-only" aria-live="polite" aria-atomic="true">
        {myAnnouncement}
      </div>

      {/* Compact Leaderboard Header */}
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex flex-wrap items-center gap-2.5">
          <div className="flex items-center gap-2">
            <Trophy size={18} aria-hidden="true" className="text-[var(--medal-gold-text)]" />
            <h2 className="font-display text-[22px] font-bold tracking-[-0.015em] text-[var(--text-primary)] sm:text-[25px]">
              Leaderboard
            </h2>
          </div>

          {isLiveConnected ? (
            <span className="inline-flex items-center gap-1.5 rounded-full border border-[var(--success-border)] bg-[var(--success-soft)] px-2.5 py-0.5 text-[11px] font-semibold tracking-[0.03em] text-[var(--success)] uppercase">
              <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-[var(--success)]" />
              Live
            </span>
          ) : (
            <span className="inline-flex items-center rounded-full border border-[var(--border-strong)] bg-[var(--surface-muted)] px-2.5 py-0.5 text-[11px] font-semibold tracking-[0.03em] text-[var(--text-muted)] uppercase">
              {connectionStatus === 'offline' ? 'Offline' : stale ? 'Sync pending' : 'Standings'}
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-3 text-[12.5px] text-[var(--text-secondary)]">
          <span className="font-semibold tabular-nums">
            {totalParticipants} {totalParticipants === 1 ? 'participant' : 'participants'}
          </span>
          <span className="hidden text-[var(--text-muted)] sm:inline">·</span>
          <span className="hidden text-[var(--text-muted)] sm:inline">
            Points carry across demo matches
          </span>
        </div>
      </div>

      {/* Stale / refresh error banner while keeping confirmed standings visible */}
      {error && data && (
        <div
          role="status"
          className="flex flex-wrap items-center justify-between gap-2 rounded-[10px] border border-[var(--warning-border)] bg-[var(--warning-soft)] px-4 py-2.5 text-[13px] text-[var(--warning)]"
        >
          <span>{error} Showing last confirmed standings.</span>
          <button
            type="button"
            onClick={retry}
            className="inline-flex items-center gap-1 font-semibold underline underline-offset-2"
          >
            <RefreshCw size={13} aria-hidden="true" />
            <span>Retry</span>
          </button>
        </div>
      )}

      {/* Initial loading skeleton */}
      {loading && !data && (
        <div className="space-y-4" aria-label="Loading leaderboard">
          <div className="surface-card p-6">
            <div className="mx-auto grid max-w-[540px] grid-cols-3 items-end gap-4">
              <Skeleton className="h-32 w-full" />
              <Skeleton className="h-44 w-full" />
              <Skeleton className="h-28 w-full" />
            </div>
          </div>
          <Skeleton className="h-16 w-full" />
          <div className="surface-card space-y-3 p-4">
            <Skeleton className="h-11 w-full" />
            <Skeleton className="h-11 w-full" />
            <Skeleton className="h-11 w-full" />
            <Skeleton className="h-11 w-full" />
            <Skeleton className="h-11 w-full" />
          </div>
        </div>
      )}

      {/* Initial load error */}
      {error && !data && !loading && (
        <section className="surface-card p-6 text-center">
          <p className="text-[15px] font-semibold text-[var(--text-primary)]">{error}</p>
          <p className="mt-1 text-[13px] text-[var(--text-secondary)]">
            Check your connection and try loading the standings again.
          </p>
          <Button variant="secondary" size="sm" onClick={retry} className="mt-4">
            <RefreshCw size={14} aria-hidden="true" />
            <span>Retry</span>
          </Button>
        </section>
      )}

      {/* Empty leaderboard (0 participants) */}
      {data && totalParticipants === 0 && !error && (
        <>
          <section className="surface-card px-5 py-8 text-center sm:py-10">
            <EmptyLeaderboardIllustration />
            <h3 className="font-display mt-3 text-[24px] font-bold text-[var(--text-primary)]">
              Be the first on the board
            </h3>
            <p className="mx-auto mt-1 max-w-md text-[13.5px] text-[var(--text-secondary)]">
              {hasPendingPrediction ? 'Your first result is pending.' : 'Predict an over to earn your place when it ends.'}
            </p>
            <div className="mt-5 flex justify-center">
              {isAuthenticated ? (
                <Button variant="primary" size="md" onClick={onGoToPredictions}>
                  <span>{hasPendingPrediction ? 'View your prediction' : 'Make a prediction'}</span>
                  <ArrowRight size={15} aria-hidden="true" />
                </Button>
              ) : (
                <Link
                  to="/login?next=%2F%3Ftab%3Dleaderboard"
                  className="inline-flex min-h-[44px] items-center gap-2 rounded-[var(--radius-control)] bg-[var(--primary)] px-4 py-2.5 text-[14px] font-semibold text-[var(--primary-contrast)] transition-colors duration-150 hover:bg-[var(--primary-hover)]"
                >
                  <Lock size={15} aria-hidden="true" />
                  <span>Sign in to predict</span>
                </Link>
              )}
            </div>
          </section>
          <LeaderboardRules />
        </>
      )}

      {/* Populated leaderboard */}
      {data && totalParticipants > 0 && (
        <>
          {offset === 0 && (
            <LeaderboardPodium
              entries={entries}
              offset={offset}
              deltasByUser={deltasByUser}
            />
          )}

          <PersonalStanding
            me={me}
            rankDelta={myRankDelta}
            hasPendingPrediction={hasPendingPrediction}
            onGoToPredictions={onGoToPredictions}
          />

          <LeaderboardTable entries={entries} deltasByUser={deltasByUser} />

          <LeaderboardPagination
            limit={pageSize}
            offset={offset}
            rowCount={entries.length}
            totalParticipants={totalParticipants}
            hasMore={hasMore}
            loading={refreshing}
            onPageChange={setPage}
          />

          <LeaderboardRules />
        </>
      )}
    </div>
  );
}
