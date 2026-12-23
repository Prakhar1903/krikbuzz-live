import { ArrowRight, Trophy } from 'lucide-react';
import type { ConnectionStatus } from '../../types/liveMatch';
import type { LeaderboardEntry } from '../../types/predictions';
import { Skeleton } from '../common/Skeleton';
import { FanAvatar } from './FanAvatar';

export interface LeaderboardPreviewProps {
  readonly entries: readonly LeaderboardEntry[];
  readonly totalParticipants: number;
  readonly loading: boolean;
  readonly stale: boolean;
  readonly error: string | null;
  readonly onRetry: () => void;
  readonly connectionStatus: ConnectionStatus;
  readonly onViewStandings: () => void;
  readonly onGoToPredictions: () => void;
}

export function LeaderboardPreview({
  entries,
  totalParticipants,
  loading,
  stale,
  error,
  onRetry,
  connectionStatus,
  onViewStandings,
  onGoToPredictions,
}: LeaderboardPreviewProps) {
  const topThree = entries.slice(0, 3);
  const isLive = connectionStatus === 'live' && !stale;

  if (loading && entries.length === 0) {
    return (
      <section aria-label="Leaderboard preview" className="surface-card p-4">
        <div className="flex items-center justify-between gap-2">
          <Skeleton className="h-4 w-28" />
          <Skeleton className="h-4 w-12" />
        </div>
        <div className="mt-3 space-y-2.5">
          <Skeleton className="h-9 w-full" />
          <Skeleton className="h-9 w-full" />
          <Skeleton className="h-9 w-full" />
        </div>
      </section>
    );
  }

  return (
    <section aria-labelledby="leaderboard-preview-heading" className="surface-card p-4">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 text-[11.5px] font-bold tracking-[0.07em] text-[var(--text-secondary)] uppercase">
          <Trophy size={13.5} aria-hidden="true" className="text-[var(--medal-gold-text)]" />
          <h2 id="leaderboard-preview-heading">Leaderboard</h2>
        </div>

        <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-[var(--text-muted)]">
          {isLive && (
            <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-[var(--success)]" />
          )}
          <span>{isLive ? 'Live' : totalParticipants > 0 ? `${totalParticipants} fans` : 'Standings'}</span>
        </span>
      </div>

      {error && (
        <p role="status" className="mt-3 text-sm text-[var(--text-secondary)]">
          {error}{' '}
          <button type="button" onClick={onRetry} className="font-semibold underline">Retry</button>
        </p>
      )}
      {topThree.length === 0 && !error ? (
        <div className="mt-3 rounded-[10px] border border-dashed border-[var(--border-strong)] bg-[var(--surface-muted)] px-3 py-3.5 text-center">
          <p className="text-[12.5px] font-semibold text-[var(--text-primary)]">
            Be the first on the board
          </p>
          <p className="mt-0.5 text-[11.5px] text-[var(--text-secondary)]">
            Predict an over to earn points.
          </p>
          <button
            type="button"
            onClick={onGoToPredictions}
            className="mt-2 inline-flex items-center gap-1 text-[12px] font-semibold text-[var(--primary)] hover:underline"
          >
            <span>Open Predictions</span>
            <ArrowRight size={12} aria-hidden="true" />
          </button>
        </div>
      ) : (
        <ul className="mt-3 divide-y divide-[var(--border)]">
          {topThree.map((entry) => (
            <li
              key={entry.userId}
              className={`flex items-center justify-between gap-2.5 py-2 first:pt-0.5 last:pb-0.5 ${
                entry.isMe ? 'font-semibold' : ''
              }`}
            >
              <div className="flex min-w-0 items-center gap-2">
                <span className="w-4 shrink-0 font-display text-[17px] font-bold leading-none text-[var(--text-secondary)] tabular-nums">
                  {entry.rank}
                </span>
                <FanAvatar userId={entry.userId} name={entry.name} size="xs" isMe={entry.isMe} />
                <span
                  title={entry.name}
                  className="truncate text-[13px] font-medium text-[var(--text-primary)]"
                >
                  {entry.name}
                </span>
                {entry.isMe && (
                  <span className="shrink-0 rounded bg-[var(--accent)] px-1 py-[1px] text-[9.5px] font-bold text-[#050d20] uppercase">
                    You
                  </span>
                )}
              </div>

              <span className="shrink-0 font-display text-[18px] font-bold leading-none text-[var(--text-primary)] tabular-nums">
                {entry.points}
              </span>
            </li>
          ))}
        </ul>
      )}

      <div className="mt-3 flex justify-end border-t border-[var(--border)] pt-2.5">
        <button
          type="button"
          onClick={onViewStandings}
          className="inline-flex items-center gap-1 text-[12.5px] font-semibold text-[var(--primary)] hover:underline"
        >
          <span>View standings</span>
          <ArrowRight size={13} aria-hidden="true" />
        </button>
      </div>
    </section>
  );
}
