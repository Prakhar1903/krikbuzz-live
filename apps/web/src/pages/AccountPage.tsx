import { DEMO_MATCH_ID } from '@krikbuzz/shared';
import { useEffect, useState } from 'react';
import { ArrowLeft, LogOut, Shield, Monitor, Sun, Moon, Ticket } from 'lucide-react';
import { Link, useNavigate } from 'react-router-dom';
import { FanAchievementsCard } from '../components/achievements/FanAchievementsCard';
import { PredictionHistory } from '../components/predictions/PredictionHistory';
import { WicketPushToggle } from '../components/matches/WicketPushToggle';
import { Button } from '../components/common/Button';
import { AppLayout } from '../components/layout/AppLayout';
import { useAuth } from '../hooks/useAuth';
import { useTheme } from '../hooks/useTheme';
import { useWicketPush } from '../hooks/useWicketPush';
import { fetchPersonalLeaderboardStats } from '../services/leaderboard';
import { fetchPredictionState } from '../services/predictions';
import type { PersonalLeaderboardStats, PredictionStateResponse } from '../types/predictions';
import { getInitials } from '../utils/format';

function Passport({ token }: { token: string }) {
  const { user, logout } = useAuth();
  const { preference, setThemePreference } = useTheme();
  const navigate = useNavigate();
  const [stats, setStats] = useState<PersonalLeaderboardStats | null | undefined>();
  const [history, setHistory] = useState<PredictionStateResponse>();
  const [retry, setRetry] = useState(0);
  const [failed, setFailed] = useState(false);
  const [online, setOnline] = useState(navigator.onLine);
  useEffect(() => {
    const sync = () => setOnline(navigator.onLine);
    window.addEventListener('online', sync);
    window.addEventListener('offline', sync);
    return () => {
      window.removeEventListener('online', sync);
      window.removeEventListener('offline', sync);
    };
  }, []);
  const push = useWicketPush({
    matchId: DEMO_MATCH_ID,
    token,
    userId: user?.id ?? null,
    isAuthenticated: true,
    isOnline: online,
  });
  useEffect(() => {
    const controller = new AbortController();
    const options = { token, signal: controller.signal };
    setFailed(false);
    const onError = () => {
      if (!controller.signal.aborted) setFailed(true);
    };
    void fetchPersonalLeaderboardStats(DEMO_MATCH_ID, options)
      .then((d) => {
        if (!controller.signal.aborted) setStats(d.me);
      })
      .catch(onError);
    void fetchPredictionState(DEMO_MATCH_ID, options)
      .then((d) => {
        if (!controller.signal.aborted) setHistory(d);
      })
      .catch(onError);
    return () => controller.abort();
  }, [token, retry, online]);
  if (!user) return null;
  const loading = stats === undefined && !failed;
  return (
    <AppLayout>
      <div className="mx-auto max-w-[1080px] space-y-5 px-4 py-5 sm:px-7 sm:py-8">
        <div className="flex items-center justify-between gap-2">
          <Link to="/" className="inline-flex min-h-11 items-center gap-2 text-sm font-semibold">
            <ArrowLeft size={16} />
            Match Centre
          </Link>
          <Button
            variant="danger"
            size="md"
            onClick={() => {
              logout();
              navigate('/', { replace: true });
            }}
          >
            <LogOut size={16} />
            Sign out
          </Button>
        </div>
        <section className="kb-arena overflow-hidden rounded-3xl border border-white/15 text-white shadow-lg">
          <div className="flex items-center justify-between gap-3 px-5 pt-5 sm:px-8">
            <h1 className="flex items-center gap-2 text-xs font-bold uppercase tracking-[.18em] text-[#c5f64a]">
              <Ticket size={19} />
              Fan passport
            </h1>
            <span className="rounded-full border border-white/25 bg-white/5 px-3 py-1 text-xs capitalize">
              {user.role}
            </span>
          </div>
          <div className="flex items-center gap-4 px-5 py-7 sm:px-8 sm:py-10">
            <div
              aria-hidden="true"
              className="grid size-14 shrink-0 place-items-center rounded-2xl border border-white/30 bg-blue-600 font-display text-2xl font-bold sm:size-20 sm:text-4xl"
            >
              {getInitials(user.name)}
            </div>
            <div className="min-w-0 [overflow-wrap:anywhere]">
              <h2 className="font-display text-3xl font-bold leading-tight sm:text-5xl">
                {user.name}
              </h2>
              <p className="mt-1 text-xs text-slate-300 sm:text-sm">{user.email}</p>
            </div>
          </div>
          <div className="grid grid-cols-3 divide-x divide-white/15 border-t border-dashed border-white/30 bg-[#061126]/65 py-4">
            {[
              ['Rank', stats?.rank ? '#' + stats.rank : '—'],
              ['Points', stats?.points ?? 0],
              [
                'Accuracy',
                !stats || stats.accuracy === null ? '—' : Number(stats.accuracy.toFixed(1)) + '%',
              ],
            ].map(([label, value]) => (
              <div key={label} className="text-center">
                <p className="text-[10px] font-semibold uppercase tracking-widest text-slate-300 sm:text-xs">
                  {label}
                </p>
                <strong className="font-display text-3xl tabular-nums text-[#c5f64a]">
                  {loading ? '…' : stats === undefined ? '—' : value}
                </strong>
              </div>
            ))}
          </div>
        </section>
        {failed && (
          <p role="alert" className="text-sm">
            Some prediction data could not load.{' '}
            <button className="min-h-11 underline" onClick={() => setRetry((n) => n + 1)}>
              Retry stats
            </button>
          </p>
        )}
        <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]">
          <div className="min-w-0 space-y-5">
            <FanAchievementsCard token={token} matchId={DEMO_MATCH_ID} />
            {history ? (
              <PredictionHistory
                recentResults={history.recentResults}
                currentCycleNumber={history.cycleNumber}
              />
            ) : (
              !failed && <p role="status">Loading picks…</p>
            )}
          </div>
          <div className="min-w-0 space-y-5">
            <section className="surface-card p-5">
              <h2 className="font-semibold">Appearance</h2>
              <fieldset className="mt-4 grid grid-cols-3 gap-2">
                <legend className="sr-only">Theme preference</legend>
                {(['system', 'light', 'dark'] as const).map((option, i) => {
                  const Icon = [Monitor, Sun, Moon][i]!;
                  return (
                    <label key={option} className="cursor-pointer">
                      <input
                        className="peer sr-only"
                        type="radio"
                        name="theme"
                        checked={option === preference}
                        onChange={() => setThemePreference(option)}
                      />
                      <span className="flex flex-col items-center gap-2 rounded-xl border border-[var(--border)] p-2 text-xs font-semibold capitalize peer-checked:border-[var(--primary)] peer-checked:bg-[var(--primary-soft)] peer-focus-visible:outline-2">
                        <span
                          className="grid h-9 w-full place-items-center rounded-lg border border-slate-500/30"
                          style={{
                            background: [
                              'linear-gradient(120deg,#f1f5f9 50%,#152748 50%)',
                              '#f1f5f9',
                              '#152748',
                            ][i],
                          }}
                        >
                          <Icon size={19} className={i === 2 ? 'text-white' : 'text-blue-600'} />
                        </span>
                        {option}
                      </span>
                    </label>
                  );
                })}
              </fieldset>
            </section>
            <section className="surface-card p-5">
              <div className="relative flex items-center justify-between gap-2">
                <div>
                  <h2 className="font-semibold">Wicket alerts</h2>
                  <p className="text-xs text-[var(--text-muted)]">
                    {push.status === 'subscribed' ? 'On for this device' : 'Manage this device'}
                  </p>
                </div>
                <WicketPushToggle push={push} />
              </div>
            </section>
            <Link
              to="/?tab=predictions"
              className="flex min-h-12 items-center justify-center rounded-xl bg-[var(--primary)] font-semibold text-[var(--primary-contrast)]"
            >
              Predict the next over →
            </Link>
            {user.role === 'admin' && (
              <Link to="/admin" className="flex gap-2">
                <Shield size={16} />
                Open Admin Panel
              </Link>
            )}
          </div>
        </div>
      </div>
    </AppLayout>
  );
}
export function AccountPage() {
  const { user, token } = useAuth();
  return user && token ? <Passport key={user.id} token={token} /> : null;
}
