import type { ConnectionStatus } from '../../types/liveMatch';

export interface ChatStatusProps {
  readonly connectionStatus: ConnectionStatus;
  readonly historyError: string | null;
  readonly compact?: boolean;
}

export function ChatStatus({ connectionStatus, historyError, compact = false }: ChatStatusProps) {
  let label = 'Connecting…';
  let dotClass = 'bg-[var(--text-muted)]';
  let textClass = 'text-[var(--text-muted)]';

  if (historyError && connectionStatus !== 'live') {
    label = 'Unable to load chat';
    dotClass = 'bg-[var(--danger)]';
    textClass = 'text-[var(--danger)]';
  } else {
    switch (connectionStatus) {
      case 'live':
        label = 'Live';
        dotClass = 'bg-[var(--success)]';
        textClass = 'text-[var(--success)]';
        break;
      case 'synchronizing':
        label = 'Syncing…';
        dotClass = 'bg-[var(--primary)]';
        textClass = 'text-[var(--primary)]';
        break;
      case 'reconnecting':
        label = 'Reconnecting…';
        dotClass = 'bg-[var(--warning)]';
        textClass = 'text-[var(--warning)]';
        break;
      case 'offline':
        label = 'Offline';
        dotClass = 'bg-[var(--warning)]';
        textClass = 'text-[var(--warning)]';
        break;
      case 'unavailable':
        label = 'Unavailable';
        dotClass = 'bg-[var(--danger)]';
        textClass = 'text-[var(--danger)]';
        break;
      case 'loading':
      case 'connecting':
      default:
        label = 'Connecting…';
        dotClass = 'bg-[var(--text-muted)]';
        textClass = 'text-[var(--text-muted)]';
        break;
    }
  }

  return (
    <span
      className={`inline-flex items-center gap-1.5 font-semibold ${
        compact ? 'text-[11px]' : 'rounded-full border border-[var(--border)] bg-[var(--surface-muted)] px-2.5 py-0.5 text-[11.5px]'
      } ${textClass}`}
    >
      <span aria-hidden="true" className={`h-1.5 w-1.5 shrink-0 rounded-full ${dotClass}`} />
      <span>{label}</span>
    </span>
  );
}
