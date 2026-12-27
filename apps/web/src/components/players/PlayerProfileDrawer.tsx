import { PlayerTracking, PlayerForm } from './PlayerVisuals';
import type { ConnectionStatus, PublicBall } from '../../types/liveMatch';
import { withLiveFigures } from '../../utils/livePlayerFigures';
import type { ScorecardResponse } from '../../types/liveMatch';
import { useEffect, useRef, useState } from 'react';
import { GitCompareArrows, RotateCcw, X } from 'lucide-react';
import { fetchPlayerProfile } from '../../services/players';
import type { PlayerProfileResponse, PlayerRosterOption } from '../../types/players';
import { getTeamAbbreviation, getTeamFlagPath } from '../../utils/format';
import { PlayerCompareView } from './PlayerCompareView';

function initials(name: string): string {
  const parts = name.trim().split(/\s+/);
  if (parts.length <= 1) return (parts[0]?.slice(0, 2) ?? '?').toUpperCase();
  return `${parts[0]?.[0] ?? ''}${parts[parts.length - 1]?.[0] ?? ''}`.toUpperCase();
}

function fmtRatio(val: number | null, digits = 2): string {
  return val === null ? '—' : val.toFixed(digits);
}

export interface PlayerProfileDrawerProps {
  readonly liveDeliveries: readonly PublicBall[];
  readonly connectionStatus: ConnectionStatus;
  readonly gapDetected: boolean;
  readonly scorecard: ScorecardResponse;
  readonly matchId: string;
  readonly playerId: string | null;
  readonly comparePlayerId: string | null;
  readonly currentSeq: number;
  readonly currentCycleNumber: number | null;
  readonly roster: readonly PlayerRosterOption[];
  readonly onClose: () => void;
  readonly onSelectPlayer: (playerId: string) => void;
  readonly onSelectCompare: (compareId: string | null) => void;
  readonly onSwapPlayers?: (nextPrimaryId: string, nextCompareId: string) => void;
}

export function PlayerProfileDrawer({
  matchId,
  liveDeliveries,
  connectionStatus,
  gapDetected,
  playerId,
  comparePlayerId,
  scorecard,
  currentSeq,
  currentCycleNumber,
  roster,
  onClose,
  onSelectPlayer,
  onSelectCompare,
  onSwapPlayers,
}: PlayerProfileDrawerProps) {
  const [limit, setLimit] = useState<5 | 10>(5);
  const [loadedProfile, setProfile] = useState<PlayerProfileResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [retryToken, setRetryToken] = useState(0);

  const [loadedComparison, setCompareProfile] = useState<PlayerProfileResponse | null>(null);
  const [compareLoading, setCompareLoading] = useState(false);
  const [compareRetry, setCompareRetry] = useState(0);
  const [compareError, setCompareError] = useState<string | null>(null);

  const closeBtnRef = useRef<HTMLButtonElement>(null);

  const dialog = useRef<HTMLDialogElement>(null);
  const open = Boolean(playerId);
  useEffect(() => {
    const node = dialog.current;
    if (!open || !node) return;
    const previous = document.activeElement;
    const overflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    node.showModal();
    closeBtnRef.current?.focus();
    return () => {
      node.close();
      document.body.style.overflow = overflow;
      if (previous instanceof HTMLElement && previous.isConnected)
        previous.focus({ preventScroll: true });
    };
  }, [open]);

  // Fetch primary player profile on demand; refresh on player/limit/cycle rollover
  useEffect(() => {
    if (!playerId) {
      setProfile(null);
      setError(null);
      return;
    }
    const controller = new AbortController();
    let active = true;
    setLoading(true);
    setError(null);

    void fetchPlayerProfile(matchId, playerId, { limit, signal: controller.signal })
      .then((res) => {
        if (!active) return;
        setProfile(res);
      })
      .catch((err: unknown) => {
        if (!active || controller.signal.aborted) return;
        setError(err instanceof Error ? err.message : 'Unable to load player profile.');
        setProfile(null);
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
      controller.abort();
    };
  }, [matchId, playerId, limit, currentCycleNumber, retryToken]);

  // Fetch secondary comparison profile when comparing
  useEffect(() => {
    if (!playerId || !comparePlayerId || comparePlayerId === playerId) {
      setCompareProfile(null);
      setCompareError(null);
      return;
    }
    const controller = new AbortController();
    let active = true;
    setCompareLoading(true);
    setCompareError(null);

    void fetchPlayerProfile(matchId, comparePlayerId, { limit, signal: controller.signal })
      .then((res) => {
        if (!active) return;
        setCompareProfile(res);
      })
      .catch((err: unknown) => {
        if (!active || controller.signal.aborted) return;
        setCompareError(err instanceof Error ? err.message : 'Unable to load comparison player.');
        setCompareProfile(null);
      })
      .finally(() => {
        if (active) setCompareLoading(false);
      });

    return () => {
      active = false;
      controller.abort();
    };
  }, [matchId, playerId, comparePlayerId, limit, currentCycleNumber, compareRetry]);

  if (!playerId) return null;

  const profile = withLiveFigures(loadedProfile, playerId, scorecard);
  const compareProfile = withLiveFigures(loadedComparison, comparePlayerId, scorecard);
  const isIndia = profile?.player.teamId === 'india';
  const flagPath = profile ? getTeamFlagPath(profile.player.teamName) : null;
  const accentColor = isIndia ? '#3b82f6' : '#eab308';

  return (
    <dialog
      ref={dialog}
      aria-label={profile ? profile.player.name + ' profile' : 'Player profile'}
      className="fixed inset-0 m-0 h-dvh w-full max-h-none max-w-none bg-transparent p-0 open:flex justify-end backdrop:bg-[#040b1b]/65 backdrop:backdrop-blur-[2px]"
      onKeyDown={(e) => {
        if (e.key !== 'Tab') return;
        const controls = Array.from(
          e.currentTarget.querySelectorAll<HTMLElement>(
            'button:enabled,input:enabled,a[href],select:enabled,[tabindex="0"]',
          ),
        ).filter((el) => el.getClientRects().length > 0);
        const first = controls[0],
          last = controls.at(-1);
        if (first && last && document.activeElement === (e.shiftKey ? first : last)) {
          e.preventDefault();
          (e.shiftKey ? last : first).focus();
        }
      }}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="flex h-dvh w-full flex-col overflow-hidden bg-[var(--surface)] text-[var(--text-primary)] shadow-2xl sm:max-w-[560px] sm:border-l sm:border-[var(--border-strong)]">
        {/* Sticky broadcast header */}
        <div
          className="kb-arena safe-pad-top shrink-0 border-b border-[var(--border)] bg-[var(--navy-deep)] px-4 pt-3.5 pb-4 text-white sm:px-5"
          style={{
            borderTop: `3px solid ${accentColor}`,
            paddingTop: 'max(14px, env(safe-area-inset-top))',
          }}
        >
          <div className="flex items-start justify-between gap-3">
            <div className="flex min-w-0 items-center gap-3">
              <div
                aria-hidden="true"
                className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl border border-white/20 bg-white/10 font-display text-[20px] font-extrabold"
              >
                {profile
                  ? /\d+$/.test(profile.player.id)
                    ? '#' + Number(profile.player.id.match(/\d+$/)?.[0])
                    : initials(profile.player.name)
                  : '—'}
              </div>
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  {flagPath && (
                    <img
                      src={flagPath}
                      alt=""
                      aria-hidden="true"
                      width={22}
                      height={15}
                      className="h-[15px] w-[22px] rounded-[3px] border border-white/20 object-cover"
                    />
                  )}
                  <span className="text-[11px] font-bold uppercase tracking-[0.12em] text-[#c5f64a]">
                    {profile ? profile.player.teamName : 'Loading'}
                  </span>
                </div>
                <h2 className="mt-0.5 break-words font-display text-[26px] leading-tight font-extrabold uppercase">
                  {profile ? profile.player.name : playerId}
                </h2>
                {profile && (
                  <p className="text-[12px] text-slate-300 capitalize">
                    {profile.player.role.replace('_', ' ')}
                    {profile.player.bowlingStyle
                      ? ` · ${profile.player.bowlingStyle.replace(/_/g, ' ')}`
                      : ''}
                    {' · '}
                    <span className="text-slate-400">Simulated</span>
                  </p>
                )}
              </div>
            </div>

            <button
              ref={closeBtnRef}
              type="button"
              onClick={onClose}
              aria-label="Close player profile"
              className="inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center rounded-full border border-white/20 bg-white/10 text-white hover:bg-white/20 cursor-pointer"
            >
              <X size={18} aria-hidden="true" />
            </button>
          </div>
        </div>

        {/* Single scrollable body */}
        <div className="safe-pad-bottom flex-1 overflow-y-auto px-4 py-4 sm:px-5">
          {loading && !profile && (
            <div className="py-12 text-center text-[14px] text-[var(--text-secondary)]">
              Loading player profile…
            </div>
          )}

          {error && (
            <div
              role="alert"
              className="space-y-3 rounded-xl border border-[var(--danger-border)] bg-[var(--danger-soft)] p-4 text-[13.5px] text-[var(--danger)]"
            >
              <p>{error}</p>
              <button
                type="button"
                onClick={() => setRetryToken((t) => t + 1)}
                className="inline-flex min-h-10 items-center gap-1.5 rounded-[10px] border border-[var(--border-strong)] bg-[var(--surface)] px-3 text-[13px] font-semibold text-[var(--text-primary)] cursor-pointer"
              >
                <RotateCcw size={14} aria-hidden="true" />
                Retry
              </button>
            </div>
          )}

          {profile && comparePlayerId !== null && (
            <PlayerCompareView
              primary={profile}
              secondary={compareProfile}
              secondaryLoading={compareLoading}
              secondaryError={compareError}
              onRetry={() => setCompareRetry((v) => v + 1)}
              roster={roster}
              limit={limit}
              onChangeLimit={setLimit}
              onSelectOpponent={(id) => onSelectCompare(id)}
              onSwap={() => {
                if (!compareProfile) return;
                const oldPrimary = profile.player.id;
                const oldSecondary = compareProfile.player.id;
                if (onSwapPlayers) {
                  onSwapPlayers(oldSecondary, oldPrimary);
                } else {
                  onSelectPlayer(oldSecondary);
                  onSelectCompare(oldPrimary);
                }
              }}
              onBack={() => onSelectCompare(null)}
            />
          )}

          {profile && comparePlayerId === null && (
            <div className="space-y-5">
              {/* Actions row */}
              <div className="flex flex-wrap items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={() => {
                    const fallback = roster.find((p) => p.id !== profile.player.id);
                    onSelectCompare(fallback?.id ?? '');
                  }}
                  className="inline-flex min-h-10 items-center gap-1.5 rounded-[10px] border border-[var(--border-strong)] bg-[var(--surface-muted)] px-3 text-[13px] font-semibold text-[var(--text-primary)] hover:bg-[var(--surface-hover)] cursor-pointer"
                >
                  <GitCompareArrows size={15} aria-hidden="true" />
                  Compare player
                </button>

                <span className="text-[11px] font-medium text-[var(--text-muted)] tabular-nums">
                  Seq #{profile.match.asOfSeq}
                  {currentSeq > profile.match.asOfSeq ? ' · Updating' : ''}
                </span>
              </div>

              {/* This Match section */}
              <section aria-label="This match statistics" className="space-y-2.5">
                <div className="flex items-center justify-between">
                  <h3 className="text-[12px] font-bold uppercase tracking-[0.1em] text-[var(--text-muted)]">
                    This match
                  </h3>
                  {profile.thisMatch?.cycleNumber && (
                    <span className="text-[11.5px] text-[var(--text-muted)] tabular-nums">
                      Cycle {profile.thisMatch.cycleNumber} vs {profile.thisMatch.opponentTeamName}
                    </span>
                  )}
                </div>

                {!profile.thisMatch ||
                (!profile.thisMatch.batting.didBat && !profile.thisMatch.bowling.didBowl) ? (
                  <p className="rounded-xl border border-[var(--border)] bg-[var(--surface-muted)]/60 p-3.5 text-[13.5px] text-[var(--text-secondary)]">
                    Has not batted or bowled yet in the current match cycle.
                  </p>
                ) : (
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-[repeat(auto-fit,minmax(190px,1fr))]">
                    {profile.thisMatch.batting.didBat && (
                      <div className="rounded-xl border border-[var(--border)] bg-[var(--surface-muted)]/60 p-3.5">
                        <p className="text-[11px] font-bold uppercase tracking-[0.1em] text-[var(--text-muted)]">
                          Batting {profile.thisMatch.isOnStrike ? '· On strike' : ''}
                        </p>
                        <p className="mt-1 font-display text-[30px] leading-none font-extrabold tabular-nums">
                          {profile.thisMatch.batting.runs}
                          {!profile.thisMatch.batting.isOut ? '*' : ''}
                          <span className="ml-1.5 text-[16px] font-semibold text-[var(--text-muted)]">
                            ({profile.thisMatch.batting.ballsFaced})
                          </span>
                        </p>
                        <p className="mt-2 text-[12px] text-[var(--text-secondary)] tabular-nums">
                          {profile.thisMatch.batting.fours}×4 · {profile.thisMatch.batting.sixes}×6
                          · SR {fmtRatio(profile.thisMatch.batting.strikeRate, 1)}
                        </p>
                      </div>
                    )}

                    {profile.thisMatch.bowling.didBowl && (
                      <div className="rounded-xl border border-[var(--border)] bg-[var(--surface-muted)]/60 p-3.5">
                        <p className="text-[11px] font-bold uppercase tracking-[0.1em] text-[var(--text-muted)]">
                          Bowling {profile.thisMatch.isCurrentBowler ? '· Active' : ''}
                        </p>
                        <p className="mt-1 font-display text-[30px] leading-none font-extrabold tabular-nums">
                          {profile.thisMatch.bowling.wickets}/
                          {profile.thisMatch.bowling.runsConceded}
                          <span className="ml-1.5 text-[16px] font-semibold text-[var(--text-muted)]">
                            ({profile.thisMatch.bowling.overs})
                          </span>
                        </p>
                        <p className="mt-2 text-[12px] text-[var(--text-secondary)] tabular-nums">
                          Econ {fmtRatio(profile.thisMatch.bowling.economy, 2)} · Wd{' '}
                          {profile.thisMatch.bowling.wides} · Nb {profile.thisMatch.bowling.noBalls}
                        </p>
                      </div>
                    )}
                  </div>
                )}
              </section>

              <PlayerTracking
                playerId={playerId}
                matchId={matchId}
                cycleId={scorecard.match.cycleId}
                liveDeliveries={liveDeliveries}
                connectionStatus={connectionStatus}
                gapDetected={gapDetected}
              />
              {/* Recent Form section */}
              <section aria-label="Recent simulated form" className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="text-[12px] font-bold uppercase tracking-[0.1em] text-[var(--text-muted)]">
                      Recent form (simulated)
                    </h3>
                    <p className="text-[11.5px] text-[var(--text-muted)]">
                      Sample: {profile.scope.completedCyclesSampled} completed{' '}
                      {profile.scope.completedCyclesSampled === 1 ? 'cycle' : 'cycles'}
                    </p>
                  </div>
                  <div className="inline-flex rounded-[10px] border border-[var(--border)] bg-[var(--surface-muted)] p-0.5">
                    {([5, 10] as const).map((val) => (
                      <button
                        key={val}
                        type="button"
                        onClick={() => setLimit(val)}
                        aria-pressed={limit === val}
                        className={`min-h-11 rounded-[8px] px-2.5 text-[12px] font-semibold cursor-pointer ${
                          limit === val
                            ? 'bg-[var(--surface)] text-[var(--text-primary)] shadow-xs'
                            : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                        }`}
                      >
                        Last {val}
                      </button>
                    ))}
                  </div>
                </div>

                <PlayerForm profile={profile} />
                <div className="grid grid-cols-2 gap-2.5 text-[12.5px] tabular-nums sm:grid-cols-4">
                  <div className="rounded-lg border border-[var(--border)] bg-[var(--surface-muted)]/50 p-2.5">
                    <p className="text-[10.5px] font-semibold uppercase text-[var(--text-muted)]">
                      Runs
                    </p>
                    <p className="mt-0.5 font-display text-[20px] font-bold">
                      {profile.recentForm.totals.batting.innings > 0
                        ? profile.recentForm.totals.batting.runs
                        : '—'}
                    </p>
                  </div>
                  <div className="rounded-lg border border-[var(--border)] bg-[var(--surface-muted)]/50 p-2.5">
                    <p className="text-[10.5px] font-semibold uppercase text-[var(--text-muted)]">
                      Bat Avg / SR
                    </p>
                    <p className="mt-0.5 font-display text-[17px] font-bold">
                      {fmtRatio(profile.recentForm.totals.batting.average, 1)} /{' '}
                      {fmtRatio(profile.recentForm.totals.batting.strikeRate, 0)}
                    </p>
                  </div>
                  <div className="rounded-lg border border-[var(--border)] bg-[var(--surface-muted)]/50 p-2.5">
                    <p className="text-[10.5px] font-semibold uppercase text-[var(--text-muted)]">
                      Wickets
                    </p>
                    <p className="mt-0.5 font-display text-[20px] font-bold">
                      {profile.recentForm.totals.bowling.innings > 0
                        ? profile.recentForm.totals.bowling.wickets
                        : '—'}
                    </p>
                  </div>
                  <div className="rounded-lg border border-[var(--border)] bg-[var(--surface-muted)]/50 p-2.5">
                    <p className="text-[10.5px] font-semibold uppercase text-[var(--text-muted)]">
                      Best / Econ
                    </p>
                    <p className="mt-0.5 font-display text-[17px] font-bold">
                      {profile.recentForm.totals.bowling.bestFigures?.label ?? '—'} /{' '}
                      {fmtRatio(profile.recentForm.totals.bowling.economy, 1)}
                    </p>
                  </div>
                </div>

                {profile.recentForm.matches.length === 0 ? (
                  <p className="rounded-xl border border-[var(--border)] bg-[var(--surface-muted)]/60 p-3.5 text-[13.5px] text-[var(--text-secondary)]">
                    No completed simulated cycles yet.
                  </p>
                ) : (
                  <div className="space-y-2">
                    {[...profile.recentForm.matches].reverse().map((m) => (
                      <div
                        key={m.cycleId}
                        className="flex items-center justify-between gap-3 rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3.5 py-2.5 text-[13px] tabular-nums"
                      >
                        <div className="min-w-0">
                          <p className="font-semibold text-[var(--text-primary)]">
                            Cycle {m.cycleNumber} vs {getTeamAbbreviation(m.opponentTeamName)}
                          </p>
                          {m.resultDescription && (
                            <p className="truncate text-[11.5px] text-[var(--text-muted)]">
                              {m.resultDescription}
                            </p>
                          )}
                        </div>
                        <div className="shrink-0 text-right">
                          <p className="font-semibold text-[var(--text-primary)]">
                            {m.batting.didBat
                              ? `${m.batting.runs}${!m.batting.isOut ? '*' : ''} (${m.batting.ballsFaced})`
                              : 'DNB'}
                          </p>
                          <p className="text-[11.5px] text-[var(--text-secondary)]">
                            {m.bowling.didBowl
                              ? `${m.bowling.wickets}/${m.bowling.runsConceded} (${m.bowling.overs})`
                              : 'Did not bowl'}
                          </p>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </section>
            </div>
          )}
        </div>
      </div>
    </dialog>
  );
}
