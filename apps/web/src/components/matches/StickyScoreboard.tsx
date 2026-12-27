import { getDeliveryMarker } from '../../utils/deliveryFormat';
import type { PublicBall } from '../../types/liveMatch';
import { ArrowUp, Maximize2 } from 'lucide-react';
import type { MatchStatus } from '@krikbuzz/shared';
import type { ConnectionStatus as ConnectionStatusType } from '../../types/liveMatch';
import { getTeamAbbreviation } from '../../utils/format';
import { formatRate } from '../../utils/scoreFormat';
import { LiveMomentCue } from './LiveMomentCue';
import type { LiveDeliveryMoment } from '../../utils/liveDeliveryMoment';

export interface StickyScoreboardProps {
  readonly inline?: boolean;
  readonly opponent?: string;
  readonly deliveries?: readonly PublicBall[];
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
  inline,
  opponent,
  deliveries,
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
      aria-label={inline ? 'Compact scoreboard' : 'Sticky match summary'}
      className={
        inline
          ? 'kb-score-ribbon kb-inline-score'
          : 'kb-score-ribbon kb-sticky-enter fixed inset-x-0 top-[calc(61px+env(safe-area-inset-top,0px))] z-30 sm:top-[calc(65px+env(safe-area-inset-top,0px))]'
      }
    >
      <div className={inline ? 'kb-ribbon-inner px-3 sm:px-5' : 'kb-ribbon-inner container-shell'}>
        <div className="kb-ribbon-score">
          <span className="inline-flex items-center gap-1 text-[10px] font-bold tracking-wide">
            <span aria-hidden className={`size-2 rounded-full ${dotClass}`} />
            {isDisconnected
              ? connectionStatus === 'offline'
                ? 'OFFLINE'
                : 'SYNC'
              : matchStatus.toUpperCase()}
          </span>
          <strong>
            {abbr} {runs !== null && wickets !== null ? `${runs}/${wickets}` : '—'}
          </strong>
          {overs && <span>({overs})</span>}
          {opponent && <span className="kb-opponent">{opponent}</span>}
        </div>
        <div className="kb-ribbon-context">
          <span>{situationText}</span>
          {currentRunRate !== null && (
            <span className="hidden xl:inline">CRR {formatRate(currentRunRate)}</span>
          )}
        </div>
        <div className="kb-last-six" role="group" aria-label="Last six deliveries">
          <div className="hidden lg:flex">
            <LiveMomentCue key={moment?.id} moment={moment} compact />
          </div>
          {deliveries?.slice(-6).map((ball) => {
            const marker = getDeliveryMarker(ball);
            return (
              <span key={ball.seq} data-tone={marker.tone} title={marker.ariaLabel}>
                <span className="sr-only">{marker.ariaLabel}</span>
                <span aria-hidden>{marker.symbol}</span>
              </span>
            );
          })}
        </div>
        <button
          type="button"
          onClick={onReturnToTop}
          aria-label={inline ? 'Expand scoreboard' : 'Return to main scoreboard'}
        >
          {inline ? <Maximize2 size={16} aria-hidden /> : <ArrowUp size={16} aria-hidden />}
        </button>
      </div>
    </div>
  );
}
