import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Activity,
  ArrowLeft,
  Clock,
  Cpu,
  Database,
  Globe,
  RefreshCw,
  Server,
  ShieldAlert,
} from 'lucide-react';
import { Link } from 'react-router-dom';
import { Button } from '../components/common/Button';
import { ErrorState } from '../components/common/ErrorState';
import { Skeleton } from '../components/common/Skeleton';
import { AppLayout } from '../components/layout/AppLayout';
import { useAuth } from '../hooks/useAuth';
import { fetchAdminStatus, type AdminStatusResponse } from '../services/admin';
import { ApiError } from '../services/api';
import { formatUptime } from '../utils/format';

type AdminLoadState =
  | { kind: 'loading' }
  | { kind: 'ready'; data: AdminStatusResponse; checkedAt: Date }
  | { kind: 'forbidden' }
  | { kind: 'error'; message: string; offline: boolean };

export function AdminPage() {
  const { token, expireSession, restoreSession } = useAuth();
  const [state, setState] = useState<AdminLoadState>({ kind: 'loading' });
  const [refreshing, setRefreshing] = useState(false);
  const abortRef = useRef<AbortController | null>(null);

  const loadStatus = useCallback(
    async (isRefresh = false) => {
      if (!token) return;

      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;

      if (isRefresh) {
        setRefreshing(true);
      } else {
        setState({ kind: 'loading' });
      }

      try {
        const data = await fetchAdminStatus(token, controller.signal);
        setState({ kind: 'ready', data, checkedAt: new Date() });
      } catch (error) {
        if (error instanceof DOMException && error.name === 'AbortError') return;

        if (error instanceof ApiError) {
          if (error.kind === 'unauthorized') {
            expireSession('Your session has expired. Sign in to continue.');
            return;
          }
          if (error.kind === 'forbidden') {
            setState({ kind: 'forbidden' });
            // Re-sync current user role from the backend so navigation reflects the change.
            void restoreSession();
            return;
          }
          setState({
            kind: 'error',
            offline:
              error.kind === 'network' && typeof navigator !== 'undefined' && !navigator.onLine,
            message: error.message,
          });
          return;
        }

        setState({
          kind: 'error',
          offline: false,
          message: "Couldn't load system status. Please try again.",
        });
      } finally {
        if (isRefresh) {
          setRefreshing(false);
        }
      }
    },
    [expireSession, restoreSession, token],
  );

  useEffect(() => {
    void loadStatus(false);
    return () => abortRef.current?.abort();
  }, [loadStatus]);

  return (
    <AppLayout>
      <div className="container-shell max-w-[960px] py-7 sm:py-10">
        <div className="mb-6 flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <Link
              to="/"
              className="mb-2 inline-flex min-h-[28px] items-center gap-1.5 text-[13.5px] font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
            >
              <ArrowLeft size={15} aria-hidden="true" />
              Back to Match Centre
            </Link>
            <h1 className="font-display text-[30px] leading-none font-extrabold text-[var(--text-primary)] uppercase sm:text-[34px]">
              Admin Panel
            </h1>
            <p className="mt-1.5 text-[14.5px] text-[var(--text-secondary)]">
              Live backend runtime status retrieved directly from the API.
            </p>
          </div>

          {state.kind === 'ready' && (
            <div className="flex items-center gap-3">
              <span className="text-[12.5px] text-[var(--text-muted)] tabular-nums">
                Checked {state.checkedAt.toLocaleTimeString()}
              </span>
              <Button
                variant="secondary"
                size="sm"
                loading={refreshing}
                onClick={() => void loadStatus(true)}
              >
                {!refreshing && <RefreshCw size={14} aria-hidden="true" />}
                Refresh
              </Button>
            </div>
          )}
        </div>

        {state.kind === 'loading' && (
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {Array.from({ length: 6 }).map((_, index) => (
              <Skeleton key={index} className="h-[108px] w-full rounded-[14px]" />
            ))}
          </div>
        )}

        {state.kind === 'forbidden' && (
          <section className="surface-card flex flex-col items-center px-6 py-12 text-center">
            <div className="mb-4 flex h-12 w-12 items-center justify-center rounded-full border border-[var(--danger-border)] bg-[var(--danger-soft)] text-[var(--danger)]">
              <ShieldAlert size={22} aria-hidden="true" />
            </div>
            <h2 className="font-display text-[28px] font-extrabold text-[var(--text-primary)] uppercase">
              Access denied
            </h2>
            <p className="mt-2 max-w-[40ch] text-[14.5px] text-[var(--text-secondary)]">
              The server denied access to administrator status. Your permissions may have changed.
            </p>
            <Link
              to="/"
              className="mt-6 inline-flex min-h-[42px] items-center justify-center gap-2 rounded-[var(--radius-control)] bg-[var(--primary)] px-5 text-[14px] font-semibold text-[var(--primary-contrast)] transition-colors hover:bg-[var(--primary-hover)]"
            >
              <ArrowLeft size={15} aria-hidden="true" />
              Return to Match Centre
            </Link>
          </section>
        )}

        {state.kind === 'error' && (
          <ErrorState
            title="Could not load admin status"
            message={state.message}
            offline={state.offline}
            retrying={refreshing}
            onRetry={() => void loadStatus(true)}
          />
        )}

        {state.kind === 'ready' && (
          <div className="animate-page-enter grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
            <div className="surface-card p-5">
              <div className="flex items-center justify-between text-[var(--text-muted)]">
                <span className="text-[13px] font-medium">Service health</span>
                <Activity size={16} aria-hidden="true" />
              </div>
              <p className="mt-3 flex items-center gap-2 text-[20px] font-semibold capitalize text-[var(--text-primary)]">
                <span
                  aria-hidden="true"
                  className={`h-2.5 w-2.5 rounded-full ${
                    state.data.status === 'ok' ? 'bg-[var(--success)]' : 'bg-[var(--danger)]'
                  }`}
                />
                {state.data.status === 'ok' ? 'Healthy' : state.data.status}
              </p>
            </div>

            <div className="surface-card p-5">
              <div className="flex items-center justify-between text-[var(--text-muted)]">
                <span className="text-[13px] font-medium">Database</span>
                <Database size={16} aria-hidden="true" />
              </div>
              <p className="mt-3 flex items-center gap-2 text-[20px] font-semibold capitalize text-[var(--text-primary)]">
                <span
                  aria-hidden="true"
                  className={`h-2.5 w-2.5 rounded-full ${
                    state.data.database === 'connected'
                      ? 'bg-[var(--success)]'
                      : 'bg-[var(--danger)]'
                  }`}
                />
                {state.data.database}
              </p>
            </div>

            <div className="surface-card p-5">
              <div className="flex items-center justify-between text-[var(--text-muted)]">
                <span className="text-[13px] font-medium">Service name</span>
                <Server size={16} aria-hidden="true" />
              </div>
              <p className="mt-3 font-mono text-[17px] font-semibold text-[var(--text-primary)]">
                {state.data.service}
              </p>
            </div>

            <div className="surface-card p-5">
              <div className="flex items-center justify-between text-[var(--text-muted)]">
                <span className="text-[13px] font-medium">Environment</span>
                <Globe size={16} aria-hidden="true" />
              </div>
              <p className="mt-3 text-[20px] font-semibold capitalize text-[var(--text-primary)]">
                {state.data.environment}
              </p>
            </div>

            <div className="surface-card p-5">
              <div className="flex items-center justify-between text-[var(--text-muted)]">
                <span className="text-[13px] font-medium">Uptime</span>
                <Clock size={16} aria-hidden="true" />
              </div>
              <p className="tabular-nums mt-3 text-[20px] font-semibold text-[var(--text-primary)]">
                {formatUptime(state.data.uptimeSeconds)}
              </p>
            </div>

            <div className="surface-card p-5">
              <div className="flex items-center justify-between text-[var(--text-muted)]">
                <span className="text-[13px] font-medium">Node.js runtime</span>
                <Cpu size={16} aria-hidden="true" />
              </div>
              <p className="tabular-nums mt-3 font-mono text-[18px] font-semibold text-[var(--text-primary)]">
                {state.data.nodeVersion}
              </p>
            </div>
          </div>
        )}
      </div>
    </AppLayout>
  );
}
