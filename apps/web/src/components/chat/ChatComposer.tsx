import { AlertCircle, Clock, CornerUpLeft, RotateCcw, Send, Sparkles, X } from 'lucide-react';
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CompositionEvent,
  type FocusEvent,
  type KeyboardEvent,
  type RefObject,
} from 'react';
import { Link } from 'react-router-dom';
import type {
  ChatSendFeedback,
  ChatSubmissionSnapshot,
  PendingChatSubmission,
} from '../../types/chat';
import type { PublicBall } from '../../types/liveMatch';
import {
  getReferencedDraftCodePointLength,
  type ChatDeliveryReference,
} from '../../utils/chatDeliveryReference';
import {
  CHAT_MAX_CODE_POINTS,
  insertReactionAtCursor,
  insertSuggestionAtCursor,
  normalizeChatInput,
  QUICK_REACTIONS,
} from '../../utils/chatHelpers';
import {
  deriveContextualSuggestions,
  type ContextualSuggestionsResult,
} from '../../utils/chatSuggestions';
import { FanAvatar } from '../leaderboard/FanAvatar';

const EMOJI_LABELS: Record<(typeof QUICK_REACTIONS)[number], string> = {
  '🔥': 'Insert fire reaction',
  '👏': 'Insert applause reaction',
  '😮': 'Insert amazed reaction',
  '🏏': 'Insert cricket bat reaction',
  '💙': 'Insert blue heart reaction',
};

export interface ChatComposerProps {
  readonly isAuthenticated: boolean;
  readonly currentUserId: string | null;
  readonly currentUserName: string | null;
  readonly draft: string;
  readonly selectedReference: ChatDeliveryReference | null;
  readonly latestBall: PublicBall | null;
  readonly freeHitPending: boolean;
  readonly pendingSubmission: PendingChatSubmission | null;
  readonly restorableSubmission: ChatSubmissionSnapshot | null;
  readonly feedback: ChatSendFeedback | null;
  readonly rateLimitSecondsLeft: number;
  readonly textareaRef?: RefObject<HTMLTextAreaElement | null>;
  readonly onDraftChange: (text: string) => void;
  readonly onClearReference: () => void;
  readonly onReactToLatestBall?: () => void;
  readonly onRestoreFailedSubmission: () => void;
  readonly onSubmit: () => void;
  readonly onRetryFailed: () => void;
  readonly onDismissPending: () => void;
}

export function ChatComposer({
  isAuthenticated,
  currentUserId,
  currentUserName,
  draft,
  selectedReference,
  latestBall,
  freeHitPending,
  pendingSubmission,
  restorableSubmission,
  feedback,
  rateLimitSecondsLeft,
  textareaRef: externalRef,
  onDraftChange,
  onClearReference,
  onReactToLatestBall,
  onRestoreFailedSubmission,
  onSubmit,
  onRetryFailed,
  onDismissPending,
}: ChatComposerProps) {
  const internalRef = useRef<HTMLTextAreaElement | null>(null);
  const textareaRef = externalRef ?? internalRef;
  const reactionsToggleRef = useRef<HTMLButtonElement | null>(null);
  const composingRef = useRef(false);

  const [showMatchReactions, setShowMatchReactions] = useState(false);
  const [frozenSuggestions, setFrozenSuggestions] = useState<ContextualSuggestionsResult | null>(
    null,
  );
  const [limitNotice, setLimitNotice] = useState<string | null>(null);

  const nextParam = encodeURIComponent('/?tab=chat');
  const loginHref = `/login?next=${nextParam}`;
  const signupHref = `/signup?next=${nextParam}`;

  const liveSuggestions = useMemo(
    () => deriveContextualSuggestions({ selectedReference, latestBall, freeHitPending }),
    [freeHitPending, latestBall, selectedReference],
  );

  const displayedContext = frozenSuggestions ?? liveSuggestions;

  const normalized = normalizeChatInput(draft);
  const codePointCount = getReferencedDraftCodePointLength(selectedReference, draft);
  const isOverLimit = codePointCount > CHAT_MAX_CODE_POINTS;
  const isSending = pendingSubmission?.status === 'sending';
  const hasUncertainSubmission = pendingSubmission?.status === 'uncertain';
  const isRateLimited = rateLimitSecondsLeft > 0;
  const canSend =
    isAuthenticated &&
    !isSending &&
    !hasUncertainSubmission &&
    !isRateLimited &&
    (normalized.hasVisibleContent || selectedReference !== null) &&
    !normalized.hasDisallowedControlChars &&
    !isOverLimit;

  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 108)}px`;
  }, [draft, textareaRef]);

  const handleKeyDown = useCallback(
    (e: KeyboardEvent<HTMLTextAreaElement>) => {
      if (e.key === 'Escape' && showMatchReactions) {
        setShowMatchReactions(false);
        setFrozenSuggestions(null);
        return;
      }
      if (e.key !== 'Enter' || e.shiftKey) return;
      if (composingRef.current || e.nativeEvent.isComposing) return;

      const isCoarsePointer =
        typeof window !== 'undefined' &&
        typeof window.matchMedia === 'function' &&
        window.matchMedia('(pointer: coarse)').matches;
      if (isCoarsePointer) return;

      e.preventDefault();
      if (canSend) {
        onSubmit();
      }
    },
    [canSend, onSubmit, showMatchReactions],
  );

  const handleCompositionStart = useCallback(() => {
    composingRef.current = true;
  }, []);

  const handleCompositionEnd = useCallback((_e: CompositionEvent<HTMLTextAreaElement>) => {
    composingRef.current = false;
  }, []);

  const handleInsertEmoji = useCallback(
    (emoji: string) => {
      setLimitNotice(null);
      const el = textareaRef.current;
      const start = el?.selectionStart ?? null;
      const end = el?.selectionEnd ?? null;
      const result = insertReactionAtCursor(draft, emoji, start, end);
      if (
        !result.inserted ||
        getReferencedDraftCodePointLength(selectedReference, result.text) > CHAT_MAX_CODE_POINTS
      ) {
        setLimitNotice(`Character limit (${CHAT_MAX_CODE_POINTS}) reached.`);
        return;
      }
      onDraftChange(result.text);
      if (el) {
        requestAnimationFrame(() => {
          el.focus();
          el.setSelectionRange(result.cursorPos, result.cursorPos);
        });
      }
    },
    [draft, onDraftChange, selectedReference, textareaRef],
  );

  const handleInsertSuggestion = useCallback(
    (suggestionText: string) => {
      setLimitNotice(null);
      const el = textareaRef.current;
      const start = el?.selectionStart ?? null;
      const end = el?.selectionEnd ?? null;
      const result = insertSuggestionAtCursor(draft, suggestionText, start, end);
      if (
        !result.inserted ||
        getReferencedDraftCodePointLength(selectedReference, result.text) > CHAT_MAX_CODE_POINTS
      ) {
        setLimitNotice(`Adding that suggestion would exceed ${CHAT_MAX_CODE_POINTS} characters.`);
        return;
      }
      onDraftChange(result.text);
      setFrozenSuggestions(null);
      if (el) {
        requestAnimationFrame(() => {
          el.focus();
          el.setSelectionRange(result.cursorPos, result.cursorPos);
        });
      }
    },
    [draft, onDraftChange, selectedReference, textareaRef],
  );

  const handleSuggestionsFocus = useCallback(() => {
    setFrozenSuggestions((prev) => prev ?? liveSuggestions);
  }, [liveSuggestions]);

  const handleSuggestionsBlur = useCallback((e: FocusEvent<HTMLDivElement>) => {
    if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
      setFrozenSuggestions(null);
    }
  }, []);

  if (!isAuthenticated) {
    return (
      <div className="border-t border-[var(--border)] bg-[var(--surface-muted)] px-4 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:px-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="text-[13.5px] font-semibold text-[var(--text-primary)]">
              Join the conversation
            </p>
            <p className="text-[12px] text-[var(--text-secondary)]">
              Sign in to chat with other cricket fans.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <Link
              to={loginHref}
              className="inline-flex min-h-[40px] items-center justify-center rounded-[var(--radius-control)] bg-[var(--primary)] px-3.5 text-[13px] font-semibold text-[var(--primary-contrast)] transition-colors hover:bg-[var(--primary-hover)]"
            >
              Sign in
            </Link>
            <Link
              to={signupHref}
              className="inline-flex min-h-[40px] items-center justify-center rounded-[var(--radius-control)] border border-[var(--border-strong)] bg-[var(--surface)] px-3.5 text-[13px] font-semibold text-[var(--text-primary)] transition-colors hover:bg-[var(--surface-hover)]"
            >
              Create account
            </Link>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="border-t border-[var(--border)] bg-[var(--surface)] px-3 pt-2 pb-[max(0.65rem,env(safe-area-inset-bottom))] sm:px-5">
      {/* Selected delivery reference chip */}
      {selectedReference && (
        <div
          role="region"
          aria-label={`Referencing delivery ${selectedReference.label}`}
          className="mb-1.5 flex items-center justify-between gap-2 rounded-[10px] border border-[var(--chat-own-border)] bg-[var(--chat-context-bg)] px-2.5 py-1 text-[12px]"
        >
          <div className="flex min-w-0 items-center gap-1.5">
            <CornerUpLeft size={12.5} aria-hidden="true" className="shrink-0 text-[var(--primary)]" />
            <span className="truncate font-semibold text-[var(--text-primary)]">
              {selectedReference.label} · {selectedReference.outcomeLabel}
              {selectedReference.batterName ? ` · ${selectedReference.batterName}` : ''}
            </span>
            <span className="hidden truncate text-[11px] text-[var(--text-muted)] sm:inline">
              ({selectedReference.scoreText})
            </span>
          </div>
          <button
            type="button"
            onClick={onClearReference}
            aria-label="Remove delivery reference"
            className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-[var(--text-muted)] transition-colors hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)] focus-visible:outline-2 focus-visible:outline-[var(--focus-ring)]"
          >
            <X size={14} aria-hidden="true" />
          </button>
        </div>
      )}

      {/* Private pending / uncertain state for sender only */}
      {pendingSubmission && (
        <div
          role="status"
          className="mb-1.5 flex items-center justify-between gap-2 rounded-[10px] border border-[var(--border)] bg-[var(--chat-pending-bg)] px-3 py-1.5 text-[12px]"
        >
          <div className="min-w-0 flex-1">
            <span className="font-semibold text-[var(--text-secondary)]">
              {pendingSubmission.status === 'sending'
                ? 'Checking message…'
                : 'Delivery unconfirmed — retry or dismiss before sending a new message'}
            </span>
            <p className="truncate text-[11.5px] text-[var(--text-muted)]">
              {pendingSubmission.canonicalSubmittedText}
            </p>
          </div>
          {pendingSubmission.status === 'uncertain' && (
            <div className="flex shrink-0 items-center gap-1.5">
              <button
                type="button"
                onClick={onRetryFailed}
                className="inline-flex min-h-[34px] items-center gap-1 rounded-[8px] bg-[var(--primary)] px-2.5 text-[12px] font-semibold text-[var(--primary-contrast)] hover:bg-[var(--primary-hover)]"
              >
                <RotateCcw size={12} aria-hidden="true" />
                <span>Retry</span>
              </button>
              <button
                type="button"
                onClick={onDismissPending}
                aria-label="Dismiss unconfirmed message"
                className="inline-flex h-9 w-9 items-center justify-center rounded-[8px] text-[var(--text-muted)] hover:bg-[var(--surface-hover)]"
              >
                <X size={14} aria-hidden="true" />
              </button>
            </div>
          )}
        </div>
      )}

      {/* Moderation, rate-limit, and auth feedback */}
      {feedback && feedback.kind !== 'uncertain' && (
        <div
          role="alert"
          className={`mb-1.5 flex flex-wrap items-center justify-between gap-2 rounded-[10px] border px-3 py-1.5 text-[12px] ${
            feedback.kind === 'rate_limited' || feedback.kind === 'moderation_unavailable'
              ? 'border-[var(--warning-border)] bg-[var(--warning-soft)] text-[var(--warning)]'
              : 'border-[var(--danger-border)] bg-[var(--danger-soft)] text-[var(--danger)]'
          }`}
        >
          <div className="flex min-w-0 flex-1 items-start gap-2">
            {feedback.kind === 'rate_limited' ? (
              <Clock size={14} aria-hidden="true" className="mt-0.5 shrink-0" />
            ) : (
              <AlertCircle size={14} aria-hidden="true" className="mt-0.5 shrink-0" />
            )}
            <span>
              {feedback.kind === 'rate_limited' && rateLimitSecondsLeft > 0
                ? `You're sending messages quickly. Try again in ${rateLimitSecondsLeft}s.`
                : feedback.message}
            </span>
          </div>

          <div className="flex shrink-0 items-center gap-2">
            {restorableSubmission && (
              <button
                type="button"
                onClick={onRestoreFailedSubmission}
                className="font-semibold underline underline-offset-2"
              >
                Restore failed draft
              </button>
            )}
            {feedback.kind === 'auth_expired' && (
              <Link to={loginHref} className="font-semibold underline underline-offset-2">
                Sign in
              </Link>
            )}
            {feedback.canRetry && (
              <button
                type="button"
                onClick={onRetryFailed}
                className="inline-flex items-center gap-1 font-semibold underline underline-offset-2"
              >
                <RotateCcw size={12} aria-hidden="true" />
                <span>Retry</span>
              </button>
            )}
          </div>
        </div>
      )}

      {limitNotice && (
        <p role="status" className="mb-1 text-[11.5px] font-medium text-[var(--warning)]">
          {limitNotice}
        </p>
      )}

      {/* Contextual match reactions row (single scrollable row on narrow mobile, wrapped on sm+) */}
      {showMatchReactions && (
        <div
          id="match-reactions-panel"
          role="group"
          aria-label={displayedContext.contextLabel}
          onFocus={handleSuggestionsFocus}
          onBlur={handleSuggestionsBlur}
          onMouseEnter={handleSuggestionsFocus}
          onMouseLeave={() => setFrozenSuggestions(null)}
          onKeyDown={(e) => {
            if (e.key === 'Escape') {
              setShowMatchReactions(false);
              setFrozenSuggestions(null);
              reactionsToggleRef.current?.focus();
            }
          }}
          className="mb-1.5 space-y-1"
        >
          <span className="block text-[10.5px] font-semibold text-[var(--text-muted)]">
            {displayedContext.contextLabel}
          </span>
          <div className="flex flex-nowrap items-center gap-1.5 overflow-x-auto pb-0.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden sm:flex-wrap">
            {displayedContext.suggestions.map((s) => (
              <button
                key={s.id}
                type="button"
                aria-label={s.ariaLabel}
                onClick={() => handleInsertSuggestion(s.insertText)}
                className="min-h-[34px] shrink-0 rounded-full border border-[var(--border)] bg-[var(--chat-suggestion-bg)] px-3 py-1 text-[12px] font-medium text-[var(--text-primary)] transition-colors hover:bg-[var(--chat-suggestion-hover)] focus-visible:outline-2 focus-visible:outline-[var(--focus-ring)]"
              >
                {s.label}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Single compact toolbar row: 5 emoji shortcuts + Match reactions toggle + mobile latest-ball */}
      <div className="mb-1.5 flex items-center justify-between gap-1.5">
        <div className="flex min-w-0 items-center gap-0.5 sm:gap-1">
          <div className="flex items-center" role="group" aria-label="Quick reactions">
            {QUICK_REACTIONS.map((emoji) => (
              <button
                key={emoji}
                type="button"
                aria-label={EMOJI_LABELS[emoji]}
                onClick={() => handleInsertEmoji(emoji)}
                className="inline-flex h-9 w-8 items-center justify-center rounded-full border border-transparent text-[15px] transition-colors hover:border-[var(--border)] hover:bg-[var(--surface-muted)] focus-visible:outline-2 focus-visible:outline-[var(--focus-ring)] sm:w-9"
              >
                <span aria-hidden="true">{emoji}</span>
              </button>
            ))}
          </div>

          <button
            ref={reactionsToggleRef}
            type="button"
            aria-expanded={showMatchReactions}
            aria-controls="match-reactions-panel"
            aria-label="Toggle match reaction suggestions"
            onClick={() => setShowMatchReactions((prev) => !prev)}
            onKeyDown={(e) => {
              if (e.key === 'Escape' && showMatchReactions) {
                e.preventDefault();
                setShowMatchReactions(false);
                setFrozenSuggestions(null);
              }
            }}
            className={`inline-flex min-h-[34px] shrink-0 items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-[var(--focus-ring)] sm:px-2.5 ${
              showMatchReactions
                ? 'border-[var(--primary)] bg-[var(--primary-soft)] text-[var(--primary)]'
                : 'border-[var(--border)] bg-[var(--surface-muted)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
            }`}
          >
            <Sparkles size={12} aria-hidden="true" />
            <span className="hidden sm:inline">Match reactions</span>
          </button>

          {latestBall && !selectedReference && onReactToLatestBall && (
            <button
              type="button"
              onClick={onReactToLatestBall}
              aria-label={`React to latest delivery ${latestBall.label}`}
              className="inline-flex min-h-[34px] shrink-0 items-center gap-1 rounded-full border border-[var(--border)] bg-[var(--surface-muted)] px-2 py-0.5 text-[11px] font-semibold text-[var(--text-secondary)] transition-colors hover:border-[var(--primary)] hover:text-[var(--primary)] lg:hidden"
            >
              <CornerUpLeft size={11} aria-hidden="true" />
              <span className="tabular-nums">{latestBall.label}</span>
            </button>
          )}
        </div>

        {(codePointCount >= 220 || isOverLimit) && (
          <span
            aria-live="polite"
            className={`shrink-0 text-[11.5px] font-semibold tabular-nums ${
              isOverLimit
                ? 'text-[var(--danger)]'
                : codePointCount >= 270
                  ? 'text-[var(--warning)]'
                  : 'text-[var(--text-muted)]'
            }`}
          >
            {codePointCount}/{CHAT_MAX_CODE_POINTS}
          </span>
        )}
      </div>

      {/* Composer input row */}
      <div className="flex items-end gap-2">
        {currentUserId && currentUserName && (
          <div className="hidden pb-1.5 sm:block">
            <FanAvatar userId={currentUserId} name={currentUserName} size="xs" isMe />
          </div>
        )}

        <div className="flex min-w-0 flex-1 items-end rounded-[12px] border border-[var(--border-strong)] bg-[var(--surface-muted)] px-3 py-1 transition-colors focus-within:border-[var(--primary)] focus-within:ring-2 focus-within:ring-[var(--primary-soft)]">
          <label htmlFor="fan-chat-input" className="sr-only">
            Share your thoughts on the match
          </label>
          <textarea
            ref={textareaRef}
            id="fan-chat-input"
            rows={1}
            value={draft}
            onChange={(e) => {
              setLimitNotice(null);
              onDraftChange(e.target.value);
            }}
            onKeyDown={handleKeyDown}
            onCompositionStart={handleCompositionStart}
            onCompositionEnd={handleCompositionEnd}
            placeholder={
              selectedReference
                ? `Comment on ${selectedReference.label}…`
                : 'Share your thoughts on the match…'
            }
            aria-invalid={isOverLimit || undefined}
            className="max-h-[108px] min-h-[28px] w-full resize-none bg-transparent py-1 text-[16px] leading-[1.4] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none sm:text-[14px]"
          />
        </div>

        <button
          type="button"
          onClick={onSubmit}
          disabled={!canSend}
          aria-label="Send message"
          className="inline-flex h-[44px] w-[44px] shrink-0 items-center justify-center rounded-[12px] bg-[var(--primary)] text-[var(--primary-contrast)] transition-all hover:bg-[var(--primary-hover)] active:scale-[0.97] disabled:cursor-not-allowed disabled:opacity-45"
        >
          <Send size={17} aria-hidden="true" />
        </button>
      </div>
    </div>
  );
}
