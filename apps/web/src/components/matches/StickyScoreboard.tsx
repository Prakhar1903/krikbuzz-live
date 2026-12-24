import { ArrowUp } from 'lucide-react';
import type { MatchStatus } from '@krikbuzz/shared';
import type { ConnectionStatus as ConnectionStatusType } from '../../types/liveMatch';
import { getTeamAbbreviation } from '../../utils/format';
import { formatRate } from '../../utils/scoreFormat';
import { LiveMomentCue } from './LiveMomentCue';
import type { LiveDeliveryMoment } from '../../utils/liveDeliveryMoment';

export interface StickyScoreboardProps {
  readonly visible: boolean;
  readonly matchStatus: MatchStatus;
  readonly connectionStatus: ConnectionStatusType;
  readonly battingTeam: string;
  readonly runs: number | null;
  readonly wickets: number | null;
  readonly overs: string | null;
  readonly currentRunRate: number | null;
  readonly situationText: string;
  readonly moment: LiveDeliveryMoment | null;
  readonly onReturnToTop: () => void;
}

export function StickyScoreboard({
  visible,
  matchStatus,
  connectionStatus,
  battingTeam,
  runs,
  wickets,
  overs,
  currentRunRate,
  situationText,
  moment,
  onReturnToTop,
}: StickyScoreboardProps) {
  if (!visible) return null;

  const abbr = getTeamAbbreviation(battingTeam);
  const isDisconnected =
    connectionStatus === 'offline' ||
    connectionStatus === 'reconnecting' ||
    connectionStatus === 'unavailable';

  const dotClass = isDisconnected
    ? 'bg-amber-400'
    : matchStatus === 'live'
      ? 'bg-[var(--live)] animate-pulse'
      : 'bg-slate-400';

  return (
    <div
      role="region"
      aria-label="Sticky match summary"
      className="kb-sticky-enter fixed inset-x-0 top-[var(--header-height)] z-30 border-b border-[var(--border)] bg-[var(--surface)] shadow-[var(--shadow-sm)]"
    >
      <div className="container-shell flex items-center justify-between gap-3 py-2">
        <div className="flex min-w-0 items-center gap-2.5 sm:gap-4">
          <span className="inline-flex shrink-0 items-center gap-1.5 text-[11px] font-bold tracking-[0.08em] text-[var(--text-primary)] uppercase">
            <span aria-hidden="true" className={`h-2 w-2 rounded-full ${dotClass}`} />
            <span>
              {isDisconnected
                ? connectionStatus === 'offline'
                  ? 'OFFLINE'
                  : 'SYNC'
                : matchStatus.toUpperCase()}
            </span>
          </span>

          <span className="font-display text-[17px] font-bold tracking-[0.02em] text-[var(--text-primary)] tabular-nums sm:text-[19px]">
            {abbr}{' '}
            {runs !== null && wickets !== null ? `${runs}/${wickets}` : '—'}
            {overs ? (
              <span className="ml-1.5 text-[14px] font-medium text-[var(--text-secondary)]">
                ({overs})
              </span>
            ) : null}
          </span>

          <LiveMomentCue key={moment?.id} moment={moment} compact />

          <span className="hidden truncate text-[13px] font-medium text-[var(--text-secondary)] sm:inline">
            {situationText}
          </span>

          {currentRunRate !== null && (
            <span className="hidden text-[12.5px] font-semibold text-[var(--text-muted)] tabular-nums md:inline">
              CRR {formatRate(currentRunRate)}
            </span>
          )}
        </div>

        <button
          type="button"
          onClick={onReturnToTop}
          aria-label="Return to main scoreboard"
          className="inline-flex shrink-0 items-center gap-1 rounded-[8px] border border-[var(--border)] bg-[var(--surface-muted)] px-2.5 py-1.5 text-[12px] font-semibold text-[var(--text-primary)] transition-colors hover:bg-[var(--surface-hover)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
        >
          <span className="hidden sm:inline">Top</span>
          <ArrowUp size={14} aria-hidden="true" />
        </button>
      </div>
    </div>
  );
}
