import type { ConnectionStatus, PublicBall } from '../../../types/liveMatch';
import type { CelebrationEvent } from './deliveryAction';
import type { StadiumLiveState } from './useStadiumLiveState';

const CELEBRATION_STYLES: Record<CelebrationEvent, { bg: string; label: string }> = {
  FOUR: { bg: 'bg-sky-500 text-slate-950 border-sky-300', label: 'FOUR! Boundary' },
  SIX: { bg: 'bg-[#c6fa48] text-[#061529] border-lime-200', label: 'SIX! Maximum' },
  WICKET: { bg: 'bg-red-600 text-white border-red-300', label: 'WICKET! Out' },
};

export function ScoreboardOverlay({
  live,
  status,
  replayBall = null,
  replayRate = 1,
  celebration = null,
  reducedMotion = false,
}: {
  live: StadiumLiveState;
  status: ConnectionStatus;
  replayBall?: PublicBall | null;
  replayRate?: 0.5 | 1;
  celebration?: CelebrationEvent | null;
  reducedMotion?: boolean;
}) {
  const activeCelebration = celebration ? CELEBRATION_STYLES[celebration] : null;
  return (
    <div className="pointer-events-none absolute inset-x-0 top-0 flex justify-between items-start p-3 sm:p-5 text-white bg-gradient-to-b from-[#050e22aa] to-transparent pb-8">
      <div className="flex flex-col gap-1.5">
        <div className="flex items-center gap-2 rounded-lg bg-[#04122aea] px-3 py-2 border-l-[3px] border-[#c2fa44] shadow-lg">
          <span className="font-display font-bold text-xl">
            {live.battingTeam?.slice(0, 3).toUpperCase()}
          </span>
          <strong className="font-display text-2xl tabular-nums">
            {live.runs ?? '–'}/{live.wickets ?? '–'}
          </strong>
          <span className="text-xs text-slate-300">{live.overs ?? '–'} ov</span>
        </div>
        {activeCelebration && (
          <div
            role="status"
            aria-live="polite"
            className={`inline-flex items-center gap-1.5 self-start rounded-md border px-2.5 py-1 text-xs font-extrabold uppercase tracking-wider shadow-lg ${activeCelebration.bg} ${reducedMotion ? '' : 'animate-fade-in'}`}
          >
            {activeCelebration.label}
          </div>
        )}
      </div>
      <div className="flex flex-col items-end gap-1">
        {replayBall ? (
          <span className="bg-amber-500/90 text-slate-950 rounded-full px-3 py-1.5 text-[10px] font-bold uppercase tracking-widest shadow">
            ● Replay · {replayBall.label}
            {replayRate === 0.5 ? ' · 0.5×' : ''}
          </span>
        ) : (
          <span className="bg-[#061029cc] rounded-full px-3 py-1.5 text-[10px] font-bold uppercase tracking-widest">
            {status === 'live' ? '● Live' : status}
          </span>
        )}
        <span className="bg-[#061029b3] rounded-full px-2.5 py-0.5 text-[10px] font-medium text-slate-300">
          Simulated 3D view
        </span>
      </div>
    </div>
  );
}
