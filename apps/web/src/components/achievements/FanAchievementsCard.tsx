import { useEffect, useState } from 'react';
import { Award, CheckCircle2, Flame, Lock, Target, Trophy } from 'lucide-react';
import { fetchFanAchievements } from '../../services/players';
import type { AchievementId, FanAchievementSummary } from '../../types/players';

function AchievementIcon({ id, earned }: { id: AchievementId; earned: boolean }) {
  const cls = earned ? 'text-[#c5f64a]' : 'text-[var(--text-muted)]';
  switch (id) {
    case 'first_call':
      return <CheckCircle2 size={18} aria-hidden="true" className={cls} />;
    case 'on_target':
      return <Target size={18} aria-hidden="true" className={cls} />;
    case 'hat_trick':
      return <Flame size={18} aria-hidden="true" className={cls} />;
    case 'perfect_ten':
      return <Trophy size={18} aria-hidden="true" className={cls} />;
  }
}

export interface FanAchievementsCardProps {
  readonly matchId: string;
  readonly token: string | null;
}

export function FanAchievementsCard({ matchId, token }: FanAchievementsCardProps) {
  const [retry, setRetry] = useState(0);
  const [summary, setSummary] = useState<FanAchievementSummary | null>(null);
  const [loading, setLoading] = useState(Boolean(token));
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!token) {
      setSummary(null);
      setError(null);
      return;
    }

    const controller = new AbortController();
    let active = true;
    setLoading(true);
    setError(null);

    void fetchFanAchievements(matchId, token, { signal: controller.signal })
      .then((data) => {
        if (active) setSummary(data);
      })
      .catch((err: unknown) => {
        if (!active || controller.signal.aborted) return;
        setError(err instanceof Error ? err.message : 'Unable to load achievements.');
        setSummary(null);
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
      controller.abort();
    };
  }, [matchId, token, retry]);

  return (
    <section className="surface-card p-5 sm:p-6" aria-labelledby="fan-achievements-heading">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Award size={18} aria-hidden="true" className="text-[var(--primary)]" />
          <h2
            id="fan-achievements-heading"
            className="text-[16px] font-semibold text-[var(--text-primary)]"
          >
            Trophy cabinet
          </h2>
        </div>
        <span className="rounded-full border border-[var(--border)] bg-[var(--surface-muted)] px-2 py-0.5 text-[11px] font-semibold text-[var(--text-muted)]">
          Private
        </span>
      </div>

      {loading && !summary && (
        <p className="mt-3 text-[13.5px] text-[var(--text-secondary)]">Loading progress…</p>
      )}

      {error && (
        <p role="alert" className="mt-3 text-[13.5px] text-[var(--danger)]">
          {error}{' '}
          <button className="ml-2 min-h-11 underline" onClick={() => setRetry((v) => v + 1)}>
            Retry achievements
          </button>
        </p>
      )}

      {summary && (
        <div className="mt-4 space-y-4">
          <div className="rounded-xl bg-[#0b1b34] p-4 text-white">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-display text-xl font-bold uppercase text-[#c5f64a]">
                Fan level {summary.achievements.filter((a) => a.earned).length}
              </span>
              <span className="text-xs">One level per trophy</span>
            </div>
            <div className="mt-2 flex gap-1.5" aria-hidden="true">
              {summary.achievements.map((a, i) => (
                <span
                  key={a.id}
                  className={
                    'h-1.5 flex-1 rounded-full ' +
                    (i < summary.achievements.filter((t) => t.earned).length
                      ? 'bg-[#c5f64a]'
                      : 'bg-white/15')
                  }
                />
              ))}
            </div>
          </div>
          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
            <div className="rounded-xl border border-[var(--border)] bg-[var(--surface-muted)]/60 p-3">
              <p className="text-[11px] font-semibold uppercase text-[var(--text-muted)]">
                Current streak
              </p>
              <p className="mt-0.5 font-display text-[26px] leading-none font-extrabold tabular-nums text-[var(--text-primary)]">
                {summary.currentStreak}
              </p>
            </div>
            <div className="rounded-xl border border-[var(--border)] bg-[var(--surface-muted)]/60 p-3">
              <p className="text-[11px] font-semibold uppercase text-[var(--text-muted)]">
                Best streak
              </p>
              <p className="mt-0.5 font-display text-[26px] leading-none font-extrabold tabular-nums text-[var(--primary)]">
                {summary.bestStreak}
              </p>
            </div>
            <div className="rounded-xl border border-[var(--border)] bg-[var(--surface-muted)]/60 p-3">
              <p className="text-[11px] font-semibold uppercase text-[var(--text-muted)]">
                Exact picks
              </p>
              <p className="mt-0.5 font-display text-[26px] leading-none font-extrabold tabular-nums text-[var(--text-primary)]">
                {summary.exactCount}
              </p>
            </div>
            <div className="rounded-xl border border-[var(--border)] bg-[var(--surface-muted)]/60 p-3">
              <p className="text-[11px] font-semibold uppercase text-[var(--text-muted)]">
                Settled
              </p>
              <p className="mt-0.5 font-display text-[26px] leading-none font-extrabold tabular-nums text-[var(--text-primary)]">
                {summary.settledCount}
              </p>
            </div>
          </div>

          <p className="text-[12.5px] leading-relaxed text-[var(--text-secondary)]">
            {summary.streakExplanation}
          </p>

          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
            {summary.achievements.map((item) => (
              <div
                key={item.id}
                className={`flex items-start gap-3 rounded-xl border p-3.5 ${
                  item.earned
                    ? 'border-[#c5f64a]/45 bg-[#081632] text-white'
                    : 'border-[var(--border)] bg-[var(--surface-muted)]/40 text-[var(--text-primary)]'
                }`}
              >
                <span
                  className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ${
                    item.earned
                      ? 'bg-[#c5f64a]/15 border border-[#c5f64a]/35'
                      : 'bg-[var(--surface)] border border-[var(--border)]'
                  }`}
                >
                  <AchievementIcon id={item.id} earned={item.earned} />
                </span>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-[14px] font-semibold">{item.title}</p>
                    {item.earned ? (
                      <span className="rounded-full bg-[#c5f64a]/20 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-[#c5f64a]">
                        Earned
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1 text-[11px] font-medium text-[var(--text-muted)] tabular-nums">
                        <Lock size={11} aria-hidden="true" />
                        {item.progress}/{item.target}
                      </span>
                    )}
                  </div>
                  <p
                    className={`mt-0.5 text-[12px] ${
                      item.earned ? 'text-slate-300' : 'text-[var(--text-secondary)]'
                    }`}
                  >
                    {item.criteria}
                  </p>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </section>
  );
}
