import { Bell, BellOff, BellRing } from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import type { UseWicketPushReturn } from '../../hooks/useWicketPush';

export interface WicketPushToggleProps {
  readonly push: UseWicketPushReturn;
}

export function WicketPushToggle({ push }: WicketPushToggleProps) {
  const [open, setOpen] = useState(false);
  const [alignLeft, setAlignLeft] = useState(false);
  const panelId = useId();
  const containerRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);

  const toggleOpen = () => {
    setOpen((prev) => {
      const next = !prev;
      if (next && typeof window !== 'undefined') {
        const bounds = triggerRef.current?.getBoundingClientRect();
        setAlignLeft(Boolean(bounds && bounds.left < window.innerWidth / 2));
      }
      return next;
    });
  };

  useEffect(() => {
    if (!open) return;

    const handleClickOutside = (event: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setOpen(false);
        triggerRef.current?.focus();
      }
    };

    document.addEventListener('mousedown', handleClickOutside);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [open]);

  const isOn = push.status === 'subscribed';
  const isBlocked =
    push.status === 'denied' ||
    push.status === 'unsupported' ||
    push.status === 'insecure' ||
    push.status === 'server_disabled';

  const statusLabel = isOn
    ? 'Wickets on'
    : push.status === 'denied'
      ? 'Alerts blocked'
      : 'Wicket alerts';

  return (
    <div ref={containerRef} className="relative">
      <button
        ref={triggerRef}
        type="button"
        onClick={toggleOpen}
        aria-expanded={open}
        aria-controls={panelId}
        aria-label={`Wicket push notifications: ${isOn ? 'on' : 'off'}`}
        className={`inline-flex min-h-[36px] items-center gap-1.5 rounded-[var(--radius-control)] border px-2.5 text-[12.5px] font-semibold transition-colors cursor-pointer ${
          isOn
            ? 'border-[var(--primary)] bg-[var(--primary-soft)] text-[var(--primary)]'
            : 'border-[var(--border)] bg-[var(--surface)] text-[var(--text-primary)] hover:bg-[var(--surface-hover)]'
        }`}
      >
        {isOn ? (
          <BellRing size={14} aria-hidden="true" />
        ) : isBlocked ? (
          <BellOff size={14} aria-hidden="true" className="text-[var(--text-muted)]" />
        ) : (
          <Bell size={14} aria-hidden="true" className="text-[var(--text-secondary)]" />
        )}
        <span className="hidden sm:inline">{statusLabel}</span>
      </button>

      {open && (
        <div
          id={panelId}
          role="dialog"
          aria-label="Wicket push notifications"
          className={`animate-menu-in absolute z-50 mt-2 w-[min(20rem,calc(100vw-2rem))] rounded-[14px] border border-[var(--border-strong)] bg-[var(--surface)] p-4 shadow-[var(--shadow-md)] ${
            alignLeft ? 'left-0' : 'right-0'
          }`}
        >
          <div className="flex items-start justify-between gap-2">
            <div>
              <h2 className="text-[14px] font-bold text-[var(--text-primary)]">
                Wicket push alerts
              </h2>
              <p className="mt-0.5 text-[12px] text-[var(--text-secondary)]">
                Optional · {isOn ? 'Enabled on this device' : 'Off by default'}
              </p>
            </div>
            <span
              className={`rounded-full px-2 py-0.5 text-[11px] font-bold ${
                isOn
                  ? 'bg-[var(--primary-soft)] text-[var(--primary)]'
                  : 'bg-[var(--surface-muted)] text-[var(--text-muted)]'
              }`}
            >
              {isOn ? 'ON' : 'OFF'}
            </span>
          </div>

          <p className="mt-2.5 text-[12.5px] leading-relaxed text-[var(--text-secondary)]">
            Get a background notification when a wicket falls in this simulated match. Because
            deliveries arrive every 2.5 seconds, wickets happen frequently.
          </p>

          {push.errorMessage && (
            <p
              role="status"
              className="mt-2.5 rounded-[8px] border border-[var(--warning-border)] bg-[var(--warning-soft)] px-2.5 py-2 text-[12px] text-[var(--warning)]"
            >
              {push.errorMessage}
            </p>
          )}

          <div className="mt-3 space-y-2">
            {push.status === 'loading' && (
              <p className="text-[12px] text-[var(--text-muted)]">Checking browser support…</p>
            )}

            {push.status === 'unsupported' && (
              <p className="text-[12px] text-[var(--text-muted)]">
                Web Push notifications are not supported in this browser.
              </p>
            )}

            {push.status === 'insecure' && (
              <p className="text-[12px] text-[var(--text-muted)]">
                Push notifications require a secure HTTPS or localhost origin.
              </p>
            )}

            {push.status === 'server_disabled' && (
              <p className="text-[12px] text-[var(--text-muted)]">
                Push delivery is currently disabled on the server.
              </p>
            )}

            {push.status === 'guest' && (
              <div className="space-y-2">
                <p className="text-[12px] text-[var(--text-secondary)]">
                  Sign in so wicket alerts stay tied to your account on this device.
                </p>
                <Link
                  to="/login"
                  onClick={() => setOpen(false)}
                  className="inline-flex min-h-[38px] w-full items-center justify-center rounded-[var(--radius-control)] bg-[var(--primary)] px-3 text-[13px] font-semibold text-[var(--primary-contrast)] hover:bg-[var(--primary-hover)]"
                >
                  Sign in to enable
                </Link>
              </div>
            )}

            {push.status === 'denied' && (
              <p className="text-[12px] text-[var(--text-muted)]">
                Notification permission is blocked in your browser site settings. Re-enable it
                there to receive wicket alerts.
              </p>
            )}

            {push.status === 'offline' && (
              <p className="text-[12px] text-[var(--text-muted)]">
                You are offline. Reconnect to manage wicket push alerts.
              </p>
            )}

            {push.status === 'unsubscribed' && (
              <button
                type="button"
                disabled={push.busy}
                onClick={() => void push.enable()}
                className="inline-flex min-h-[40px] w-full items-center justify-center rounded-[var(--radius-control)] bg-[var(--primary)] px-3 text-[13px] font-semibold text-[var(--primary-contrast)] hover:bg-[var(--primary-hover)] disabled:opacity-50 cursor-pointer"
              >
                {push.busy ? 'Enabling…' : 'Enable wicket alerts'}
              </button>
            )}

            {push.status === 'subscribed' && (
              <div className="space-y-2">
                <p className="text-[11.5px] text-[var(--text-muted)]">
                  Active on {push.subscriptionCount}{' '}
                  {push.subscriptionCount === 1 ? 'device' : 'devices'} for your account.
                </p>
                <button
                  type="button"
                  disabled={push.busy}
                  onClick={() => void push.disable()}
                  className="inline-flex min-h-[40px] w-full items-center justify-center rounded-[var(--radius-control)] border border-[var(--border-strong)] bg-[var(--surface-muted)] px-3 text-[13px] font-semibold text-[var(--text-primary)] hover:bg-[var(--surface-hover)] disabled:opacity-50 cursor-pointer"
                >
                  {push.busy ? 'Turning off…' : 'Turn off on this device'}
                </button>
              </div>
            )}

            {push.status === 'error' && (
              <button
                type="button"
                disabled={push.busy}
                onClick={() => void push.refresh()}
                className="inline-flex min-h-[40px] w-full items-center justify-center rounded-[var(--radius-control)] border border-[var(--border-strong)] bg-[var(--surface-muted)] px-3 text-[13px] font-semibold text-[var(--text-primary)] hover:bg-[var(--surface-hover)] disabled:opacity-50 cursor-pointer"
              >
                Retry
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
