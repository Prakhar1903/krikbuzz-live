import { memo } from 'react';
import { CornerUpLeft } from 'lucide-react';
import type { ChatMoment, ChatMomentKind } from '../../utils/chatMoments';

export interface ChatMomentCardProps {
  readonly moment: ChatMoment;
  readonly collapsedEarlierCount?: number;
  readonly isAuthenticated: boolean;
  readonly animateEntrance: boolean;
  readonly onReactToBall?: (moment: ChatMoment) => void;
}

const ACCENT_BORDER: Record<ChatMomentKind, string> = {
  six: 'border-l-[3px] border-l-violet-500 bg-[var(--chat-moment-six-bg)]/45',
  four: 'border-l-[3px] border-l-sky-500 bg-[var(--chat-moment-four-bg)]/45',
  wicket: 'border-l-[3px] border-l-rose-500 bg-[var(--chat-moment-wicket-bg)]/55',
  team_milestone: 'border-l-[3px] border-l-amber-500 bg-[var(--chat-moment-milestone-bg)]/45',
  innings_complete: 'border-l-[3px] border-l-amber-500 bg-[var(--surface)]',
  match_complete: 'border-l-[3px] border-l-[var(--accent)] bg-[var(--surface)]',
  over_complete: 'border-l-[3px] border-l-[var(--primary)]/50 bg-[var(--surface-muted)]',
};

const BADGE_CLASSES: Record<ChatMomentKind, string> = {
  six: 'bg-[var(--chat-moment-six-bg)] text-[var(--chat-moment-six-text)]',
  four: 'bg-[var(--chat-moment-four-bg)] text-[var(--chat-moment-four-text)]',
  wicket: 'bg-[var(--chat-moment-wicket-bg)] text-[var(--chat-moment-wicket-text)]',
  team_milestone: 'bg-[var(--chat-moment-milestone-bg)] text-[var(--chat-moment-milestone-text)]',
  innings_complete: 'bg-[var(--chat-moment-milestone-bg)] text-[var(--chat-moment-milestone-text)]',
  match_complete: 'bg-[var(--primary-soft)] text-[var(--primary)]',
  over_complete: 'bg-[var(--surface)] text-[var(--text-secondary)]',
};

const OVER_MARKER_TONES: Record<string, string> = {
  wicket: 'bg-rose-600 text-white',
  six: 'bg-violet-600 text-white',
  four: 'bg-sky-600 text-white',
  extra: 'bg-amber-500 text-slate-950',
  bye: 'bg-cyan-600 text-white',
  run: 'bg-[var(--surface-hover)] text-[var(--text-primary)]',
  dot: 'bg-[var(--surface)] text-[var(--text-muted)] border border-[var(--border)]',
};

export const ChatMomentCard = memo(function ChatMomentCard({
  moment,
  collapsedEarlierCount = 0,
  isAuthenticated,
  animateEntrance,
  onReactToBall,
}: ChatMomentCardProps) {
  return (
    <div
      role="group"
      aria-label={`Match moment ${moment.kind !== 'over_complete' ? `at ${moment.label}` : ''}: ${moment.heading}, ${moment.detail}, ${moment.scoreSnapshot}`}
      className={`my-3 flex items-center gap-2 ${animateEntrance ? 'chat-moment-enter' : ''}`}
    >
      <span aria-hidden="true" className="h-px flex-1 bg-[var(--border)]" />

      <div
        className={`w-full max-w-[92%] rounded-[10px] border border-[var(--border)] px-3 py-2 sm:max-w-[78%] ${
          ACCENT_BORDER[moment.kind]
        }`}
      >
        <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
          <div className="flex items-center gap-1.5">
            {moment.kind !== 'over_complete' && (
              <span className="font-display text-[13px] font-bold tracking-[0.04em] text-[var(--text-primary)] tabular-nums">
                {moment.label}
              </span>
            )}
            <span
              className={`inline-flex items-center rounded-[6px] px-2 py-0.5 font-display text-[11px] leading-none font-bold tracking-[0.06em] uppercase ${BADGE_CLASSES[moment.kind]}`}
            >
              {moment.heading}
            </span>
          </div>

          <span className="font-display text-[13px] font-bold tracking-[0.02em] text-[var(--text-secondary)] tabular-nums">
            {moment.scoreSnapshot}
          </span>
        </div>

        <div className="mt-1 flex flex-wrap items-center justify-between gap-2">
          <div className="min-w-0">
            <p className="text-[12.5px] font-medium text-[var(--text-primary)]">
              {moment.detail}
            </p>
            {collapsedEarlierCount > 0 && (
              <span className="text-[11px] text-[var(--text-muted)]">
                +{collapsedEarlierCount} earlier {collapsedEarlierCount === 1 ? 'moment' : 'moments'}
              </span>
            )}
          </div>

          {isAuthenticated && onReactToBall && (
            <button
              type="button"
              onClick={() => onReactToBall(moment)}
              aria-label={`React to ball ${moment.label} (${moment.heading})`}
              className="inline-flex min-h-[34px] shrink-0 items-center gap-1 rounded-full border border-[var(--border)] bg-[var(--surface)] px-2.5 py-1 text-[11.5px] font-semibold text-[var(--text-secondary)] transition-colors hover:border-[var(--primary)] hover:text-[var(--primary)] focus-visible:outline-2 focus-visible:outline-[var(--focus-ring)]"
            >
              <CornerUpLeft size={11.5} aria-hidden="true" />
              <span>React</span>
            </button>
          )}
        </div>

        {moment.overMarkers && moment.overMarkers.length > 0 && (
          <div
            className="mt-2 flex flex-wrap items-center gap-1"
            aria-label="Deliveries in completed over"
          >
            {moment.overMarkers.map((marker, idx) => (
              <span
                key={`${moment.id}:m:${idx}`}
                aria-label={marker.ariaLabel}
                className={`inline-flex h-5 min-w-[20px] items-center justify-center rounded-full px-1 text-[10px] font-bold tabular-nums ${
                  OVER_MARKER_TONES[marker.tone] ?? OVER_MARKER_TONES.run
                }`}
              >
                {marker.symbol}
              </span>
            ))}
          </div>
        )}
      </div>

      <span aria-hidden="true" className="h-px flex-1 bg-[var(--border)]" />
    </div>
  );
});
