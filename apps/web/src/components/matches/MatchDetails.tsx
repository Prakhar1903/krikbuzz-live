import type { PublicMatch } from '@krikbuzz/shared';
import { MapPin, Trophy } from 'lucide-react';
import type { CompletedInningsView, ScorecardInningsView } from '../../types/liveMatch';
import { MatchStatus } from './MatchStatus';
import { TeamFlag } from './TeamDisplay';

export interface MatchDetailsProps {
  readonly match: PublicMatch;
  readonly cycleNumber?: number | null;
  readonly inningsNumber?: 1 | 2 | null;
  readonly currentInnings?: ScorecardInningsView | null;
  readonly completedInnings?: readonly CompletedInningsView[];
  readonly showSquads?: boolean;
  readonly onSelectPlayer?: (playerId: string) => void;
}

function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/);
  if (parts.length === 0) return '?';
  if (parts.length === 1) return (parts[0]?.slice(0, 2) ?? '?').toUpperCase();
  return `${parts[0]?.[0] ?? ''}${parts[parts.length - 1]?.[0] ?? ''}`.toUpperCase();
}

export function MatchDetails({
  match,
  cycleNumber = null,
  inningsNumber = null,
  currentInnings = null,
  completedInnings = [],
  showSquads = false,
  onSelectPlayer,
}: MatchDetailsProps) {
  const teamPlayers = (teamName: string): Array<{ id: string; name: string }> => {
    const byId = new Map<string, string>();
    const addPlayer = (id: string, value: unknown) => {
      const name = typeof value === 'string' ? value.trim() : '';
      if (name || !byId.has(id)) byId.set(id, name || id);
    };
    const allInnings = [
      ...completedInnings,
      ...(currentInnings ? [currentInnings] : []),
    ];
    for (const inn of allInnings) {
      if (inn.battingTeam === teamName) {
        for (const b of inn.battingScorecard) addPlayer(b.playerId, b.name);
      }
      if (inn.bowlingTeam === teamName) {
        for (const bw of inn.bowlingScorecard) addPlayer(bw.playerId, bw.name);
      }
    }
    return Array.from(byId.entries()).map(([id, name]) => ({ id, name }));
  };

  const teamAPlayers = showSquads ? teamPlayers(match.teamA) : [];
  const teamBPlayers = showSquads ? teamPlayers(match.teamB) : [];

  return (
    <aside className="flex flex-col gap-4">
      {/* Venue & match details panel */}
      <section aria-labelledby="match-details-heading" className="surface-card overflow-hidden">
        {showSquads && (
          <div className="relative h-28 w-full overflow-hidden border-b border-[var(--border)] bg-[var(--navy)]">
            <img
              src="/images/stadium-floodlights-sm.webp"
              alt=""
              aria-hidden="true"
              className="h-full w-full object-cover object-[center_45%] opacity-75"
            />
            <div
              aria-hidden="true"
              className="absolute inset-0 bg-gradient-to-t from-[#050d20]/90 via-[#050d20]/45 to-transparent"
            />
            <div className="absolute inset-x-0 bottom-0 flex items-center justify-between px-4 py-2.5 text-white sm:px-5">
              <div>
                <p className="text-[11px] font-semibold tracking-[0.08em] text-[#c5f64a] uppercase">
                  Venue
                </p>
                <p className="text-[15px] font-semibold">{match.venue}</p>
              </div>
              <MatchStatus status={match.status} surface="dark" />
            </div>
          </div>
        )}

        <div className="p-4 sm:p-5">
          <h2
            id="match-details-heading"
            className="border-b border-[var(--border)] pb-2.5 text-[16px] font-semibold text-[var(--text-primary)]"
          >
            Match details
          </h2>

          <dl className="mt-2 divide-y divide-[var(--border)] text-[14px]">
            <div className="flex items-center justify-between gap-4 py-2">
              <dt className="inline-flex items-center gap-2 text-[var(--text-muted)]">
                <Trophy size={14} aria-hidden="true" />
                Format
              </dt>
              <dd className="font-semibold text-[var(--text-primary)]">{match.format}</dd>
            </div>

            <div className="flex items-center justify-between gap-4 py-2">
              <dt className="text-[var(--text-muted)]">Teams</dt>
              <dd className="text-right font-semibold text-[var(--text-primary)]">
                {match.teamA} vs {match.teamB}
              </dd>
            </div>

            <div className="flex items-start justify-between gap-4 py-2">
              <dt className="inline-flex shrink-0 items-center gap-2 text-[var(--text-muted)]">
                <MapPin size={14} aria-hidden="true" />
                Venue
              </dt>
              <dd className="text-right font-medium text-[var(--text-primary)]">{match.venue}</dd>
            </div>

            <div className="flex items-center justify-between gap-4 py-2">
              <dt className="text-[var(--text-muted)]">Status</dt>
              <dd>
                <MatchStatus status={match.status} surface="light" />
              </dd>
            </div>

            {inningsNumber !== null && (
              <div className="flex items-center justify-between gap-4 py-2">
                <dt className="text-[var(--text-muted)]">Innings</dt>
                <dd className="font-semibold text-[var(--text-primary)] tabular-nums">
                  {inningsNumber === 1 ? '1st Innings' : '2nd Innings'}
                </dd>
              </div>
            )}
          </dl>
        </div>
      </section>

      {showSquads && (
        <section aria-labelledby="playing-xi-heading" className="surface-card p-4 sm:p-5">
          <h2 id="playing-xi-heading" className="text-[16px] font-semibold text-[var(--text-primary)]">
            Players featured so far
          </h2>
          <p className="mt-1 text-[12.5px] text-[var(--text-muted)]">
            Players appear here as they participate in batting or bowling.
          </p>
          <div className="mt-3 grid gap-4 sm:grid-cols-2">
            {[
              { name: match.teamA, players: teamAPlayers, accent: 'var(--team-india)' },
              { name: match.teamB, players: teamBPlayers, accent: 'var(--team-australia)' },
            ].map((team) => (
              <div
                key={team.name}
                className="rounded-[12px] border border-[var(--border)] bg-[var(--surface-muted)] p-3.5"
              >
                <div className="flex items-center gap-2.5 border-b border-[var(--border)] pb-2.5">
                  <TeamFlag teamName={team.name} />
                  <div className="min-w-0">
                    <h3 className="font-display text-[17px] font-bold tracking-[0.04em] text-[var(--text-primary)] uppercase">
                      {team.name}
                    </h3>
                    <span
                      aria-hidden="true"
                      className="mt-0.5 block h-[2px] w-8 rounded-full"
                      style={{ backgroundColor: team.accent }}
                    />
                  </div>
                </div>
                {team.players.length > 0 ? (
                  <ul className="mt-2.5 space-y-1.5 text-[13.5px] text-[var(--text-primary)]">
                    {team.players.map(({ id, name }) => (
                      <li key={id} className="flex items-center gap-2.5">
                        <span
                          aria-hidden="true"
                          className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full border border-[var(--border)] bg-[var(--surface)] text-[10px] font-bold text-[var(--text-secondary)]"
                        >
                          {getInitials(name)}
                        </span>
                        {onSelectPlayer ? (
                          <button
                            type="button"
                            onClick={() => onSelectPlayer(id)}
                            className="truncate text-left font-medium hover:text-[var(--primary)] hover:underline cursor-pointer"
                          >
                            {name}
                          </button>
                        ) : (
                          <span className="truncate font-medium">{name}</span>
                        )}
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="mt-2.5 text-[13px] text-[var(--text-muted)]">
                    No players recorded yet.
                  </p>
                )}
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Subtle simulation disclosure */}
      <section aria-labelledby="sim-disclosure-heading" className="surface-card px-4 py-3 sm:px-5">
        <h2 id="sim-disclosure-heading" className="text-[12px] font-semibold tracking-[0.06em] text-[var(--text-muted)] uppercase">
          About this simulation
        </h2>
        <p className="mt-1 text-[13px] text-[var(--text-secondary)]">
          This match uses fictional players and simulated deliveries.
          {cycleNumber !== null ? ` · Match cycle ${cycleNumber}` : ''}
        </p>
      </section>
    </aside>
  );
}
