import { Link, NavLink } from 'react-router-dom';
import { useAuth } from '../../hooks/useAuth';
import { BrandLogo } from '../brand/BrandLogo';
import { ThemeToggle } from '../common/ThemeToggle';
import { AccountMenu } from './AccountMenu';

export function AppHeader() {
  const { status, isAuthenticated } = useAuth();

  return (
    <header className="safe-pad-top sticky top-0 z-40 border-b border-[var(--border)] bg-[var(--header-bg)] backdrop-blur-md">
      <div className="container-shell flex h-[64px] items-center justify-between gap-3 sm:h-[68px]">
        <div className="flex min-w-0 items-center gap-7">
          <Link
            to="/"
            aria-label="Krikbuzz Live home"
            className="inline-flex shrink-0 items-center rounded-[8px] py-1"
          >
            <BrandLogo compact className="sm:hidden" />
            <span className="hidden sm:inline-flex">
              <BrandLogo />
            </span>
          </Link>

          <nav aria-label="Primary" className="hidden items-center gap-1 md:flex">
            <NavLink
              to="/"
              end
              className={({ isActive }) =>
                `relative inline-flex h-[68px] items-center px-3 text-[14px] font-medium transition-colors ${
                  isActive
                    ? 'text-[var(--text-primary)] after:absolute after:right-3 after:bottom-0 after:left-3 after:h-[2.5px] after:rounded-t-full after:bg-[var(--primary)]'
                    : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                }`
              }
            >
              Match Centre
            </NavLink>
          </nav>
        </div>

        <div className="flex shrink-0 items-center gap-2 sm:gap-2.5">
          <ThemeToggle />

          {status === 'restoring' ? (
            <div
              aria-label="Checking session"
              className="skeleton-block h-10 w-[88px] rounded-[var(--radius-control)] sm:w-[132px]"
            />
          ) : isAuthenticated ? (
            <AccountMenu />
          ) : (
            <div className="flex items-center gap-2">
              <Link
                to="/login"
                className="inline-flex min-h-[40px] items-center justify-center rounded-[var(--radius-control)] border border-[var(--border)] bg-[var(--surface)] px-3 text-[13.5px] font-semibold text-[var(--text-primary)] transition-colors hover:bg-[var(--surface-hover)] sm:border-transparent sm:bg-transparent sm:px-3.5 sm:text-[14px] sm:text-[var(--text-secondary)] sm:hover:text-[var(--text-primary)]"
              >
                Sign in
              </Link>
              <Link
                to="/signup"
                className="hidden min-h-[40px] items-center justify-center rounded-[var(--radius-control)] bg-[var(--primary)] px-4 text-[14px] font-semibold text-[var(--primary-contrast)] transition-colors hover:bg-[var(--primary-hover)] sm:inline-flex"
              >
                Join free
              </Link>
            </div>
          )}
        </div>
      </div>
    </header>
  );
}
