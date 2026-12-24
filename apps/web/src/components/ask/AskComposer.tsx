import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { ArrowUp, Mic, Square, User, X } from 'lucide-react';
import { ASK_MAX_QUESTION_LENGTH } from '../../services/ask';
import { useAskVoiceInput } from '../../hooks/useAskVoiceInput';
import type { VoiceRecognitionAdapter } from '../../utils/askVoice';

export interface AskComposerProps {
  readonly draft: string;
  readonly onChangeDraft: (val: string) => void;
  readonly onSubmit: () => void;
  readonly isPending: boolean;
  readonly cooldownSecondsLeft: number;
  readonly contextPlayerName: string | null;
  readonly onClearContext: () => void;
  readonly onCancelPending: () => void;
  /** Aborts dictation on match/cycle/account change. Defaults to a stable key. */
  readonly voiceSessionKey?: string;
  /** Test seam for the voice hook; production uses native Web Speech. */
  readonly recognitionFactory?: (() => VoiceRecognitionAdapter | null) | undefined;
}

export function AskComposer({
  draft,
  onChangeDraft,
  onSubmit,
  isPending,
  cooldownSecondsLeft,
  contextPlayerName,
  onClearContext,
  onCancelPending,
  voiceSessionKey = 'ask-voice',
  recognitionFactory,
}: AskComposerProps) {
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const composingRef = useRef(false);
  const [voiceAnnouncement, setVoiceAnnouncement] = useState('');

  const voice = useAskVoiceInput({
    draft,
    onDraftChange: onChangeDraft,
    maxLength: ASK_MAX_QUESTION_LENGTH,
    sessionKey: voiceSessionKey,
    recognitionFactory,
    onStatusAnnouncement: setVoiceAnnouncement,
  });

  const focusTextarea = () => textareaRef.current?.focus();

  const trimmedLen = draft.trim().length;
  const charCount = draft.length;
  const isOverLimit = charCount > ASK_MAX_QUESTION_LENGTH;
  const canSend =
    trimmedLen > 0 &&
    !isOverLimit &&
    !isPending &&
    cooldownSecondsLeft === 0 &&
    !voice.isListening;

  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 128)}px`;
  }, [draft]);

  const handleKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (composingRef.current || e.nativeEvent.isComposing) {
      return;
    }
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      if (canSend) {
        onSubmit();
      }
      return;
    }
    if (e.key === 'Escape') {
      if (voice.isListening) {
        e.preventDefault();
        voice.cancelListening();
        focusTextarea();
      } else if (isPending) {
        e.preventDefault();
        onCancelPending();
      } else if (contextPlayerName) {
        e.preventDefault();
        onClearContext();
      }
    }
  };

  return (
    <div className="border-t border-[var(--border)] bg-[var(--surface)] pt-3">
      {cooldownSecondsLeft > 0 && (
        <div
          aria-live="off"
          className="mb-2 rounded-[8px] border border-[var(--warning)]/30 bg-[var(--warning-soft)] px-3 py-1.5 text-[12px] font-medium text-[var(--text-primary)] tabular-nums"
        >
          Rate limit reached. You can ask again in {cooldownSecondsLeft}{' '}
          {cooldownSecondsLeft === 1 ? 'second' : 'seconds'}.
        </div>
      )}

      {contextPlayerName && (
        <div className="mb-2 flex items-center">
          <span className="inline-flex items-center gap-1.5 rounded-full border border-[var(--primary)]/30 bg-[var(--primary-soft)] px-2.5 py-1 text-[12px] font-medium text-[var(--primary)]">
            <User size={12} aria-hidden="true" />
            <span>Following up on {contextPlayerName}</span>
            <button
              type="button"
              onClick={onClearContext}
              aria-label={`Remove follow-up context for ${contextPlayerName}`}
              className="ml-0.5 rounded-full p-0.5 hover:bg-[var(--primary)]/15"
            >
              <X size={12} aria-hidden="true" />
            </button>
          </span>
        </div>
      )}

      <div className="sr-only" aria-live="polite" aria-atomic="true">
        {voiceAnnouncement}
      </div>

      {voice.needsDisclosure && (
        <div
          role="group"
          aria-label="Voice input information"
          className="mb-2 rounded-[10px] border border-[var(--border)] bg-[var(--surface-muted)] px-3.5 py-2.5 text-[12.5px] leading-relaxed text-[var(--text-secondary)]"
        >
          <p>
            Voice input uses your browser&apos;s speech recognition. Your browser may send what you
            say to its recognition service. Nothing is sent until you press Start, and dictated text
            is never sent automatically — review it first.
          </p>
          <div className="mt-2 flex flex-wrap gap-2">
            <button
              type="button"
              autoFocus
              onClick={voice.acknowledgeAndStart}
              className="inline-flex min-h-[36px] items-center rounded-[8px] bg-[var(--primary)] px-3 text-[12.5px] font-semibold text-[var(--primary-contrast)]"
            >
              Start listening
            </button>
            <button
              type="button"
              onClick={() => {
                voice.dismissDisclosure();
                focusTextarea();
              }}
              className="inline-flex min-h-[36px] items-center rounded-[8px] border border-[var(--border-strong)] bg-[var(--surface)] px-3 text-[12.5px] font-semibold text-[var(--text-primary)]"
            >
              Not now
            </button>
          </div>
        </div>
      )}

      {voice.isListening && (
        <div
          role="group"
          aria-label="Listening controls"
          className="mb-2 flex flex-wrap items-center gap-2 rounded-[10px] border border-[var(--danger)]/30 bg-[var(--danger-soft)] px-3 py-2 text-[12.5px] text-[var(--text-primary)]"
        >
          <span
            aria-hidden="true"
            className="h-2.5 w-2.5 rounded-full bg-[var(--danger)] motion-safe:animate-pulse"
          />
          <span className="font-semibold">Listening…</span>
          <span className="tabular-nums text-[var(--text-secondary)]" aria-label={`Elapsed ${voice.elapsedSeconds} seconds`}>
            {Math.floor(voice.elapsedSeconds / 60)}:{String(voice.elapsedSeconds % 60).padStart(2, '0')}
          </span>
          {voice.interimText && (
            <span aria-hidden="true" className="min-w-0 flex-1 truncate text-[var(--text-secondary)]">
              {voice.interimText}
            </span>
          )}
          <button
            type="button"
            onClick={() => {
              voice.stopListening();
              focusTextarea();
            }}
            className="inline-flex min-h-[36px] items-center gap-1.5 rounded-[8px] bg-[var(--primary)] px-3 text-[12.5px] font-semibold text-[var(--primary-contrast)]"
          >
            <Square size={13} aria-hidden="true" /> Stop
          </button>
          <button
            type="button"
            onClick={() => {
              voice.cancelListening();
              focusTextarea();
            }}
            className="inline-flex min-h-[36px] items-center gap-1.5 rounded-[8px] border border-[var(--border-strong)] bg-[var(--surface)] px-3 text-[12.5px] font-semibold text-[var(--text-primary)]"
          >
            <X size={13} aria-hidden="true" /> Cancel
          </button>
        </div>
      )}

      {voice.errorMessage && (
        <p
          role="status"
          className="mb-2 rounded-[8px] border border-[var(--warning)]/30 bg-[var(--warning-soft)] px-3 py-1.5 text-[12px] font-medium text-[var(--text-primary)]"
        >
          {voice.errorMessage}
        </p>
      )}

      {isOverLimit && (
        <p
          role="status"
          className="mb-2 rounded-[8px] border border-[var(--danger)]/30 bg-[var(--danger-soft)] px-3 py-1.5 text-[12px] font-medium text-[var(--danger)]"
        >
          Your question is {charCount - ASK_MAX_QUESTION_LENGTH} character
          {charCount - ASK_MAX_QUESTION_LENGTH === 1 ? '' : 's'} over the {ASK_MAX_QUESTION_LENGTH}
          -character limit. Nothing was removed — shorten it before sending.
        </p>
      )}

      <div className="flex items-end gap-2 rounded-[14px] border border-[var(--border-strong)] bg-[var(--surface-muted)] p-2 focus-within:border-[var(--primary)] focus-within:ring-2 focus-within:ring-[var(--primary)]/20">
        <label htmlFor="ask-match-input" className="sr-only">
          Ask a question about this match
        </label>
        <textarea
          ref={textareaRef}
          id="ask-match-input"
          rows={1}
          aria-describedby="ask-match-counter"
          value={draft}
          onChange={(e) => onChangeDraft(e.target.value)}
          onKeyDown={handleKeyDown}
          onCompositionStart={() => {
            composingRef.current = true;
          }}
          onCompositionEnd={() => {
            composingRef.current = false;
          }}
          placeholder="Ask about this match..."
          className="min-h-[36px] max-h-[128px] w-full resize-none bg-transparent px-1.5 py-1.5 text-[16px] sm:text-[14.5px] leading-snug text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none"
        />

        <button
          type="button"
          disabled={voice.isListening || isPending}
          aria-disabled={!voice.supported || undefined}
          aria-label={
            voice.supported
              ? 'Dictate a question'
              : `Dictate a question (unavailable: ${voice.unsupportedReason ?? 'unsupported'})`
          }
          title={
            voice.supported
              ? 'Dictate a question'
              : (voice.unsupportedReason ?? 'Voice input is not supported here')
          }
          onClick={() => {
            // Unsupported goes through the hook so the visible error banner
            // (not just the screen-reader announcement) explains why.
            voice.startListening();
            if (!voice.supported) focusTextarea();
          }}
          className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-[10px] border border-[var(--border-strong)] bg-[var(--surface)] text-[var(--text-primary)] transition-transform active:scale-95 hover:bg-[var(--surface-hover)] disabled:opacity-40 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--primary)]"
        >
          <Mic size={18} aria-hidden="true" />
        </button>

        <button
          type="button"
          disabled={!canSend}
          onClick={onSubmit}
          aria-label="Send question"
          className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-[10px] bg-[var(--primary)] text-[var(--primary-contrast)] transition-transform active:scale-95 hover:bg-[var(--primary-hover)] disabled:opacity-40 disabled:active:scale-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--primary)]"
        >
          <ArrowUp size={18} aria-hidden="true" />
        </button>
      </div>

      <div className="mt-1.5 flex items-center justify-between px-1 text-[11px] text-[var(--text-muted)]">
        <span>English or Hinglish supported</span>
        <span
          id="ask-match-counter"
          className={`tabular-nums ${
            isOverLimit
              ? 'font-semibold text-[var(--danger)]'
              : charCount >= ASK_MAX_QUESTION_LENGTH - 20
                ? 'font-semibold text-[var(--warning)]'
                : ''
          }`}
        >
          {charCount}/{ASK_MAX_QUESTION_LENGTH}
        </span>
      </div>
    </div>
  );
}
