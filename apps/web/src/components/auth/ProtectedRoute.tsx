import type { ReactNode } from 'react';
import type { UserRole } from '@krikbuzz/shared';
import { ArrowLeft, ShieldAlert } from 'lucide-react';
import { Link, Navigate, useLocation } from 'react-router-dom';
import { useAuth } from '../../hooks/useAuth';
import { SeamSpinner } from '../brand/BrandLogo';
import { ErrorState } from '../common/ErrorState';
import { AppLayout } from '../layout/AppLayout';

export interface ProtectedRouteProps {
  children: ReactNode;
  requiredRole?: UserRole;
}

export function ProtectedRoute({ children, requiredRole }: ProtectedRouteProps) {
  const { status, isAuthenticated, user, token, sessionError, restoreSession } = useAuth();
  const location = useLocation();

  if (status === 'restoring') {
    return (
      <AppLayout>
        <div className="container-shell flex min-h-[55vh] flex-col items-center justify-center py-12 text-center">
          <SeamSpinner size={28} className="text-[var(--primary)]" />
          <p className="mt-3 text-[14px] font-medium text-[var(--text-secondary)]">
            Checking your session…
          </p>
        </div>
      </AppLayout>
    );
  }

  // If a stored token exists but restoration hit a transient network/server error,
  // allow retrying instead of incorrectly redirecting to login.
  if (!isAuthenticated && token && sessionError) {
    return (
      <AppLayout>
        <div className="container-shell max-w-[540px] py-16">
          <ErrorState
            title="Unable to verify session"
            message={sessionError}
            offline={typeof navigator !== 'undefined' && navigator.onLine === false}
            onRetry={() => {
              void restoreSession();
            }}
          />
        </div>
      </AppLayout>
    );
  }

  if (!isAuthenticated || !user) {
    const next = encodeURIComponent(`${location.pathname}${location.search}`);
    return <Navigate to={`/login?next=${next}`} replace />;
  }

  if (requiredRole && user.role !== requiredRole) {
    return (
      <AppLayout>
        <div className="container-shell max-w-[560px] py-14 sm:py-20">
          <section className="surface-card animate-page-enter flex flex-col items-center px-6 py-12 text-center">
            <div className="mb-4 flex h-12 w-12 items-center justify-center rounded-full border border-[var(--danger-border)] bg-[var(--danger-soft)] text-[var(--danger)]">
              <ShieldAlert size={22} aria-hidden="true" />
            </div>
            <h1 className="font-display text-[30px] leading-tight font-extrabold text-[var(--text-primary)] uppercase">
              Access denied
            </h1>
            <p className="mt-2 max-w-[40ch] text-[15px] text-[var(--text-secondary)]">
              Your account ({user.role}) does not have administrator permissions to view this page.
            </p>
            <Link
              to="/"
              className="mt-6 inline-flex min-h-[42px] items-center justify-center gap-2 rounded-[var(--radius-control)] bg-[var(--primary)] px-5 text-[14px] font-semibold text-[var(--primary-contrast)] transition-colors hover:bg-[var(--primary-hover)]"
            >
              <ArrowLeft size={16} aria-hidden="true" />
              Return to Match Centre
            </Link>
          </section>
        </div>
      </AppLayout>
    );
  }

  return <>{children}</>;
}
