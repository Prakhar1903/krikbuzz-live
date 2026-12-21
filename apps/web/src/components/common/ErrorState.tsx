import { AlertCircle, RefreshCw, WifiOff } from 'lucide-react';
import { Button } from './Button';

export interface ErrorStateProps {
  title: string;
  message: string;
  offline?: boolean;
  onRetry?: () => void;
  retrying?: boolean;
  actionLabel?: string;
}

export function ErrorState({
  title,
  message,
  offline = false,
  onRetry,
  retrying = false,
  actionLabel = 'Try again',
}: ErrorStateProps) {
  return (
    <div
      role="alert"
      className="surface-card flex flex-col items-center justify-center px-6 py-10 text-center"
    >
      <div className="mb-4 flex h-11 w-11 items-center justify-center rounded-full border border-[var(--danger-border)] bg-[var(--danger-soft)] text-[var(--danger)]">
        {offline ? (
          <WifiOff size={20} aria-hidden="true" />
        ) : (
          <AlertCircle size={20} aria-hidden="true" />
        )}
      </div>
      <h2 className="text-[17px] font-semibold text-[var(--text-primary)]">{title}</h2>
      <p className="mt-1.5 max-w-[42ch] text-[14px] text-[var(--text-secondary)]">{message}</p>
      {onRetry && (
        <Button variant="secondary" size="md" onClick={onRetry} loading={retrying} className="mt-5">
          {!retrying && <RefreshCw size={15} aria-hidden="true" />}
          {retrying ? 'Retrying…' : actionLabel}
        </Button>
      )}
    </div>
  );
}
