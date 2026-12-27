import type { LiveScoreOverlay } from '../../utils/liveMatchReducer';
import { useMemo, useState } from 'react';
import { HelpCircle, RotateCcw } from 'lucide-react';
import type { CycleWagonHistoryState } from '../../hooks/useCycleWagonHistory';
import type {
  CompletedInningsView,
  MatchResult,
  ScorecardInningsView,
} from '../../types/liveMatch';
import { OverChart, RunChart } from './TrendCharts';
import { getTeamAbbreviation, getTeamFlagPath } from '../../utils/format';
import { formatRate } from '../../utils/scoreFormat';
import {
  buildManhattanSeries,
  buildPartnershipsFromBalls,
  buildWinTimeline,
  buildWormSeries,
  estimateWinProbability,
  type TimelinePoint,
} from '../../utils/winProbability';

type TrendsSubChart = 'probability' | 'manhattan' | 'worm' | 'partnerships';

export interface TrendsPanelProps {
  readonly overlay: LiveScoreOverlay | null;
  readonly history: CycleWagonHistoryState;
  readonly teamA: string;
  readonly teamB: string;
  readonly currentInningsNumber: 1 | 2 | null;
  readonly currentBattingTeam: string;
  readonly currentInnings: ScorecardInningsView | null;
  readonly completedInnings: readonly CompletedInningsView[];
  readonly playerNamesById: ReadonlyMap<string, string>;
  readonly visibleSeq: number;
  readonly result: MatchResult | null;
  readonly matchStatus: string;
}

export function TrendsPanel({
  overlay,
  history,
  teamA,
  teamB,
  currentInningsNumber,
  currentBattingTeam,
  currentInnings,
  completedInnings,
  playerNamesById,
  visibleSeq,
  result,
  matchStatus,
}: TrendsPanelProps) {
  const [subChart, setSubChart] = useState<TrendsSubChart>('probability');
  const [manualInnings, setSelectedInnings] = useState<1 | 2 | null>(null);
  const selectedInnings = manualInnings ?? currentInningsNumber ?? 1;
  const [pinnedSeq, setPinnedSeq] = useState<number | null>(null);
  const [showHow, setShowHow] = useState(false);

  const latest = overlay && overlay.seq >= visibleSeq ? overlay : currentInnings;
  const firstInnTarget =
    currentInnings?.target ?? (completedInnings[0] ? completedInnings[0].runs + 1 : null);

  const liveEstimate = useMemo(
    () =>
      estimateWinProbability({
        teamA,
        teamB,
        battingTeam: currentBattingTeam,
        innings: currentInningsNumber ?? 1,
        runs: latest?.runs ?? 0,
        wickets: latest?.wickets ?? 0,
        legalBalls: latest?.legalBalls ?? 0,
        target: currentInningsNumber === 2 ? firstInnTarget : null,
        seq: visibleSeq,
        isMatchCompleted: matchStatus === 'completed',
        result,
      }),
    [
      teamA,
      teamB,
      currentBattingTeam,
      currentInningsNumber,
      latest?.runs,
      latest?.wickets,
      latest?.legalBalls,
      firstInnTarget,
      visibleSeq,
      matchStatus,
      result,
    ],
  );

  const timeline = useMemo(
    () =>
      buildWinTimeline({
        teamA,
        teamB,
        balls: history.balls,
        firstInningsTarget: firstInnTarget,
      }),
    [teamA, teamB, history.balls, firstInnTarget],
  );

  const swing = timeline
    .slice(1)
    .reduce<{ point: TimelinePoint; team: string; gain: number } | null>((best, point, i) => {
      const deltaB = point.teamBPct - timeline[i]!.teamBPct;
      const gain = Math.max(point.deltaTeamA, deltaB);
      return gain > (best?.gain ?? 0)
        ? { point, team: point.deltaTeamA >= deltaB ? teamA : teamB, gain }
        : best;
    }, null);
  const pinnedPoint: TimelinePoint | null = useMemo(
    () => (pinnedSeq !== null ? (timeline.find((p) => p.seq === pinnedSeq) ?? null) : null),
    [timeline, pinnedSeq],
  );

  const focusedPoint = pinnedPoint ?? timeline[timeline.length - 1] ?? null;
  const manhattan = useMemo(
    () => buildManhattanSeries(history.balls, selectedInnings),
    [history.balls, selectedInnings],
  );
  const wormInn1 = useMemo(() => buildWormSeries(history.balls, 1), [history.balls]);
  const wormInn2 = useMemo(() => buildWormSeries(history.balls, 2), [history.balls]);
  const partnerships = useMemo(
    () =>
      buildPartnershipsFromBalls(
        history.balls,
        selectedInnings,
        matchStatus === 'live' && currentInningsNumber === selectedInnings,
      ),
    [history.balls, selectedInnings, matchStatus, currentInningsNumber],
  );

  const rateDelta =
    liveEstimate.currentRunRate !== null && liveEstimate.requiredRunRate !== null
      ? Math.round((liveEstimate.currentRunRate - liveEstimate.requiredRunRate) * 100) / 100
      : null;

  return (
    <div className="space-y-4">
      {/* Win Estimate & Score/Chase Projection Broadcast Card */}
      <section className="surface-card overflow-hidden">
        <div className="kb-arena px-4 py-4 text-white sm:px-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <span className="size-2 rounded-full bg-[#c5f64a]" aria-hidden="true" />
              <span className="text-[11px] font-bold uppercase tracking-[0.12em] text-slate-300">
                Win estimate
              </span>
            </div>
            <button
              type="button"
              onClick={() => setShowHow((v) => !v)}
              aria-expanded={showHow}
              className="inline-flex min-h-11 items-center gap-1 rounded-full border border-white/15 bg-white/8 px-2.5 text-[11px] font-semibold text-slate-200 hover:bg-white/15 cursor-pointer"
            >
              <HelpCircle size={12} aria-hidden="true" />
              How this works
            </button>
          </div>

          {showHow && (
            <p className="mt-2.5 rounded-lg border border-white/15 bg-white/5 px-3 py-2 text-[12px] leading-relaxed text-slate-300">
              This illustrative estimate uses runs, wickets, balls left and the target. Model{' '}
              {liveEstimate.modelVersion}.
            </p>
          )}

          {/* Split Percentages */}
          <div className="mt-4 flex items-center justify-between gap-3">
            <div>
              <p className="text-[11px] font-bold uppercase tracking-wider text-sky-300">
                <img
                  className="inline-block h-5 w-8 rounded object-cover mr-2"
                  src={getTeamFlagPath(teamA) ?? undefined}
                  alt=""
                />
                {getTeamAbbreviation(teamA)}
              </p>
              <p className="font-display text-[36px] leading-none font-extrabold tabular-nums">
                {liveEstimate.teamAPct}%
              </p>
            </div>
            {liveEstimate.tiePct > 0 && (
              <div className="text-center">
                <p className="text-[11px] font-bold uppercase tracking-wider text-slate-300">Tie</p>
                <p className="font-display text-[24px] leading-none font-extrabold tabular-nums text-slate-200">
                  {liveEstimate.tiePct}%
                </p>
              </div>
            )}
            <div className="text-right">
              <p className="text-[11px] font-bold uppercase tracking-wider text-[#c5f64a]">
                <img
                  className="inline-block h-5 w-8 rounded object-cover mr-2"
                  src={getTeamFlagPath(teamB) ?? undefined}
                  alt=""
                />
                {getTeamAbbreviation(teamB)}
              </p>
              <p className="font-display text-[36px] leading-none font-extrabold tabular-nums">
                {liveEstimate.teamBPct}%
              </p>
            </div>
          </div>

          {/* Stacked Bar */}
          <div
            role="img"
            aria-label={`${teamA} ${liveEstimate.teamAPct}%, ${teamB} ${liveEstimate.teamBPct}%${liveEstimate.tiePct > 0 ? `, Tie ${liveEstimate.tiePct}%` : ''}`}
            className="mt-2.5 flex h-2.5 w-full overflow-hidden rounded-full bg-white/10"
          >
            <div
              style={{ width: `${liveEstimate.teamAPct}%` }}
              className="bg-sky-500 transition-[width] duration-300"
            />
            {liveEstimate.tiePct > 0 && (
              <div style={{ width: `${liveEstimate.tiePct}%` }} className="bg-slate-400" />
            )}
            <div
              style={{ width: `${liveEstimate.teamBPct}%` }}
              className="bg-[#c5f64a] transition-[width] duration-300"
            />
          </div>

          <p className="mt-2.5 text-[12.5px] font-medium text-slate-300">
            {liveEstimate.statusNote}
          </p>
        </div>

        {/* Projections Strip */}
        <div className="grid grid-cols-2 gap-px bg-[var(--border)] sm:grid-cols-4 [&>div]:bg-[var(--surface)]">
          <div className="px-4 py-3">
            <p className="text-[11px] font-semibold uppercase text-[var(--text-muted)]">CRR</p>
            <p className="mt-0.5 font-display text-[22px] font-bold tabular-nums text-[var(--text-primary)]">
              {formatRate(liveEstimate.currentRunRate)}
            </p>
          </div>
          {liveEstimate.projectedTotal !== null ? (
            <div className="px-4 py-3">
              <p className="text-[11px] font-semibold uppercase text-[var(--text-muted)]">
                Projected total
              </p>
              <p className="mt-0.5 font-display text-[22px] font-bold tabular-nums text-[var(--primary)]">
                {liveEstimate.projectedTotal}
              </p>
            </div>
          ) : (
            <div className="px-4 py-3">
              <p className="text-[11px] font-semibold uppercase text-[var(--text-muted)]">
                Required RR
              </p>
              <p className="mt-0.5 font-display text-[22px] font-bold tabular-nums text-[var(--primary)]">
                {formatRate(liveEstimate.requiredRunRate)}
              </p>
            </div>
          )}
          <div className="px-4 py-3">
            <p className="text-[11px] font-semibold uppercase text-[var(--text-muted)]">
              {rateDelta !== null ? 'RR margin' : 'Balls left'}
            </p>
            <p className="mt-0.5 font-display text-[22px] font-bold tabular-nums text-[var(--text-primary)]">
              {rateDelta !== null
                ? `${rateDelta >= 0 ? '+' : ''}${rateDelta.toFixed(2)}`
                : liveEstimate.ballsRemaining}
            </p>
          </div>
          <div className="px-4 py-3">
            <p className="text-[11px] font-semibold uppercase text-[var(--text-muted)]">
              {liveEstimate.runsRequired !== null ? 'Need / Balls' : 'Innings'}
            </p>
            <p className="mt-0.5 font-display text-[22px] font-bold tabular-nums text-[var(--text-primary)]">
              {liveEstimate.runsRequired !== null
                ? `${liveEstimate.runsRequired} / ${liveEstimate.ballsRemaining}`
                : currentInningsNumber === 1
                  ? '1st'
                  : '2nd'}
            </p>
          </div>
        </div>
      </section>

      {/* Sub-chart Switcher */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="grid w-full grid-cols-2 sm:grid-cols-4 sm:w-auto rounded-[10px] border border-[var(--border)] bg-[var(--surface)] p-0.5">
          {(['probability', 'manhattan', 'worm', 'partnerships'] as const).map((tab) => (
            <button
              key={tab}
              type="button"
              onClick={() => setSubChart(tab)}
              aria-pressed={subChart === tab}
              className={`min-h-11 rounded-[8px] px-3 text-[12.5px] font-semibold capitalize cursor-pointer ${
                subChart === tab
                  ? 'bg-[var(--primary-soft)] text-[var(--primary)]'
                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              {tab}
            </button>
          ))}
        </div>

        {(subChart === 'manhattan' || subChart === 'partnerships') && (
          <div className="inline-flex rounded-[10px] border border-[var(--border)] bg-[var(--surface)] p-0.5">
            {([1, 2] as const).map((inn) => (
              <button
                key={inn}
                type="button"
                onClick={() => setSelectedInnings(inn)}
                aria-pressed={selectedInnings === inn}
                className={`min-h-11 rounded-[8px] px-2.5 text-[12px] font-semibold cursor-pointer ${
                  selectedInnings === inn
                    ? 'bg-[var(--surface-muted)] text-[var(--text-primary)]'
                    : 'text-[var(--text-muted)]'
                }`}
              >
                Inn {inn}
              </button>
            ))}
          </div>
        )}
      </div>

      {/* 1. Probability Timeline */}
      {subChart === 'probability' && (
        <section className="surface-card p-4 sm:p-5" aria-label={teamA + ' win estimate'}>
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-[14px] font-semibold text-[var(--text-primary)]">
                {teamA} win estimate
              </h3>
              {focusedPoint && (
                <p className="text-[12px] text-[var(--text-secondary)] tabular-nums">
                  Inn {focusedPoint.innings} · {focusedPoint.label} · {focusedPoint.runs}/
                  {focusedPoint.wickets} · {getTeamAbbreviation(teamA)} {focusedPoint.teamAPct}% /{' '}
                  {getTeamAbbreviation(teamB)} {focusedPoint.teamBPct}%
                </p>
              )}
            </div>
            {pinnedPoint && (
              <button
                type="button"
                onClick={() => setPinnedSeq(null)}
                className="inline-flex min-h-11 items-center gap-1 rounded-[8px] border border-[var(--border-strong)] bg-[var(--surface-muted)] px-2.5 text-[12px] font-semibold text-[var(--text-primary)] cursor-pointer"
              >
                <RotateCcw size={12} aria-hidden="true" />
                Return to latest
              </button>
            )}
          </div>

          {timeline.length === 0 ? (
            <p className="text-[13px] text-[var(--text-muted)]">
              Timeline updates as cycle deliveries are loaded.
            </p>
          ) : (
            <>
              <svg
                onClick={(e) => {
                  const rect = e.currentTarget.getBoundingClientRect();
                  const fraction = Math.max(
                    0,
                    Math.min(1, (((e.clientX - rect.left) * 600) / rect.width - 10) / 580),
                  );
                  setPinnedSeq(timeline[Math.round(fraction * (timeline.length - 1))]?.seq ?? null);
                }}
                viewBox="0 0 600 160"
                className="w-full cursor-crosshair rounded-xl bg-[#061127]"
                role="img"
                aria-label="Win probability progression SVG chart"
              >
                <line
                  x1="0"
                  y1="80"
                  x2="600"
                  y2="80"
                  stroke="rgba(255,255,255,0.16)"
                  strokeDasharray="4 4"
                />
                <polyline
                  fill="none"
                  stroke="#38bdf8"
                  strokeWidth="2.5"
                  points={timeline
                    .map((p, idx) => {
                      const x =
                        timeline.length === 1 ? 300 : (idx / (timeline.length - 1)) * 580 + 10;
                      const y = 148 - (p.teamAPct / 100) * 136;
                      return `${x},${y}`;
                    })
                    .join(' ')}
                />
                {timeline.map((p, idx) => {
                  if (!p.isWicket && p.seq !== focusedPoint?.seq && idx !== timeline.length - 1)
                    return null;
                  const x = timeline.length === 1 ? 300 : (idx / (timeline.length - 1)) * 580 + 10;
                  const y = 148 - (p.teamAPct / 100) * 136;
                  const isFocus = p.seq === focusedPoint?.seq;
                  return (
                    <circle
                      key={p.seq}
                      cx={x}
                      cy={y}
                      r={isFocus ? 5.5 : 3.5}
                      fill={idx === timeline.length - 1 ? '#c5f64a' : isFocus ? 'white' : '#f43f5e'}
                      className="cursor-pointer"
                      onClick={(e) => {
                        e.stopPropagation();
                        setPinnedSeq(p.seq);
                      }}
                    >
                      <title>
                        {`${p.label} (${p.runs}/${p.wickets}) — ${teamA} ${p.teamAPct}%`}
                      </title>
                    </circle>
                  );
                })}
              </svg>
              <input
                aria-label="Inspect delivery"
                aria-valuetext={
                  focusedPoint
                    ? `Innings ${focusedPoint.innings}, ${focusedPoint.label}, ${teamA} ${focusedPoint.teamAPct}%`
                    : undefined
                }
                className="h-11 w-full cursor-pointer accent-[var(--primary)]"
                type="range"
                min={0}
                max={timeline.length - 1}
                value={focusedPoint ? timeline.indexOf(focusedPoint) : timeline.length - 1}
                onChange={(event) =>
                  setPinnedSeq(timeline[event.currentTarget.valueAsNumber]?.seq ?? null)
                }
              />
              <div className="flex flex-wrap justify-between gap-2 text-xs text-[var(--text-secondary)]">
                <span>Red · Wicket / Lime · Latest</span>
                {swing && (
                  <button
                    className="text-[var(--primary)] font-semibold"
                    onClick={() => setPinnedSeq(swing.point.seq)}
                  >
                    Biggest swing · Inn {swing.point.innings} · {swing.point.label} ·{' '}
                    {getTeamAbbreviation(swing.team)} +{swing.gain} pp
                  </button>
                )}
              </div>
            </>
          )}
        </section>
      )}

      {/* 2. Manhattan */}
      {subChart === 'manhattan' && (
        <section className="surface-card p-4 sm:p-5" aria-label="Manhattan over runs">
          <h3 className="mb-3 text-[14px] font-semibold text-[var(--text-primary)]">
            Manhattan · Innings {selectedInnings}
          </h3>
          {manhattan.length === 0 ? (
            <p className="text-[13px] text-[var(--text-muted)]">
              No overs recorded yet for Innings {selectedInnings}.
            </p>
          ) : (
            <OverChart bars={manhattan} key={selectedInnings} />
          )}
        </section>
      )}

      {/* 3. Worm */}
      {subChart === 'worm' && (
        <section className="surface-card p-4 sm:p-5" aria-label="Cumulative worm chart">
          <h3 className="mb-2 text-[14px] font-semibold text-[var(--text-primary)]">
            Cumulative runs by over
          </h3>
          <RunChart series={[wormInn1, wormInn2]} teams={[teamA, teamB]} />
        </section>
      )}

      {/* 4. Partnerships */}
      {subChart === 'partnerships' && (
        <section className="surface-card p-4 sm:p-5" aria-label="Partnerships breakdown">
          <h3 className="mb-3 text-[14px] font-semibold text-[var(--text-primary)]">
            Partnerships · Innings {selectedInnings}
          </h3>
          {partnerships.length === 0 ? (
            <p className="text-[13px] text-[var(--text-muted)]">No partnerships recorded yet.</p>
          ) : (
            <div className="space-y-2">
              {partnerships.map((p, idx) => (
                <div
                  key={`${p.batterIds.join('-')}-${idx}`}
                  className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 rounded-xl border border-[var(--border)] bg-[var(--surface-muted)]/60 px-3.5 py-2.5 text-[13px] tabular-nums"
                >
                  <div className="min-w-0">
                    <p className="break-words font-semibold text-[var(--text-primary)]">
                      {playerNamesById.get(p.batterIds[0]) ?? p.batterIds[0]} &amp;{' '}
                      {playerNamesById.get(p.batterIds[1]) ?? p.batterIds[1]}
                      {p.isActive && (
                        <span className="ml-2 rounded bg-[#152c29] px-1.5 py-0.5 text-[10px] font-bold uppercase text-[#c5f64a]">
                          Active
                        </span>
                      )}
                    </p>
                  </div>
                  <div className="shrink-0 sm:text-right">
                    <span className="font-bold text-[var(--text-primary)]">{p.runs} runs</span>
                    <span className="ml-1.5 text-[12px] text-[var(--text-muted)]">
                      ({p.legalBalls}b · {p.extras} ext)
                    </span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      )}
    </div>
  );
}
