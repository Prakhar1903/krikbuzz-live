import { useEffect, useMemo, useState } from 'react';
import type {
  BatterScorecardEntry,
  BowlerScorecardEntry,
  CompletedInningsView,
  ExtrasBreakdown,
  FallOfWicketEntry,
  MatchResult,
  ScorecardInningsView,
} from '../../types/liveMatch';
import { formatDismissalText } from '../../utils/deliveryFormat';
import { computeRunRate, formatRate } from '../../utils/scoreFormat';
import { TeamFlag } from './TeamDisplay';

export interface FullScorecardProps {
  readonly initialInnings?: 1 | 2 | null;
  readonly currentInnings: ScorecardInningsView | null;
  readonly completedInnings: readonly CompletedInningsView[];
  readonly result: MatchResult | null;
  readonly teamA: string;
  readonly teamB: string;
  readonly playerNamesById?: ReadonlyMap<string, string>;
  readonly onViewInningsRecap?: (innings: 1 | 2) => void;
  readonly onSelectPlayer?: (playerId: string) => void;
}

interface NormalizedInningsTab {
  readonly inningsNumber: 1 | 2;
  readonly battingTeam: string;
  readonly bowlingTeam: string;
  readonly runs: number;
  readonly wickets: number;
  readonly legalBalls: number;
  readonly overs: string;
  readonly extras: ExtrasBreakdown;
  readonly target: number | null;
  readonly battingScorecard: readonly BatterScorecardEntry[];
  readonly bowlingScorecard: readonly BowlerScorecardEntry[];
  readonly fallOfWickets: readonly FallOfWicketEntry[];
  readonly strikerId?: string;
  readonly nonStrikerId?: string;
  readonly currentBowlerId?: string;
  readonly isCompleted: boolean;
}

export function FullScorecard({
  initialInnings = null,
  currentInnings,
  completedInnings,
  result,
  teamA,
  teamB,
  playerNamesById,
  onViewInningsRecap,
  onSelectPlayer,
}: FullScorecardProps) {
  const inningsTabs = useMemo<NormalizedInningsTab[]>(() => {
    const byNum = new Map<1 | 2, NormalizedInningsTab>();

    for (const c of completedInnings) {
      byNum.set(c.inningsNumber, {
        ...c,
        isCompleted: true,
      });
    }

    if (currentInnings && !byNum.has(currentInnings.inningsNumber)) {
      byNum.set(currentInnings.inningsNumber, {
        ...currentInnings,
        strikerId: currentInnings.striker.id,
        nonStrikerId: currentInnings.nonStriker.id,
        currentBowlerId: currentInnings.currentBowler.id,
        isCompleted: false,
      });
    }

    return Array.from(byNum.values()).sort((a, b) => a.inningsNumber - b.inningsNumber);
  }, [completedInnings, currentInnings]);

  const [selectedInnings, setSelectedInnings] = useState<1 | 2 | null>(initialInnings);

  // Preserve the user's selected innings across refreshes; only reset if the
  // selected innings is no longer available (e.g., new match cycle).
  useEffect(() => {
    if (
      selectedInnings !== null &&
      !inningsTabs.some((t) => t.inningsNumber === selectedInnings)
    ) {
      setSelectedInnings(null);
    }
  }, [inningsTabs, selectedInnings]);

  const active =
    (selectedInnings !== null
      ? inningsTabs.find((i) => i.inningsNumber === selectedInnings)
      : undefined) ??
    inningsTabs[inningsTabs.length - 1] ??
    null;

  if (!active) {
    return (
      <section aria-label="Full scorecard" className="surface-card p-5">
        <h2 className="text-[18px] font-semibold text-[var(--text-primary)]">Scorecard</h2>
        <p className="mt-2 text-[14px] text-[var(--text-secondary)]">
          The full batting and bowling scorecard for {teamA} vs {teamB} will appear once the first
          innings begins.
        </p>
      </section>
    );
  }

  const inningsRunRate = computeRunRate(active.runs, active.legalBalls);
  const battedOrActive = active.battingScorecard.filter((batter) => {
    const isAtCrease =
      !batter.isOut &&
      !active.isCompleted &&
      (batter.playerId === active.strikerId || batter.playerId === active.nonStrikerId);
    return batter.isOut || isAtCrease || batter.ballsFaced > 0 || batter.runs > 0;
  });

  const unbatted = active.battingScorecard.filter((batter) => {
    const isAtCrease =
      !batter.isOut &&
      !active.isCompleted &&
      (batter.playerId === active.strikerId || batter.playerId === active.nonStrikerId);
    return !batter.isOut && !isAtCrease && batter.ballsFaced === 0 && batter.runs === 0;
  });

  return (
    <div className="space-y-4">
      {result && (
        <div className="surface-card border-emerald-500/30 bg-[var(--success-soft)] px-4 py-3 text-[14px] font-semibold text-[var(--success)]">
          {result.description}
        </div>
      )}

      {/* Two-team innings selector */}
      <div className="flex flex-wrap items-center gap-2.5" role="tablist" aria-label="Innings selector">
        {inningsTabs.map((inn) => {
          const isSelected = inn.inningsNumber === active.inningsNumber;
          return (
            <button
              key={inn.inningsNumber}
              type="button"
              role="tab"
              aria-selected={isSelected}
              onClick={() => setSelectedInnings(inn.inningsNumber)}
              className={`inline-flex min-h-[44px] items-center gap-2.5 rounded-[12px] border px-3.5 py-2 text-[13.5px] font-semibold tabular-nums transition-colors ${
                isSelected
                  ? 'border-[var(--primary)] bg-[var(--primary-soft)] text-[var(--primary)]'
                  : 'border-[var(--border)] bg-[var(--surface)] text-[var(--text-secondary)] hover:bg-[var(--surface-hover)]'
              }`}
            >
              <TeamFlag teamName={inn.battingTeam} />
              <span>{inn.battingTeam}</span>
              <span className="font-display text-[16px] font-bold">
                {inn.runs}/{inn.wickets}
              </span>
              <span className="text-[12px] opacity-80">({inn.overs})</span>
            </button>
            );
          })}
        </div>

        {active.isCompleted && onViewInningsRecap && (
          <div className="mb-3 flex justify-end">
            <button
              type="button"
              onClick={() => onViewInningsRecap(active.inningsNumber)}
              className="inline-flex items-center gap-1.5 rounded-[8px] border border-[var(--border-strong)] bg-[var(--surface)] px-3 py-1.5 text-[12.5px] font-semibold text-[var(--primary)] hover:bg-[var(--primary-soft)]"
            >
              <span>View innings recap</span>
            </button>
          </div>
        )}

      {/* Batting table */}
      <section aria-labelledby="batting-card-heading" className="surface-card overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border)] px-4 py-3 sm:px-5">
          <h2
            id="batting-card-heading"
            className="text-[15px] font-bold tracking-[0.04em] text-[var(--text-primary)] uppercase"
          >
            {active.battingTeam} Batting
          </h2>
          <span className="font-display text-[18px] font-bold text-[var(--text-primary)] tabular-nums">
            {active.runs}/{active.wickets}{' '}
            <span className="text-[14px] font-medium text-[var(--text-secondary)]">
              ({active.overs})
            </span>
          </span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full min-w-[520px] border-collapse text-left text-[14px]">
            <thead>
              <tr className="border-b border-[var(--border)] bg-[var(--surface-muted)] text-[12px] font-semibold text-[var(--text-muted)] uppercase">
                <th scope="col" className="py-2.5 pl-4 pr-3 sm:pl-5">
                  Batter
                </th>
                <th scope="col" className="py-2.5 px-2 text-right tabular-nums">
                  R
                </th>
                <th scope="col" className="py-2.5 px-2 text-right tabular-nums">
                  B
                </th>
                <th scope="col" className="py-2.5 px-2 text-right tabular-nums">
                  4s
                </th>
                <th scope="col" className="py-2.5 px-2 text-right tabular-nums">
                  6s
                </th>
                <th scope="col" className="py-2.5 pl-2 pr-4 text-right tabular-nums sm:pr-5">
                  SR
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border)]">
              {battedOrActive.map((batter) => {
                const isStriker =
                  !batter.isOut &&
                  !active.isCompleted &&
                  batter.playerId === active.strikerId;
                const isAtCrease =
                  !batter.isOut &&
                  !active.isCompleted &&
                  (batter.playerId === active.strikerId || batter.playerId === active.nonStrikerId);
                const bowlerName = batter.dismissedByBowlerId
                  ? active.bowlingScorecard.find(
                      (bw) => bw.playerId === batter.dismissedByBowlerId,
                    )?.name ??
                    playerNamesById?.get(batter.dismissedByBowlerId) ??
                    null
                  : null;
                const dismissalText = formatDismissalText({
                  isOut: batter.isOut,
                  dismissalType: batter.dismissalType,
                  bowlerName,
                });

                return (
                  <tr
                    key={batter.playerId}
                    className={isAtCrease ? 'bg-[var(--primary-soft)]/35' : ''}
                  >
                    <td className="py-2.5 pl-4 pr-3 sm:pl-5">
                      <div className="font-medium text-[var(--text-primary)]">
                        {onSelectPlayer ? (
                          <button
                            type="button"
                            onClick={() => onSelectPlayer(batter.playerId)}
                            className="text-left font-medium text-[var(--text-primary)] hover:text-[var(--primary)] hover:underline cursor-pointer"
                          >
                            {batter.name}
                          </button>
                        ) : (
                          batter.name
                        )}
                        {isStriker && (
                          <span className="ml-1 font-bold text-[var(--primary)]" aria-label="On strike">
                            *
                          </span>
                        )}
                      </div>
                      <div className="text-[12px] text-[var(--text-muted)]">{dismissalText}</div>
                    </td>
                    <td className="py-2.5 px-2 text-right font-semibold text-[var(--text-primary)] tabular-nums">
                      {batter.runs}
                    </td>
                    <td className="py-2.5 px-2 text-right text-[var(--text-secondary)] tabular-nums">
                      {batter.ballsFaced}
                    </td>
                    <td className="py-2.5 px-2 text-right text-[var(--text-secondary)] tabular-nums">
                      {batter.fours}
                    </td>
                    <td className="py-2.5 px-2 text-right text-[var(--text-secondary)] tabular-nums">
                      {batter.sixes}
                    </td>
                    <td className="py-2.5 pl-2 pr-4 text-right text-[var(--text-secondary)] tabular-nums sm:pr-5">
                      {formatRate(batter.strikeRate)}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        {/* Extras & Total summary rows */}
        <div className="divide-y divide-[var(--border)] border-t border-[var(--border)] bg-[var(--surface-muted)]">
          <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 text-[13px] sm:px-5">
            <span className="font-medium text-[var(--text-secondary)]">Extras</span>
            <span className="text-[var(--text-primary)] tabular-nums">
              <strong>{active.extras.total}</strong>{' '}
              <span className="text-[var(--text-muted)]">
                (wd {active.extras.wides}, nb {active.extras.noBalls}, b {active.extras.byes}, lb{' '}
                {active.extras.legByes}
                {active.extras.penalty > 0 ? `, p ${active.extras.penalty}` : ''})
              </span>
            </span>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 text-[14px] sm:px-5">
            <span className="font-bold tracking-[0.04em] text-[var(--text-primary)] uppercase">
              Total
            </span>
            <span className="font-semibold text-[var(--text-primary)] tabular-nums">
              <strong className="font-display text-[17px]">
                {active.runs}/{active.wickets}
              </strong>{' '}
              <span className="text-[12.5px] font-normal text-[var(--text-secondary)]">
                ({active.overs} overs • RR {formatRate(inningsRunRate)})
              </span>
            </span>
          </div>
        </div>

        {unbatted.length > 0 && (
          <div className="border-t border-[var(--border)] px-4 py-2.5 text-[13px] sm:px-5">
            <span className="font-semibold text-[var(--text-secondary)]">
              {active.isCompleted ? 'Did not bat' : 'Yet to bat'}:{' '}
            </span>
            <span className="text-[var(--text-muted)]">
              {unbatted.map((b) => b.name).join(' · ')}
            </span>
          </div>
        )}
      </section>

      {/* Bowling table */}
      <section aria-labelledby="bowling-card-heading" className="surface-card overflow-hidden">
        <div className="border-b border-[var(--border)] px-4 py-3 sm:px-5">
          <h2
            id="bowling-card-heading"
            className="text-[15px] font-bold tracking-[0.04em] text-[var(--text-primary)] uppercase"
          >
            {active.bowlingTeam} Bowling
          </h2>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full min-w-[520px] border-collapse text-left text-[14px]">
            <thead>
              <tr className="border-b border-[var(--border)] bg-[var(--surface-muted)] text-[12px] font-semibold text-[var(--text-muted)] uppercase">
                <th scope="col" className="py-2.5 pl-4 pr-3 sm:pl-5">
                  Bowler
                </th>
                <th scope="col" className="py-2.5 px-2 text-right tabular-nums">
                  O
                </th>
                <th scope="col" className="py-2.5 px-2 text-right tabular-nums">
                  R
                </th>
                <th scope="col" className="py-2.5 px-2 text-right tabular-nums">
                  W
                </th>
                <th
                  scope="col"
                  title="Wide deliveries"
                  aria-label="Wide deliveries"
                  className="py-2.5 px-2 text-right tabular-nums"
                >
                  Wd
                </th>
                <th
                  scope="col"
                  title="No-ball deliveries"
                  aria-label="No-ball deliveries"
                  className="py-2.5 px-2 text-right tabular-nums"
                >
                  Nb
                </th>
                <th scope="col" className="py-2.5 pl-2 pr-4 text-right tabular-nums sm:pr-5">
                  ECON
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border)]">
              {active.bowlingScorecard.map((bowler) => {
                const isCurrentBowler =
                  !active.isCompleted && bowler.playerId === active.currentBowlerId;
                return (
                  <tr
                    key={bowler.playerId}
                    className={isCurrentBowler ? 'bg-[var(--primary-soft)]/35' : ''}
                  >
                    <td className="py-2.5 pl-4 pr-3 font-medium text-[var(--text-primary)] sm:pl-5">
                      {onSelectPlayer ? (
                        <button
                          type="button"
                          onClick={() => onSelectPlayer(bowler.playerId)}
                          className="text-left font-medium text-[var(--text-primary)] hover:text-[var(--primary)] hover:underline cursor-pointer"
                        >
                          {bowler.name}
                        </button>
                      ) : (
                        <span>{bowler.name}</span>
                      )}
                      {isCurrentBowler && (
                        <span className="ml-1.5 text-[11px] font-semibold text-[var(--primary)]">
                          (Bowling)
                        </span>
                      )}
                    </td>
                    <td className="py-2.5 px-2 text-right text-[var(--text-secondary)] tabular-nums">
                      {bowler.overs}
                    </td>
                    <td className="py-2.5 px-2 text-right text-[var(--text-secondary)] tabular-nums">
                      {bowler.runsConceded}
                    </td>
                    <td className="py-2.5 px-2 text-right font-semibold text-[var(--text-primary)] tabular-nums">
                      {bowler.wickets}
                    </td>
                    <td className="py-2.5 px-2 text-right text-[var(--text-secondary)] tabular-nums">
                      {bowler.wides}
                    </td>
                    <td className="py-2.5 px-2 text-right text-[var(--text-secondary)] tabular-nums">
                      {bowler.noBalls}
                    </td>
                    <td className="py-2.5 pl-2 pr-4 text-right text-[var(--text-secondary)] tabular-nums sm:pr-5">
                      {formatRate(bowler.economy)}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      {/* Fall of wickets */}
      <section aria-labelledby="fow-heading" className="surface-card p-4 sm:p-5">
        <h2 id="fow-heading" className="text-[15px] font-semibold text-[var(--text-primary)]">
          Fall of wickets
        </h2>
        {active.fallOfWickets.length === 0 ? (
          <p className="mt-2 text-[13.5px] text-[var(--text-muted)]">No wickets have fallen yet.</p>
        ) : (
          <ol className="mt-2.5 grid gap-2 text-[13px] tabular-nums sm:grid-cols-2">
            {active.fallOfWickets.map((fow) => (
              <li
                key={`${fow.wicketNumber}-${fow.dismissedBatterId}`}
                className="flex items-center justify-between gap-2 rounded-[8px] border border-[var(--border)] bg-[var(--surface-muted)] px-3 py-1.5"
              >
                <span className="font-semibold text-[var(--text-primary)]">
                  {fow.wicketNumber}–{fow.runs}{' '}
                  <span className="font-normal text-[var(--text-secondary)]">
                    {fow.dismissedBatterName}
                  </span>
                </span>
                <span className="text-[12px] text-[var(--text-muted)]">{fow.overs} ov</span>
              </li>
            ))}
          </ol>
        )}
      </section>
    </div>
  );
}
