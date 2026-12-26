import { ArrowLeft, LogOut, Mail, Shield, User } from 'lucide-react';
import { Link, useNavigate } from 'react-router-dom';
import { Button } from '../components/common/Button';
import { AppLayout } from '../components/layout/AppLayout';
import { useAuth } from '../hooks/useAuth';
import { useTheme } from '../hooks/useTheme';
import { getInitials } from '../utils/format';

export function AccountPage() {
  const { user, logout } = useAuth();
  const { preference, resolvedTheme, setThemePreference } = useTheme();
  const navigate = useNavigate();

  if (!user) return null;

  const initials = getInitials(user.name);

  const handleSignOut = () => {
    logout();
    navigate('/', { replace: true });
  };

  return (
    <AppLayout>
      <div className="container-shell max-w-[780px] py-7 sm:py-10">
        <div className="mb-6 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <Link
              to="/"
              className="mb-2 inline-flex min-h-[28px] items-center gap-1.5 text-[13.5px] font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
            >
              <ArrowLeft size={15} aria-hidden="true" />
              Back to Match Centre
            </Link>
            <h1 className="font-display text-[30px] leading-none font-extrabold text-[var(--text-primary)] uppercase sm:text-[34px]">
              My Account
            </h1>
          </div>

          <Button variant="danger" size="md" onClick={handleSignOut}>
            <LogOut size={16} aria-hidden="true" />
            Sign out
          </Button>
        </div>

        <div className="animate-page-enter space-y-5">
          {/* Identity card */}
          <section className="surface-card p-5 sm:p-6">
            <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex items-center gap-4">
                <div
                  aria-hidden="true"
                  className="flex h-16 w-16 shrink-0 items-center justify-center rounded-[14px] bg-[var(--navy)] font-display text-[26px] font-extrabold tracking-[0.04em] text-[#c5f64a]"
                >
                  {initials}
                </div>
                <div className="min-w-0">
                  <h2 className="truncate text-[20px] font-semibold text-[var(--text-primary)]">
                    {user.name}
                  </h2>
                  <p className="truncate text-[14px] text-[var(--text-secondary)]">{user.email}</p>
                </div>
              </div>

              <span className="inline-flex w-fit items-center gap-1.5 rounded-[7px] border border-[var(--border-strong)] bg-[var(--surface-muted)] px-2.5 py-1 text-[12px] font-semibold tracking-[0.06em] text-[var(--text-secondary)] uppercase">
                {user.role === 'admin' ? (
                  <Shield size={13} aria-hidden="true" className="text-[var(--primary)]" />
                ) : (
                  <User size={13} aria-hidden="true" />
                )}
                {user.role}
              </span>
            </div>

            <dl className="mt-6 divide-y divide-[var(--border)] border-t border-[var(--border)] text-[14px]">
              <div className="flex flex-col gap-1 py-3 sm:flex-row sm:items-center sm:justify-between">
                <dt className="inline-flex items-center gap-2 text-[var(--text-muted)]">
                  <User size={14} aria-hidden="true" />
                  Display name
                </dt>
                <dd className="font-medium text-[var(--text-primary)]">{user.name}</dd>
              </div>

              <div className="flex flex-col gap-1 py-3 sm:flex-row sm:items-center sm:justify-between">
                <dt className="inline-flex items-center gap-2 text-[var(--text-muted)]">
                  <Mail size={14} aria-hidden="true" />
                  Email address
                </dt>
                <dd className="font-medium text-[var(--text-primary)]">{user.email}</dd>
              </div>

              <div className="flex flex-col gap-1 py-3 sm:flex-row sm:items-center sm:justify-between">
                <dt className="inline-flex items-center gap-2 text-[var(--text-muted)]">
                  <Shield size={14} aria-hidden="true" />
                  Account role
                </dt>
                <dd className="font-medium capitalize text-[var(--text-primary)]">{user.role}</dd>
              </div>
            </dl>
          </section>

          {/* Appearance preference */}
          <section className="surface-card p-5 sm:p-6">
            <h2 className="text-[16px] font-semibold text-[var(--text-primary)]">Appearance</h2>
            <p className="mt-1 text-[13.5px] text-[var(--text-secondary)]">
              Choose how Krikbuzz Live looks on this browser. System follows your device setting
              (currently {resolvedTheme}).
            </p>
            <div
              role="radiogroup"
              aria-label="Theme preference"
              className="mt-4 grid grid-cols-3 gap-2 sm:max-w-[360px]"
            >
              {(['system', 'light', 'dark'] as const).map((option) => {
                const selected = preference === option;
                return (
                  <button
                    key={option}
                    type="button"
                    role="radio"
                    aria-checked={selected}
                    onClick={() => setThemePreference(option)}
                    className={`min-h-[40px] rounded-[var(--radius-control)] border text-[13.5px] font-semibold capitalize transition-colors cursor-pointer ${
                      selected
                        ? 'border-[var(--primary)] bg-[var(--primary-soft)] text-[var(--primary)]'
                        : 'border-[var(--border-strong)] bg-[var(--surface)] text-[var(--text-secondary)] hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)]'
                    }`}
                  >
                    {option}
                  </button>
                );
              })}
            </div>
          </section>

          {user.role === 'admin' && (
            <section className="flex flex-wrap items-center gap-3">
              <Link
                to="/admin"
                className="inline-flex min-h-[42px] items-center justify-center gap-2 rounded-[var(--radius-control)] bg-[var(--primary)] px-4 text-[14px] font-semibold text-[var(--primary-contrast)] transition-colors hover:bg-[var(--primary-hover)]"
              >
                <Shield size={15} aria-hidden="true" />
                Open Admin Panel
              </Link>
            </section>
          )}
        </div>
      </div>
    </AppLayout>
  );
}
