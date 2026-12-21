import type { PublicMatch } from '@krikbuzz/shared';
import { MapPin } from 'lucide-react';
import { MatchStatus } from './MatchStatus';
import { TeamDisplay } from './TeamDisplay';

/**
 * Reserved shape for Day 2 live delivery data.
 * Nothing is rendered until real score data comes from the backend.
 */
export interface LiveScoreData {
  innings?: number;
  battingTeam?: string;
  runs: number;
  wickets: number;
  overs: string;
  currentRunRate?: string;
  requiredRunRate?: string;
  target?: number;
}

export interface MatchScoreboardProps {
  match: PublicMatch;
  liveScore?: LiveScoreData | null;
}

export function MatchScoreboard({ match, liveScore = null }: MatchScoreboardProps) {
  const statusSubtitle =
    match.status === 'live'
      ? liveScore
        ? `${liveScore.battingTeam ?? match.teamA} batting`
        : 'Score unavailable — awaiting live feed'
      : match.status === 'completed'
        ? 'Match complete'
        : 'Awaiting the first delivery';

  return (
    <section
      aria-label={`${match.teamA} versus ${match.teamB} scoreboard`}
      className="scoreboard-shell relative min-h-[214px] sm:min-h-[252px] lg:min-h-[268px]"
    >
      {/* Photorealistic floodlit stadium backdrop */}
      <picture className="pointer-events-none absolute inset-0 block h-full w-full">
        <source media="(max-width: 640px)" srcSet="/images/stadium-floodlights-sm.webp" />
        <img
          src="/images/stadium-floodlights.webp"
          alt=""
          aria-hidden="true"
          width={1344}
          height={516}
          fetchPriority="high"
          className="h-full w-full object-cover object-[center_44%] opacity-95"
        />
      </picture>

      {/* Readability gradient overlay */}
      <div aria-hidden="true" className="scoreboard-overlay pointer-events-none absolute inset-0" />

      {/* Subtle cricket-seam recurring motif */}
      <svg
        aria-hidden="true"
        viewBox="0 0 1200 320"
        fill="none"
        preserveAspectRatio="none"
        className="pointer-events-none absolute inset-0 h-full w-full opacity-[0.16]"
      >
        <path
          d="M-60 290 C220 205 460 110 740 40 C930 -8 1090 -10 1260 18"
          stroke="#C5F64A"
          strokeWidth="1.5"
          strokeDasharray="6 6"
        />
        <path
          d="M-40 315 C260 240 520 145 810 78 C990 36 1120 28 1260 44"
          stroke="#FFFFFF"
          strokeWidth="1"
          opacity="0.45"
        />
      </svg>

      {/* Foreground semantic scoreboard content */}
      <div className="relative z-10 flex min-h-[214px] flex-col justify-between px-4 py-4 sm:min-h-[252px] sm:px-7 sm:py-5 lg:min-h-[268px] lg:px-10 lg:py-5">
        {/* Top broadcast meta strip */}
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <span className="font-display text-[14px] font-bold tracking-[0.12em] text-slate-200 uppercase sm:text-[15px]">
              {match.format} Match
            </span>
            <span aria-hidden="true" className="hidden h-3 w-[1px] bg-white/25 sm:inline-block" />
            <span className="hidden text-[12px] font-medium tracking-[0.06em] text-slate-300 uppercase sm:inline">
              Demo match
            </span>
          </div>

          <MatchStatus status={match.status} surface="dark" />
        </div>

        {/* Team face-off */}
        <div className="my-5 flex items-center justify-between gap-3 sm:my-6 sm:gap-6 md:justify-center md:gap-12 lg:gap-16">
          <TeamDisplay name={match.teamA} align="left" />

          <div className="flex shrink-0 flex-col items-center gap-1.5">
            <span className="scoreboard-vs-badge inline-flex h-10 w-10 items-center justify-center rounded-full text-[15px] font-bold text-[#c5f64a] sm:h-12 sm:w-12 sm:text-[17px]">
              VS
            </span>
            {match.status === 'live' && liveScore && (
              <span className="tabular-nums font-display text-[14px] font-semibold tracking-[0.04em] text-slate-200">
                {liveScore.overs} ov
              </span>
            )}
          </div>

          <TeamDisplay name={match.teamB} align="right" />
        </div>

        {/* Bottom venue & honest match status line */}
        <div className="flex flex-col items-center justify-between gap-1.5 border-t border-white/12 pt-3 text-center sm:flex-row sm:pt-3.5 sm:text-left">
          <p className="inline-flex items-center gap-1.5 text-[13px] font-medium text-slate-200 sm:text-[14px]">
            <MapPin size={14} aria-hidden="true" className="shrink-0 text-[#c5f64a]" />
            <span>{match.venue}</span>
          </p>

          <p className="text-[12.5px] font-medium tracking-[0.02em] text-slate-300 sm:text-[13px]">
            {statusSubtitle}
          </p>
        </div>
      </div>
    </section>
  );
}
