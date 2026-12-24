import { memo } from 'react';
import type { PublicChatMessage } from '../../types/chat';
import { formatChatTime } from '../../utils/chatHelpers';
import { FanAvatar } from '../leaderboard/FanAvatar';

export interface ChatMessageProps {
  readonly message: PublicChatMessage;
  readonly isOwnMessage: boolean;
  readonly isGroupedWithPrevious: boolean;
  readonly animateEntrance: boolean;
}

export const ChatMessage = memo(function ChatMessage({
  message,
  isOwnMessage,
  isGroupedWithPrevious,
  animateEntrance,
}: ChatMessageProps) {
  const timeLabel = formatChatTime(message.createdAt);

  return (
    <article
      aria-label={`${isOwnMessage ? 'You' : message.author.name} at ${timeLabel}: ${message.text}`}
      className={`flex gap-2.5 ${isOwnMessage ? 'justify-end' : 'justify-start'} ${
        isGroupedWithPrevious ? 'mt-1' : 'mt-3.5'
      } ${animateEntrance ? 'chat-msg-enter' : ''}`}
    >
      {!isOwnMessage && (
        <div className="w-7 shrink-0 pt-0.5">
          {!isGroupedWithPrevious && (
            <FanAvatar userId={message.author.id} name={message.author.name} size="xs" />
          )}
        </div>
      )}

      <div
        className={`flex max-w-[84%] min-w-0 flex-col sm:max-w-[74%] ${
          isOwnMessage ? 'items-end' : 'items-start'
        }`}
      >
        {!isGroupedWithPrevious && (
          <div
            className={`mb-1 flex max-w-full items-baseline gap-2 px-0.5 text-[12.5px] ${
              isOwnMessage ? 'flex-row-reverse' : 'flex-row'
            }`}
          >
            <span
              dir="auto"
              className="truncate font-semibold text-[var(--text-primary)]"
            >
              {isOwnMessage ? 'You' : message.author.name}
            </span>
            <time
              dateTime={message.createdAt}
              className="shrink-0 text-[11px] text-[var(--text-muted)] tabular-nums"
            >
              {timeLabel}
            </time>
          </div>
        )}

        <div
          className={`group relative max-w-full rounded-[13px] border px-3 py-2 text-[14px] leading-[1.45] text-[var(--text-primary)] ${
            isOwnMessage
              ? 'rounded-tr-[4px] border-[var(--chat-own-border)] bg-[var(--chat-own-bg)]'
              : 'rounded-tl-[4px] border-[var(--chat-other-border)] bg-[var(--chat-other-bg)]'
          }`}
        >
          <p
            dir="auto"
            className="break-words whitespace-pre-wrap [overflow-wrap:anywhere] [unicode-bidi:isolate]"
          >
            {message.text}
          </p>
          {isGroupedWithPrevious && (
            <span className="sr-only">Sent at {timeLabel}</span>
          )}
        </div>
      </div>
    </article>
  );
});
