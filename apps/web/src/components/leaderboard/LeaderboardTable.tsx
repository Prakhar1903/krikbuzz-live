import { Fragment, useState } from 'react';
import { ChevronDown } from 'lucide-react';
import type { LeaderboardEntry } from '../../types/predictions';
import { formatAccuracy, type EntryDelta } from '../../utils/leaderboardHelpers';
import { FanAvatar } from './FanAvatar';
import { RankMovement } from './RankMovement';

export interface LeaderboardTableProps {
  readonly entries: readonly LeaderboardEntry[];
  readonly deltasByUser: ReadonlyMap<string, EntryDelta>;
}

export function LeaderboardTable({ entries, deltasByUser }: LeaderboardTableProps) {
  const [expandedUserId, setExpandedUserId] = useState<string | null>(null);

  if (entries.length === 0) return null;

  return (
    <section aria-labelledby="standings-heading" className="surface-card overflow-hidden">
      <div className="border-b border-[var(--border)] px-4 py-3 sm:px-5">
        <h2
          id="standings-heading"
          className="text-[14px] font-bold tracking-[0.04em] text-[var(--text-secondary)] uppercase"
        >
          All standings
        </h2>
      </div>

      <div className="overflow-x-hidden">
        <table className="w-full border-collapse text-left">
          <caption className="sr-only">Match prediction leaderboard standings</caption>
          <thead>
            <tr className="border-b border-[var(--border)] bg-[var(--surface-muted)] text-[11.5px] font-bold tracking-[0.05em] text-[var(--text-muted)] uppercase">
              <th scope="col" className="py-2.5 pl-3 pr-2 sm:pl-5">
                Rank
              </th>
              <th scope="col" className="py-2.5 px-2">
                Fan
              </th>
              <th scope="col" className="hidden py-2.5 px-2 text-right md:table-cell">
                Picks
              </th>
              <th scope="col" className="hidden py-2.5 px-2 text-right sm:table-cell">
                Exact
              </th>
              <th scope="col" className="hidden py-2.5 px-2 text-right sm:table-cell">
                Accuracy
              </th>
              <th scope="col" className="py-2.5 pl-2 pr-3 text-right sm:pr-5">
                Points
              </th>
            </tr>
          </thead>

          <tbody className="divide-y divide-[var(--border)]">
            {entries.map((entry) => {
              const delta = deltasByUser.get(entry.userId);
              const isExpanded = expandedUserId === entry.userId;
              const rowHighlight = entry.isMe
                ? 'bg-[var(--primary-soft)]/60 border-l-[3px] border-l-[var(--accent)]'
                : 'hover:bg-[var(--surface-hover)]/60';

              return (
                <Fragment key={entry.userId}>
                  <tr className={`transition-colors duration-150 ${rowHighlight}`}>
                    {/* Rank + movement */}
                    <td className="w-[50px] py-3 pl-3 pr-2 align-middle sm:w-[88px] sm:pl-5">
                      <div className="flex items-center gap-1.5">
                        <span className="font-display text-[20px] font-bold leading-none text-[var(--text-primary)] tabular-nums sm:text-[22px]">
                          {entry.rank}
                        </span>
                        {delta && delta.rankDelta !== 0 && (
                          <RankMovement delta={delta.rankDelta} compact />
                        )}
                      </div>
                    </td>

                    {/* Fan avatar + name + mobile secondary stats */}
                    <td className="max-w-0 py-3 px-1 sm:px-2 align-middle">
                      <div className="flex min-w-0 items-center gap-1.5 sm:gap-3">
                        <FanAvatar
                          userId={entry.userId}
                          name={entry.name}
                          size="sm"
                          isMe={entry.isMe}
                        />
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5">
                            <span
                              title={entry.name}
                              className={`truncate text-[14px] ${
                                entry.isMe
                                  ? 'font-bold text-[var(--text-primary)]'
                                  : 'font-semibold text-[var(--text-primary)]'
                              }`}
                            >
                              {entry.name}
                            </span>
                            {entry.isMe && (
                              <span className="shrink-0 rounded border border-[#9ed126] bg-[var(--accent)] px-1.5 py-[1px] text-[10px] font-bold text-[#050d20] uppercase">
                                You
                              </span>
                            )}
                          </div>
                          <div className="mt-0.5 flex items-center gap-0.5 text-[11.5px] text-[var(--text-muted)] tabular-nums sm:hidden">
                            <span>
                              {entry.exactPredictions} exact · {entry.settledPredictions} {entry.settledPredictions === 1 ? 'pick' : 'picks'}
                            </span>
                            <button
                              type="button"
                              aria-expanded={isExpanded}
                              aria-label={`More stats for ${entry.name}`}
                              onClick={() =>
                                setExpandedUserId((prev) =>
                                  prev === entry.userId ? null : entry.userId,
                                )
                              }
                              className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded text-[var(--text-secondary)] hover:bg-[var(--surface-hover)]"
                            >
                              <ChevronDown
                                size={13}
                                aria-hidden="true"
                                className={`transition-transform duration-150 ${
                                  isExpanded ? 'rotate-180' : ''
                                }`}
                              />
                            </button>
                          </div>
                        </div>
                      </div>
                    </td>

                    {/* Desktop Picks */}
                    <td className="hidden py-3 px-2 text-right align-middle text-[13.5px] font-medium text-[var(--text-secondary)] tabular-nums md:table-cell">
                      {entry.settledPredictions}
                    </td>

                    {/* Desktop / Tablet Exact */}
                    <td className="hidden py-3 px-2 text-right align-middle text-[13.5px] font-medium text-[var(--text-secondary)] tabular-nums sm:table-cell">
                      {entry.exactPredictions}
                    </td>

                    {/* Desktop / Tablet Accuracy */}
                    <td className="hidden py-3 px-2 text-right align-middle text-[13.5px] font-medium text-[var(--text-secondary)] tabular-nums sm:table-cell">
                      {formatAccuracy(entry.accuracy)}
                    </td>

                    {/* Points */}
                    <td className="w-[62px] py-3 pl-2 pr-3 text-right align-middle sm:w-[110px] sm:pr-5">
                      <div className="inline-flex items-baseline justify-end gap-1.5">
                        {delta && delta.pointsDelta > 0 && (
                          <span className="kb-pred-reveal rounded bg-emerald-500/15 px-1 py-0.5 text-[10.5px] font-bold text-emerald-600 tabular-nums dark:text-emerald-400">
                            +{delta.pointsDelta}
                          </span>
                        )}
                        <span
                          className={`font-display text-[22px] font-bold leading-none text-[var(--text-primary)] tabular-nums sm:text-[24px] ${
                            delta && delta.pointsDelta > 0 ? 'kb-points-pop' : ''
                          }`}
                        >
                          {entry.points}
                        </span>
                      </div>
                    </td>
                  </tr>

                  {/* Mobile expandable detail row */}
                  {isExpanded && (
                    <tr className="bg-[var(--surface-muted)]/70 sm:hidden">
                      <td colSpan={6} className="px-3 py-2 text-[12px] text-[var(--text-secondary)]">
                        <div className="flex flex-wrap items-center justify-between gap-2 tabular-nums">
                          <span>Accuracy: {formatAccuracy(entry.accuracy)}</span>
                          <span>Adjacent: {entry.adjacentPredictions}</span>
                          <span>Missed: {entry.incorrectPredictions}</span>
                        </div>
                      </td>
                    </tr>
                  )}
                </Fragment>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
}
