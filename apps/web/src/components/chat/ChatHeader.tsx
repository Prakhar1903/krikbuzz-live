import { Info, MessageCircle } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { PublicChatMessage } from '../../types/chat';
import type { ConnectionStatus } from '../../types/liveMatch';
import { ChatStatus } from './ChatStatus';

export interface ChatHeaderProps {
  readonly connectionStatus: ConnectionStatus;
  readonly historyError: string | null;
  readonly messages: readonly PublicChatMessage[];
  readonly hasOlder: boolean;
}

export function ChatHeader({
  connectionStatus,
  historyError,
  messages,
  hasOlder,
}: ChatHeaderProps) {
  const [showInfo, setShowInfo] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const infoBtnRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    const timer = setInterval(() => setNowMs(Date.now()), 15_000);
    return () => clearInterval(timer);
  }, []);

  const activityLabel = useMemo(() => {
    if (messages.length < 2) return null;
    const cutoff = nowMs - 60_000;
    let recentCount = 0;
    for (let i = messages.length - 1; i >= 0; i -= 1) {
      const ts = Date.parse(messages[i]!.createdAt);
      if (Number.isNaN(ts) || ts < cutoff) break;
      recentCount += 1;
    }
    if (recentCount < 2) return null;
    if (recentCount === messages.length && hasOlder) {
      return `${recentCount}+ in last min`;
    }
    return `${recentCount} in last min`;
  }, [hasOlder, messages, nowMs]);

  return (
    <header
      onKeyDown={(e) => {
        if (e.key === 'Escape' && showInfo) {
          setShowInfo(false);
          infoBtnRef.current?.focus();
        }
      }}
      className="relative overflow-hidden border-b border-[var(--border)] bg-[var(--surface)] px-4 py-3 sm:px-5"
    >
      {/* Subtle low-contrast boundary arc contour */}
      <svg
        aria-hidden="true"
        viewBox="0 0 360 88"
        fill="none"
        className="pointer-events-none absolute -right-4 -bottom-4 h-24 w-64 text-[var(--primary)] opacity-[0.06] dark:opacity-[0.09]"
      >
        <path
          d="M24 88C68 32 142 8 228 8C284 8 330 22 360 44"
          stroke="currentColor"
          strokeWidth="1.5"
          strokeDasharray="4 4"
        />
        <circle cx="232" cy="54" r="36" stroke="currentColor" strokeWidth="1.2" />
      </svg>

      <div className="relative flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2.5">
          <span
            aria-hidden="true"
            className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-[10px] border border-[var(--border)] bg-[var(--primary-soft)] text-[var(--primary)]"
          >
            <MessageCircle size={16} />
          </span>
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <h2 className="font-display text-[19px] leading-none font-bold tracking-[0.02em] text-[var(--text-primary)] uppercase">
                Fan Chat
              </h2>
              <span className="hidden text-[11px] font-medium text-[var(--text-muted)] sm:inline">
                · The Fan Stand
              </span>
              {activityLabel && (
                <span className="hidden rounded-full bg-[var(--surface-muted)] px-2 py-0.5 text-[10.5px] font-medium text-[var(--text-muted)] tabular-nums sm:inline">
                  {activityLabel}
                </span>
              )}
            </div>
            <div className="mt-1 flex items-center gap-1.5 text-[11.5px] text-[var(--text-muted)]">
              <span>Public chat · AI moderated</span>
              <button
                ref={infoBtnRef}
                type="button"
                aria-expanded={showInfo}
                aria-label="About AI moderation and public chat"
                onClick={() => setShowInfo((prev) => !prev)}
                className="inline-flex h-5 w-5 items-center justify-center rounded-full text-[var(--text-muted)] transition-colors hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)] focus-visible:outline-2 focus-visible:outline-[var(--focus-ring)]"
              >
                <Info size={12.5} aria-hidden="true" />
              </button>
            </div>
          </div>
        </div>

        <ChatStatus connectionStatus={connectionStatus} historyError={historyError} />
      </div>

      {showInfo && (
        <div className="relative mt-2.5 rounded-[10px] border border-[var(--border)] bg-[var(--surface-muted)] px-3 py-2 text-[12px] leading-relaxed text-[var(--text-secondary)]">
          Messages are public to all match viewers and may be sent to an external AI moderation service before posting. Please avoid sharing personal information.
        </div>
      )}
    </header>
  );
}
