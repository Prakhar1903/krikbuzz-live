import { Trophy, MapPin } from 'lucide-react';
import type {
  CompletedInningsView,
  ConnectionStatus as ConnectionStatusType,
  MatchResult,
  PublicBall,
  ScorecardInningsView,
  ScorecardMatchMeta,
} from '../../types/liveMatch';
import type { LiveScoreOverlay } from '../../utils/liveMatchReducer';
import { getTeamAbbreviation } from '../../utils/format';
import {
  computeRunRate,
  formatChaseEquation,
  formatRate,
  formatScore,
} from '../../utils/scoreFormat';
import { CurrentOverStrip } from './CurrentOverStrip';
import { LiveMomentCue } from './LiveMomentCue';
import { MatchStatus } from './MatchStatus';
import { TeamFlag } from './TeamDisplay';
import type { LiveDeliveryMoment } from '../../utils/liveDeliveryMoment';

export interface MatchScoreboardProps {
  readonly match: ScorecardMatchMeta;
  readonly currentInnings: ScorecardInningsView | null;
  readonly completedInnings: readonly CompletedInningsView[];
  readonly liveOverlay: LiveScoreOverlay | null;
  readonly feedDeliveries: readonly PublicBall[];
  readonly result: MatchResult | null;
  readonly connectionStatus: ConnectionStatusType;
  readonly lastAnimatedSeq: number | null;
  readonly moment: LiveDeliveryMoment | null;
  readonly playerNamesById: ReadonlyMap<string, string>;
}

interface TeamScoreDisplay {
  readonly name: string;
  readonly abbr: string;
  readonly scoreText: string;
  readonly oversText: string;
  readonly isBatting: boolean;
  readonly isAllOut: boolean;
}

export function MatchScoreboard({
  match,
  currentInnings,
  completedInnings,
  liveOverlay,
  feedDeliveries,
  result,
  connectionStatus,
  lastAnimatedSeq,
  moment,
  playerNamesById,
}: MatchScoreboardProps) {
  const activeInningsNumber = liveOverlay?.innings ?? currentInnings?.inningsNumber ?? null;
  const activeRuns = liveOverlay?.runs ?? currentInnings?.runs ?? null;
  const activeWickets = liveOverlay?.wickets ?? currentInnings?.wickets ?? null;
  const activeLegalBalls = liveOverlay?.legalBalls ?? currentInnings?.legalBalls ?? null;
  const activeOvers = liveOverlay?.overs ?? currentInnings?.overs ?? null;

  const battingTeamName =
    currentInnings && (!liveOverlay || liveOverlay.innings === currentInnings.inningsNumber)
      ? currentInnings.battingTeam
      : activeInningsNumber === 2
        ? match.teamB
        : match.teamA;

  const firstCompleted = completedInnings.find((i) => i.inningsNumber === 1) ?? null;
  const secondCompleted = completedInnings.find((i) => i.inningsNumber === 2) ?? null;

  const buildTeamDisplay = (teamName: string): TeamScoreDisplay => {
    const abbr = getTeamAbbreviation(teamName);
    const isCurrentlyBatting =
      match.status === 'live' && activeInningsNumber !== null && battingTeamName === teamName;

    if (isCurrentlyBatting && activeRuns !== null && activeWickets !== null) {
      const allOut = activeWickets >= 10;
      return {
        name: teamName,
        abbr,
        scoreText: allOut ? String(activeRuns) : formatScore(activeRuns, activeWickets),
        oversText: `${activeOvers ?? '0.0'} overs`,
        isBatting: true,
        isAllOut: allOut,
      };
    }

    const completed =
      secondCompleted?.battingTeam === teamName
        ? secondCompleted
        : firstCompleted?.battingTeam === teamName
          ? firstCompleted
          : null;

    if (completed) {
      const allOut = completed.wickets >= 10;
      return {
        name: teamName,
        abbr,
        scoreText: allOut ? String(completed.runs) : formatScore(completed.runs, completed.wickets),
        oversText: `${completed.overs} overs`,
        isBatting: false,
        isAllOut: allOut,
      };
    }

    return {
      name: teamName,
      abbr,
      scoreText: 'Yet to bat',
      oversText: '',
      isBatting: false,
      isAllOut: false,
    };
  };

  const teamADisplay = buildTeamDisplay(match.teamA);
  const teamBDisplay = buildTeamDisplay(match.teamB);

  const crr =
    activeRuns !== null && activeLegalBalls !== null
      ? computeRunRate(activeRuns, activeLegalBalls)
      : currentInnings?.currentRunRate ?? null;

  const target =
    activeInningsNumber === 2
      ? currentInnings?.target ?? (firstCompleted ? firstCompleted.runs + 1 : null)
      : null;

  const runsRequired =
    target !== null && activeRuns !== null ? Math.max(0, target - activeRuns) : null;
  const ballsRemaining =
    activeLegalBalls !== null ? Math.max(0, 120 - activeLegalBalls) : null;
  const rrr =
    match.status === 'live' && activeWickets !== 10 &&
    runsRequired !== null && ballsRemaining !== null && ballsRemaining > 0 && runsRequired > 0
      ? Math.round(((runsRequired * 6) / ballsRemaining) * 100) / 100
      : null;

  const chaseProgressPct =
    target !== null && target > 0 && activeRuns !== null
      ? Math.min(100, Math.max(0, Math.round((activeRuns / target) * 100)))
      : null;

  const victory = match.status === 'completed' && result && result.outcomeType !== 'tie';
  let situationText = 'Match yet to start — awaiting the first delivery';
  if (match.status === 'completed' && result) {
    situationText = result.description;
  } else if (match.status === 'live') {
    if (
      activeInningsNumber === 2 &&
      runsRequired !== null &&
      ballsRemaining !== null
    ) {
      situationText = formatChaseEquation({
        battingTeam: battingTeamName,
        runsRequired,
        ballsRemaining,
      });
    } else if (activeOvers !== null) {
      situationText = `${battingTeamName} batting • ${activeOvers} overs`;
    }
  }

  // Always derive current-over deliveries from merged cycle feedDeliveries so
  // background scorecard refreshes never drop earlier balls of the current over.
  const overDeliveries: PublicBall[] = (() => {
    if (feedDeliveries.length > 0 && activeInningsNumber !== null) {
      const sameInnings = feedDeliveries.filter(
        (d) =>
          d.innings === activeInningsNumber &&
          (match.cycleId === null || d.cycleId === match.cycleId),
      );
      const latest = sameInnings[sameInnings.length - 1];
      if (latest) {
        return sameInnings.filter((d) => d.over === latest.over);
      }
    }
    if (
      liveOverlay &&
      currentInnings &&
      liveOverlay.innings === currentInnings.inningsNumber &&
      liveOverlay.currentOverDeliveries.length > 0
    ) {
      return [...liveOverlay.currentOverDeliveries];
    }
    return [];
  })();

  const currentOverNumber =
    overDeliveries[0]?.over ??
    (activeLegalBalls !== null ? Math.floor(Math.max(0, activeLegalBalls - 1) / 6) : null);

  const isDisconnected =
    connectionStatus === 'offline' ||
    connectionStatus === 'reconnecting' ||
    connectionStatus === 'unavailable';

  return (
    <section
      aria-label={`${match.teamA} versus ${match.teamB} scoreboard`}
      className="scoreboard-shell relative"
    >
      {/* Stadium floodlights photo */}
      <picture className="pointer-events-none absolute inset-0 block h-full w-full">
        <source media="(max-width: 640px)" srcSet="/images/stadium-floodlights-sm.webp" />
        <img
          src="/images/stadium-floodlights.webp"
          alt=""
          aria-hidden="true"
          width={1344}
          height={516}
          fetchPriority="high"
          className="h-full w-full object-cover object-[center_42%] opacity-90"
        />
      </picture>

      {/* Controlled dark overlay + restrained team-side lighting */}
      <div aria-hidden="true" className="scoreboard-overlay pointer-events-none absolute inset-0" />
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0"
        style={{
          background:
            'radial-gradient(520px 260px at 14% 48%, rgba(67,139,255,0.16), transparent 72%), radial-gradient(520px 260px at 86% 48%, rgba(244,198,78,0.14), transparent 72%)',
        }}
      />

      {moment && (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 top-[28%] z-20 flex justify-center"
        >
          <LiveMomentCue key={moment?.id} moment={moment} stage />
        </div>
      )}

      <div className="relative z-10 flex flex-col justify-between px-3.5 py-3 sm:px-6 sm:py-4 lg:px-8 lg:py-4.5">
        {/* Broadcast meta strip */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2 text-[12px] font-semibold tracking-[0.08em] text-slate-200 uppercase">
            <MatchStatus status={match.status} surface="dark" />
            <span aria-hidden="true" className="text-white/30">
              •
            </span>
            <span className="font-display text-[14px] tracking-[0.1em] text-white">
              {match.format}
            </span>
            <span aria-hidden="true" className="hidden text-white/30 sm:inline">
              •
            </span>
            <span className="hidden items-center gap-1 font-normal normal-case tracking-normal text-slate-200 sm:inline-flex">
              <MapPin size={13} aria-hidden="true" className="text-[#c5f64a]" />
              {match.venue}
            </span>
          </div>

          <div className="flex items-center gap-2">
            {isDisconnected && (
              <span className="rounded-full border border-amber-400/40 bg-amber-500/20 px-2 py-0.5 text-[11px] font-semibold tracking-[0.06em] text-amber-200 uppercase">
                {connectionStatus === 'offline' ? 'Offline' : 'Reconnecting'}
              </span>
            )}
            <span className="rounded-full border border-white/15 bg-white/10 px-2.5 py-0.5 text-[11px] font-semibold tracking-[0.08em] text-slate-200 uppercase">
              Simulated
            </span>
          </div>
        </div>

        {/* 3-column team face-off with locked vertical baseline */}
        <div className="mt-2.5 grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-start gap-2 sm:mt-4 sm:gap-6">
          {[teamADisplay, teamBDisplay].map((team, index) => {
            const alignRight = index === 1;
            const isYetToBat = team.scoreText === 'Yet to bat';
            const popClass =
              team.isBatting && lastAnimatedSeq !== null ? 'kb-score-pop' : '';

            return (
              <div
                key={team.name}
                className={`flex min-w-0 flex-col ${
                  alignRight ? 'col-start-3 items-end text-right' : 'col-start-1 items-start text-left'
                }`}
              >
                <div
                  className={`flex min-h-[34px] items-center gap-1 sm:min-h-[38px] lg:gap-3 ${
                    alignRight ? 'flex-row-reverse' : ''
                  }`}
                >
                  <TeamFlag teamName={team.name} />
                  <div className="min-w-0">
                    <div
                      className={`flex items-center gap-1.5 ${
                        alignRight ? 'flex-row-reverse' : ''
                      }`}
                    >
                      <span className="font-display text-[19px] leading-none font-bold tracking-[0.04em] text-white uppercase sm:text-[26px]">
                        <span className="sm:hidden">{team.abbr}</span>
                        <span className="hidden sm:inline">{team.name}</span>
                      </span>
                      {team.isBatting && (
                        <>
                          <span
                            aria-hidden="true"
                            className="h-2 w-2 shrink-0 rounded-full bg-[#c5f64a] lg:hidden"
                          />
                          <span className="sr-only lg:not-sr-only items-center rounded bg-[#c5f64a]/15 px-1.5 py-0.5 text-[10px] font-bold tracking-[0.06em] text-[#c5f64a] uppercase lg:inline-flex">
                            Batting
                          </span>
                        </>
                      )}
                    </div>
                  </div>
                </div>

                <div className="mt-1 sm:mt-2">
                  <p
                    key={team.isBatting ? `${team.scoreText}-${lastAnimatedSeq ?? 0}` : team.scoreText}
                    className={`font-display leading-none tracking-tight tabular-nums ${
                      isYetToBat
                        ? 'text-[20px] font-semibold text-slate-300 sm:text-[28px]'
                        : `text-[clamp(2.25rem,6vw,4.35rem)] font-bold ${
                            team.isBatting ? 'text-white' : 'text-slate-200'
                          } ${popClass}`
                    }`}
                  >
                    {team.scoreText}
                    {team.isAllOut && (
                      <span className="ml-1 inline-block align-middle text-[11px] tracking-wide text-slate-300 uppercase sm:text-sm">
                        All out
                      </span>
                    )}
                  </p>
                  {team.oversText && (
                    <p className="mt-0.5 text-[12px] font-medium text-slate-300 tabular-nums sm:mt-1 sm:text-[13.5px]">
                      {team.oversText}
                    </p>
                  )}
                </div>
              </div>
            );
          })}

          {/* Central VS seam graphic */}
          <div
            aria-hidden="true"
            className="col-start-2 row-start-1 flex min-h-[34px] flex-col items-center justify-center px-1 sm:px-3"
          >
            <svg
              width="38"
              height="52"
              viewBox="0 0 38 52"
              fill="none"
              className="hidden sm:block"
            >
              <line x1="19" y1="2" x2="19" y2="14" stroke="rgba(255,255,255,0.2)" strokeWidth="1" />
              <circle
                cx="19"
                cy="26"
                r="14"
                stroke="rgba(197,246,74,0.45)"
                strokeWidth="1.25"
                fill="rgba(5,13,32,0.55)"
              />
              <text
                x="19"
                y="30"
                textAnchor="middle"
                fill="#c5f64a"
                fontSize="11"
                fontWeight="700"
                letterSpacing="1"
              >
                VS
              </text>
              <line x1="19" y1="38" x2="19" y2="50" stroke="rgba(255,255,255,0.2)" strokeWidth="1" />
            </svg>
            <span className="font-display text-[13px] font-bold tracking-[0.12em] text-slate-400 sm:hidden">
              VS
            </span>
          </div>
        </div>

        {/* Situation + CRR / RRR / Target + optional Chase progress */}
        <div className="mt-2.5 border-t border-white/12 pt-2 sm:mt-3.5 sm:pt-2.5">
          <div className="flex flex-col gap-1 sm:flex-row sm:items-center sm:justify-between sm:gap-2.5">
            <p className={`text-[13px] font-semibold text-[#c5f64a] sm:text-[15px] ${victory ? 'kb-result' : ''}`}>
              {victory && <Trophy size={17} aria-hidden className="mr-2 inline" />}
              {situationText}
            </p>

            {match.status !== 'scheduled' && (
              <dl className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11.5px] text-slate-300 tabular-nums sm:gap-5 sm:text-[12px]">
                <div>
                  <dt className="inline text-slate-400 uppercase" title="Current Run Rate">
                    <span className="sm:hidden">CRR </span>
                    <span className="hidden sm:inline">Current RR </span>
                  </dt>
                  <dd className="inline font-semibold text-white">{formatRate(crr)}</dd>
                </div>
                {target !== null && (
                  <>
                    <div>
                      <dt className="inline text-slate-400 uppercase" title="Required Run Rate">
                        <span className="sm:hidden">RRR </span>
                        <span className="hidden sm:inline">Required RR </span>
                      </dt>
                      <dd className="inline font-semibold text-white">{formatRate(rrr)}</dd>
                    </div>
                    <div>
                      <dt className="inline text-slate-400 uppercase">
                        <span className="sm:hidden">TGT </span>
                        <span className="hidden sm:inline">Target </span>
                      </dt>
                      <dd className="inline font-semibold text-white">{target}</dd>
                    </div>
                  </>
                )}
              </dl>
            )}
          </div>

          {chaseProgressPct !== null && target !== null && activeRuns !== null && (
            <div className="mt-2 sm:mt-2.5">
              <div className="flex items-center justify-between text-[11px] font-medium text-slate-300 tabular-nums">
                <span>
                  {battingTeamName} {activeRuns}
                </span>
                <span>Target {target}</span>
              </div>
              <div
                role="progressbar"
                aria-label={`Chase progress: ${activeRuns} of ${target} runs`}
                aria-valuemin={0}
                aria-valuemax={target}
                aria-valuenow={Math.min(target, activeRuns)}
                className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-white/15"
              >
                <div
                  style={{ width: `${chaseProgressPct}%` }}
                  className="h-full rounded-full bg-[#c5f64a] transition-[width] duration-300 ease-out"
                />
              </div>
            </div>
          )}
        </div>

        {/* Interactive current over strip */}
        {overDeliveries.length > 0 && (
          <CurrentOverStrip
            deliveries={overDeliveries}
            inningsFinished={match.status === 'completed' || activeWickets === 10 || runsRequired === 0}
            playerNamesById={playerNamesById}
            overNumber={currentOverNumber}
            lastAnimatedSeq={lastAnimatedSeq}
          />
        )}
      </div>
    </section>
  );
}
