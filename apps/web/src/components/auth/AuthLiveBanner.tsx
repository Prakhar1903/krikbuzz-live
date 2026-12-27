import type { AuthLiveScoreState } from '../../hooks/useAuthLiveScore';
import type { CurrentOverDelivery } from '../../types/liveMatch';
import { getTeamAbbreviation, getTeamFlagPath } from '../../utils/format';

function ballBadge(ball: CurrentOverDelivery): { label: string; tone: string } {
  if (ball.isWicket) {
    return { label: 'W', tone: 'bg-rose-500/25 text-rose-200 border-rose-400/55' };
  }
  if (ball.boundary === 6) {
    return { label: '6', tone: 'bg-[#c5f64a]/22 text-[#c5f64a] border-[#c5f64a]/55' };
  }
  if (ball.boundary === 4) {
    return { label: '4', tone: 'bg-sky-500/25 text-sky-200 border-sky-400/55' };
  }
  if (!ball.isLegal) {
    return {
      label: ball.extrasType === 'wide' ? 'Wd' : 'Nb',
      tone: 'bg-amber-500/20 text-amber-200 border-amber-400/45',
    };
  }
  if (ball.totalRuns === 0) {
    return { label: '•', tone: 'bg-white/6 text-slate-300 border-white/18' };
  }
  return { label: String(ball.totalRuns), tone: 'bg-white/12 text-white border-white/25' };
}

function SmallFlag({ team, size = 'md' }: { team: string; size?: 'sm' | 'md' }) {
  const path = getTeamFlagPath(team);
  const abbr = getTeamAbbreviation(team);
  const dims = size === 'sm' ? 'h-[18px] w-[26px]' : 'h-6 w-8';
  if (!path) {
    return (
      <span
        className={`inline-flex ${dims} items-center justify-center rounded bg-white/10 text-[10px] font-bold text-white`}
      >
        {abbr}
      </span>
    );
  }
  return (
    <img
      src={path}
      alt=""
      aria-hidden="true"
      width={size === 'sm' ? 26 : 32}
      height={size === 'sm' ? 18 : 24}
      className={`${dims} shrink-0 rounded-[4px] border border-white/25 object-cover shadow-xs`}
    />
  );
}

export function AuthLiveBanner({
  live,
  variant,
}: {
  live: AuthLiveScoreState;
  variant: 'desktop' | 'mobile';
}) {
  const battingAbbr = getTeamAbbreviation(live.battingTeam);
  const bowlingAbbr = getTeamAbbreviation(live.bowlingTeam);
  const hasScore = live.runs !== null && live.wickets !== null;

  if (variant === 'mobile') {
    return (
      <div
        aria-label="Live match score"
        className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-white/16 bg-[#040d1e]/78 px-3 py-2 text-white shadow-[0_12px_28px_-12px_rgba(0,0,0,0.68)] backdrop-blur-md"
      >
        <div className="flex min-w-0 items-center gap-2">
          <SmallFlag team={live.battingTeam} size="sm" />
          <div className="min-w-0">
            <div className="flex items-baseline gap-1.5">
              <span className="font-display text-[17px] font-extrabold tracking-wide uppercase">
                {battingAbbr}
              </span>
              {hasScore ? (
                <>
                  <strong className="font-display text-[19px] font-extrabold tabular-nums text-white">
                    {live.runs}/{live.wickets}
                  </strong>
                  <span className="text-[11px] font-medium text-slate-300 tabular-nums">
                    ({live.overs} ov)
                  </span>
                </>
              ) : (
                <span className="text-xs text-slate-300">
                  vs {bowlingAbbr} · Match Centre
                </span>
              )}
            </div>
            {live.completedInnings && (
              <p className="truncate text-[10.5px] text-slate-300 tabular-nums">
                {getTeamAbbreviation(live.completedInnings.team)} {live.completedInnings.runs}/
                {live.completedInnings.wickets}
                {live.target !== null ? ` · Target ${live.target}` : ''}
              </p>
            )}
          </div>
        </div>

        <div className="flex items-center gap-1.5">
          {live.recentBalls.slice(-4).map((ball) => {
            const b = ballBadge(ball);
            return (
              <span
                key={ball.key}
                className={`inline-flex h-6 min-w-6 items-center justify-center rounded-full border px-1 text-[10.5px] font-bold tabular-nums ${b.tone}`}
              >
                {b.label}
              </span>
            );
          })}
          {live.highlight ? (
            <span
              role="status"
              aria-live="polite"
              className="rounded-full bg-[#c5f64a] px-2 py-0.5 text-[10px] font-extrabold uppercase tracking-wider text-[#050d20]"
            >
              {live.highlight.label}
            </span>
          ) : (
            <span className="inline-flex items-center gap-1 rounded-full bg-white/10 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-[#c5f64a]">
              <span className="size-1.5 rounded-full bg-[#c5f64a]" aria-hidden="true" />
              {live.connected ? 'Live' : 'T20'}
            </span>
          )}
        </div>
      </div>
    );
  }

  // Desktop broadcast scoreboard strip
  return (
    <div
      aria-label="Live match broadcast summary"
      className="relative max-w-[540px] overflow-hidden rounded-2xl border border-white/15 bg-[#050e22]/78 px-5 py-4 text-white shadow-[0_24px_48px_-18px_rgba(0,0,0,0.78)] backdrop-blur-md"
    >
      <div className="flex items-center justify-between gap-3 border-b border-white/10 pb-2.5">
        <div className="flex items-center gap-2 text-[11px] font-bold uppercase tracking-[0.14em] text-slate-300">
          <span
            aria-hidden="true"
            className={`size-2 rounded-full ${live.connected ? 'bg-[#c5f64a]' : 'bg-sky-400'}`}
          />
          <span>{live.connected ? 'Live Feed · T20 International' : 'Match Centre · T20'}</span>
        </div>

        {live.highlight ? (
          <span
            role="status"
            aria-live="polite"
            className={`kb-live-moment kb-live-moment--compact ${
              live.highlight.kind === 'six'
                ? 'kb-live-moment--six'
                : live.highlight.kind === 'four'
                  ? 'kb-live-moment--four'
                  : 'kb-live-moment--wicket'
            }`}
          >
            <span className="kb-live-moment__label">{live.highlight.label}</span>
          </span>
        ) : live.target !== null ? (
          <span className="rounded-full border border-white/15 bg-white/6 px-2.5 py-0.5 text-[11px] font-semibold text-slate-200 tabular-nums">
            Target {live.target}
          </span>
        ) : null}
      </div>

      <div className="mt-3.5 flex items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <SmallFlag team={live.battingTeam} />
          <div>
            <div className="flex items-center gap-2">
              <span className="font-display text-[22px] font-extrabold tracking-wide uppercase">
                {live.battingTeam}
              </span>
              <span className="rounded border border-[#c5f64a]/35 bg-[#c5f64a]/15 px-1.5 py-0.5 text-[9.5px] font-bold uppercase tracking-wider text-[#c5f64a]">
                Batting
              </span>
            </div>
            {hasScore ? (
              <div className="mt-0.5 flex items-baseline gap-2">
                <span className="font-display text-[34px] leading-none font-extrabold tabular-nums text-white">
                  {live.runs}/{live.wickets}
                </span>
                <span className="text-[13px] font-medium text-slate-300 tabular-nums">
                  {live.overs} overs
                </span>
              </div>
            ) : (
              <p className="mt-1 text-xs text-slate-300">
                {live.unavailable ? 'Sign in or enter as guest for live ball feed' : 'Syncing live score…'}
              </p>
            )}
          </div>
        </div>

        <div className="text-right">
          <div className="inline-flex items-center gap-2">
            <span className="font-display text-[17px] font-bold tracking-wide text-slate-200 uppercase">
              {live.bowlingTeam}
            </span>
            <SmallFlag team={live.bowlingTeam} />
          </div>
          <p className="mt-1 text-[12px] text-slate-300 tabular-nums">
            {live.completedInnings
              ? `${live.completedInnings.runs}/${live.completedInnings.wickets} (${live.completedInnings.overs} ov)`
              : 'Bowling'}
          </p>
        </div>
      </div>

      {live.recentBalls.length > 0 && (
        <div className="mt-3.5 flex items-center justify-between gap-2 border-t border-white/10 pt-2.5">
          <span className="text-[11px] font-semibold uppercase tracking-[0.12em] text-slate-400">
            Recent balls
          </span>
          <div className="flex items-center gap-1.5">
            {live.recentBalls.map((ball) => {
              const b = ballBadge(ball);
              return (
                <span
                  key={ball.key}
                  className={`kb-delivery-enter inline-flex h-7 min-w-7 items-center justify-center rounded-full border px-1.5 text-[11.5px] font-bold tabular-nums ${b.tone}`}
                >
                  {b.label}
                </span>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
