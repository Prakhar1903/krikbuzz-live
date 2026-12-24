import { ArrowRight, MessageCircle } from 'lucide-react';
import type { PublicChatMessage } from '../../types/chat';
import type { ConnectionStatus } from '../../types/liveMatch';
import { formatUnreadBadgeCount } from '../../utils/chatHelpers';
import type { ChatMoment } from '../../utils/chatMoments';
import { Skeleton } from '../common/Skeleton';
import { FanAvatar } from '../leaderboard/FanAvatar';
import { ChatStatus } from './ChatStatus';

export interface ChatPreviewProps {
  readonly messages: readonly PublicChatMessage[];
  readonly loading: boolean;
  readonly historyError: string | null;
  readonly connectionStatus: ConnectionStatus;
  readonly unreadCount: number;
  readonly currentUserId: string | null;
  readonly latestMoment?: ChatMoment | null;
  readonly onOpenChat: () => void;
}

export function ChatPreview({
  messages,
  loading,
  historyError,
  connectionStatus,
  unreadCount,
  currentUserId,
  latestMoment,
  onOpenChat,
}: ChatPreviewProps) {
  const latestThree = messages.slice(-3);
  const unreadLabel = formatUnreadBadgeCount(unreadCount);

  if (loading && messages.length === 0) {
    return (
      <section aria-label="Fan Chat preview" className="surface-card p-4">
        <div className="flex items-center justify-between gap-2">
          <Skeleton className="h-4 w-24" />
          <Skeleton className="h-4 w-12" />
        </div>
        <div className="mt-3 space-y-2.5">
          <Skeleton className="h-9 w-full" />
          <Skeleton className="h-9 w-full" />
        </div>
      </section>
    );
  }

  return (
    <section aria-labelledby="chat-preview-heading" className="surface-card p-4">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 text-[11.5px] font-bold tracking-[0.07em] text-[var(--text-secondary)] uppercase">
          <MessageCircle size={13.5} aria-hidden="true" className="text-[var(--primary)]" />
          <h2 id="chat-preview-heading">Fan Chat</h2>
          {unreadLabel && (
            <span
              aria-label={`${unreadCount} unread messages`}
              className="ml-1 inline-flex min-w-[18px] items-center justify-center rounded-full bg-[var(--primary)] px-1.5 py-0.5 text-[10px] leading-none font-bold text-[var(--primary-contrast)] tabular-nums"
            >
              {unreadLabel}
            </span>
          )}
        </div>

        <ChatStatus connectionStatus={connectionStatus} historyError={historyError} compact />
      </div>

      {latestMoment && (
        <div className="mt-2.5 flex items-center justify-between gap-2 rounded-[8px] border border-[var(--border)] bg-[var(--surface-muted)] px-2.5 py-1.5 text-[11.5px]">
          <span className="truncate font-semibold text-[var(--text-primary)]">
            {latestMoment.kind !== 'over_complete' ? `${latestMoment.label} · ` : ''}
            {latestMoment.heading}
          </span>
          <span className="shrink-0 text-[var(--text-muted)] tabular-nums">
            {latestMoment.scoreSnapshot}
          </span>
        </div>
      )}

      {latestThree.length === 0 ? (
        <div className="mt-3 rounded-[10px] border border-dashed border-[var(--border)] bg-[var(--surface-muted)] px-3 py-3 text-center">
          <p className="text-[12.5px] text-[var(--text-secondary)]">
            {historyError
              ? "Couldn't load recent messages."
              : 'The stand is quiet. Start the conversation.'}
          </p>
        </div>
      ) : (
        <ul className="mt-3 space-y-2" aria-label="Recent fan messages">
          {latestThree.map((msg) => {
            const isOwn = currentUserId !== null && msg.author.id === currentUserId;
            return (
              <li
                key={msg.id}
                className="flex items-start gap-2 rounded-[10px] bg-[var(--surface-muted)] px-2.5 py-2"
              >
                <FanAvatar userId={msg.author.id} name={msg.author.name} size="xs" />
                <div className="min-w-0 flex-1">
                  <span
                    dir="auto"
                    className="block truncate text-[11.5px] font-semibold text-[var(--text-secondary)]"
                  >
                    {isOwn ? 'You' : msg.author.name}
                  </span>
                  <p
                    dir="auto"
                    className="line-clamp-2 text-[12.5px] leading-snug break-words text-[var(--text-primary)] [unicode-bidi:isolate]"
                  >
                    {msg.text}
                  </p>
                </div>
              </li>
            );
          })}
        </ul>
      )}

      <button
        type="button"
        onClick={onOpenChat}
        className="mt-3 inline-flex min-h-[38px] w-full items-center justify-center gap-1.5 rounded-[var(--radius-control)] border border-[var(--border)] bg-[var(--surface-muted)] px-3 text-[12.5px] font-semibold text-[var(--text-primary)] transition-colors hover:bg-[var(--surface-hover)] focus-visible:outline-2 focus-visible:outline-[var(--focus-ring)]"
      >
        <span>{latestThree.length === 0 ? 'Join the conversation' : 'Open Fan Chat'}</span>
        <ArrowRight size={13.5} aria-hidden="true" />
      </button>
    </section>
  );
}
