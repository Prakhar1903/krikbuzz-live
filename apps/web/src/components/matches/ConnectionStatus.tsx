import { RefreshCw, WifiOff } from 'lucide-react';
import type { ConnectionStatus as ConnectionStatusType } from '../../types/liveMatch';

export interface ConnectionStatusProps {
  readonly status: ConnectionStatusType;
  readonly onRetry?: () => void;
  readonly compact?: boolean;
}

const STATUS_CONFIG: Record<
  ConnectionStatusType,
  { readonly label: string; readonly dotClass: string; readonly pillClass: string }
> = {
  loading: {
    label: 'Loading',
    dotClass: 'bg-slate-400',
    pillClass: 'border-[var(--border)] bg-[var(--surface-muted)] text-[var(--text-secondary)]',
  },
  connecting: {
    label: 'Connecting',
    dotClass: 'bg-amber-400 animate-pulse',
    pillClass: 'border-[var(--warning-border)] bg-[var(--warning-soft)] text-[var(--warning)]',
  },
  live: {
    label: 'Connected',
    dotClass: 'bg-emerald-400',
    pillClass: 'border-emerald-500/30 bg-emerald-500/10 text-emerald-600 dark:text-emerald-300',
  },
  synchronizing: {
    label: 'Syncing',
    dotClass: 'bg-sky-400 animate-pulse',
    pillClass: 'border-sky-500/30 bg-sky-500/10 text-sky-700 dark:text-sky-300',
  },
  reconnecting: {
    label: 'Reconnecting…',
    dotClass: 'bg-amber-400 animate-pulse',
    pillClass: 'border-[var(--warning-border)] bg-[var(--warning-soft)] text-[var(--warning)]',
  },
  offline: {
    label: 'Offline',
    dotClass: 'bg-rose-400',
    pillClass: 'border-[var(--danger-border)] bg-[var(--danger-soft)] text-[var(--danger)]',
  },
  unavailable: {
    label: 'Unavailable',
    dotClass: 'bg-rose-400',
    pillClass: 'border-[var(--danger-border)] bg-[var(--danger-soft)] text-[var(--danger)]',
  },
};

export function ConnectionStatus({ status, onRetry, compact = false }: ConnectionStatusProps) {
  const cfg = STATUS_CONFIG[status];
  const showRetry =
    onRetry && (status === 'reconnecting' || status === 'offline' || status === 'unavailable');

  return (
    <div className="inline-flex items-center gap-2">
      <span
        className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[12px] font-medium leading-none ${cfg.pillClass}`}
      >
        {status === 'offline' ? (
          <WifiOff size={12} aria-hidden="true" className="shrink-0" />
        ) : (
          <span aria-hidden="true" className={`h-1.5 w-1.5 rounded-full ${cfg.dotClass}`} />
        )}
        <span>{compact && status === 'reconnecting' ? 'Reconnecting' : cfg.label}</span>
      </span>

      {showRetry && (
        <button
          type="button"
          onClick={onRetry}
          className="inline-flex items-center gap-1 rounded-[8px] border border-[var(--border)] bg-[var(--surface)] px-2 py-1 text-[12px] font-medium text-[var(--text-primary)] transition-colors hover:bg-[var(--surface-hover)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
        >
          <RefreshCw size={12} aria-hidden="true" />
          <span>Retry</span>
        </button>
      )}
    </div>
  );
}
