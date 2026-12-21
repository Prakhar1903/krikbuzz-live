import type { PublicMatch } from '@krikbuzz/shared';
import { ArrowRight, MapPin, Shield, Trophy, User } from 'lucide-react';
import { Link } from 'react-router-dom';
import { useAuth } from '../../hooks/useAuth';
import { MatchStatus } from './MatchStatus';

function GroundEmblem() {
  return (
    <svg width="52" height="36" viewBox="0 0 52 36" fill="none" aria-hidden="true">
      <ellipse
        cx="26"
        cy="18"
        rx="24"
        ry="15"
        fill="var(--surface-muted)"
        stroke="var(--border-strong)"
        strokeWidth="1.2"
      />
      <ellipse
        cx="26"
        cy="18"
        rx="14"
        ry="8.5"
        stroke="var(--border-strong)"
        strokeDasharray="2.5 2.5"
        strokeWidth="1"
      />
      <rect x="23" y="13.5" width="6" height="9" rx="1.5" fill="var(--primary)" opacity="0.28" />
    </svg>
  );
}

export function MatchDetails({ match }: { match: PublicMatch }) {
  const { isAuthenticated, user } = useAuth();

  return (
    <aside className="flex flex-col gap-4">
      {/* Match details panel */}
      <section aria-labelledby="match-details-heading" className="surface-card p-4 sm:p-5">
        <div className="flex items-center justify-between border-b border-[var(--border)] pb-3">
          <h2
            id="match-details-heading"
            className="text-[18px] font-semibold tracking-[-0.01em] text-[var(--text-primary)]"
          >
            Match details
          </h2>
          <GroundEmblem />
        </div>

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

          <div className="flex items-center justify-between gap-4 py-2">
            <dt className="text-[var(--text-muted)]">Match ID</dt>
            <dd className="font-mono text-[13px] font-medium text-[var(--text-secondary)]">
              {match.id}
            </dd>
          </div>
        </dl>
      </section>

      {/* Account invitation for guests, or concise account navigation for signed-in users */}
      {!isAuthenticated ? (
        <section
          aria-labelledby="fan-invite-heading"
          className="relative overflow-hidden rounded-[var(--radius-surface)] border border-[rgba(148,163,184,0.18)] bg-[var(--navy)] p-4 text-white shadow-[var(--shadow-sm)] sm:p-5"
        >
          <svg
            aria-hidden="true"
            viewBox="0 0 320 160"
            fill="none"
            className="pointer-events-none absolute -right-6 -bottom-8 h-40 w-72 opacity-20"
          >
            <path
              d="M10 140C90 100 180 48 310 18"
              stroke="#C5F64A"
              strokeWidth="2"
              strokeDasharray="5 5"
            />
          </svg>

          <div className="relative z-10">
            <h2
              id="fan-invite-heading"
              className="font-display text-[22px] leading-tight font-bold tracking-[0.01em] text-white uppercase"
            >
              Get ready for match day
            </h2>
            <p className="mt-1.5 text-[13.5px] leading-relaxed text-slate-300">
              Create your fan account for predictions and match chat when they launch.
            </p>
            <div className="mt-4 flex flex-wrap items-center gap-2.5">
              <Link
                to="/signup"
                className="inline-flex min-h-[40px] items-center justify-center rounded-[var(--radius-control)] bg-[#c5f64a] px-4 text-[13.5px] font-bold text-[#050d20] transition-transform hover:brightness-95 active:translate-y-[0.5px]"
              >
                Create account
              </Link>
              <Link
                to="/login"
                className="inline-flex min-h-[40px] items-center justify-center rounded-[var(--radius-control)] border border-white/25 px-3.5 text-[13.5px] font-semibold text-white transition-colors hover:bg-white/10"
              >
                Sign in
              </Link>
            </div>
          </div>
        </section>
      ) : (
        <section aria-labelledby="account-summary-heading" className="surface-card p-5">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[10px] bg-[var(--primary-soft)] text-[var(--primary)]">
              {user?.role === 'admin' ? (
                <Shield size={18} aria-hidden="true" />
              ) : (
                <User size={18} aria-hidden="true" />
              )}
            </div>
            <div className="min-w-0">
              <h2
                id="account-summary-heading"
                className="truncate text-[15px] font-semibold text-[var(--text-primary)]"
              >
                Signed in as {user?.name}
              </h2>
              <p className="text-[12.5px] capitalize text-[var(--text-muted)]">
                {user?.role} account
              </p>
            </div>
          </div>
          <div className="mt-4 flex flex-wrap items-center gap-3">
            <Link
              to="/account"
              className="inline-flex items-center gap-1.5 text-[13.5px] font-semibold text-[var(--primary)] transition-colors hover:text-[var(--primary-hover)]"
            >
              View account
              <ArrowRight size={14} aria-hidden="true" />
            </Link>
            {user?.role === 'admin' && (
              <Link
                to="/admin"
                className="inline-flex items-center gap-1.5 text-[13.5px] font-semibold text-[var(--text-secondary)] transition-colors hover:text-[var(--text-primary)]"
              >
                Admin panel
                <ArrowRight size={14} aria-hidden="true" />
              </Link>
            )}
          </div>
        </section>
      )}
    </aside>
  );
}
