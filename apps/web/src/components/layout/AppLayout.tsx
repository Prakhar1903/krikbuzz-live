import { useEffect, useState, type ReactNode } from 'react';
import { WifiOff } from 'lucide-react';
import { Link } from 'react-router-dom';
import { AppHeader } from './AppHeader';

export function AppLayout({ children, focused }: { children: ReactNode; focused?: boolean }) {
  const [isOnline, setIsOnline] = useState<boolean>(() =>
    typeof navigator !== 'undefined' ? navigator.onLine : true,
  );

  useEffect(() => {
    const handleOnline = () => setIsOnline(true);
    const handleOffline = () => setIsOnline(false);

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  return (
    <div className="flex min-h-dvh flex-col bg-[var(--background)] text-[var(--text-primary)]">
      <a href="#main-content" className="skip-link">
        Skip to content
      </a>

      {!focused && <AppHeader />}

      {!isOnline && (
        <div
          role="status"
          aria-live="polite"
          className="border-b border-[var(--warning-border)] bg-[var(--warning-soft)] text-[var(--warning)]"
        >
          <div className="container-shell flex items-center gap-2 py-2 text-[13.5px] font-medium">
            <WifiOff size={15} aria-hidden="true" className="shrink-0" />
            <span>You&apos;re offline. Check your connection to load the latest match details.</span>
          </div>
        </div>
      )}

      <main id="main-content" className="flex-1">
        {children}
      </main>

      {!focused && (
        <footer className="safe-pad-bottom mt-12 border-t border-[var(--border)] bg-[var(--surface)]/60">
          <div className="container-shell flex flex-col items-start justify-between gap-3 py-5 text-[13px] text-[var(--text-muted)] sm:flex-row sm:items-center">
            <p>
              <strong className="font-semibold text-[var(--text-secondary)]">Krikbuzz Live</strong>
              <span aria-hidden="true"> · </span>
              Simulated match centre for demonstration.
            </p>
            <div className="flex items-center gap-4">
              <Link
                to="/"
                className="inline-flex min-h-[28px] items-center transition-colors hover:text-[var(--text-primary)]"
              >
                Match Centre
              </Link>
              <Link
                to="/account"
                className="inline-flex min-h-[28px] items-center transition-colors hover:text-[var(--text-primary)]"
              >
                Account
              </Link>
            </div>
          </div>
        </footer>
      )}
    </div>
  );
}
