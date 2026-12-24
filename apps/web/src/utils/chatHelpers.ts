import type { PublicChatMessage } from '../types/chat';

export const CHAT_MAX_CODE_POINTS = 300;
export const QUICK_REACTIONS = ['🔥', '👏', '😮', '🏏', '💙'] as const;

const DISALLOWED_CONTROL_CHARS_REGEX = /[\x00-\x08\x0B\x0C\x0E-\x1F\x7F-\x9F\p{Cs}]/u;
const INVISIBLE_ONLY_STRIP_REGEX = /[\p{White_Space}\p{Cf}\p{Default_Ignorable_Code_Point}]/gu;

export interface NormalizedChatInput {
  readonly text: string;
  readonly codePointLength: number;
  readonly hasVisibleContent: boolean;
  readonly hasDisallowedControlChars: boolean;
}

export function normalizeChatInput(raw: string): NormalizedChatInput {
  const hasDisallowedControlChars = DISALLOWED_CONTROL_CHARS_REGEX.test(raw);
  const normalized = raw
    .replace(/\r\n?/g, '\n')
    .replace(/\t/g, ' ')
    .replace(/^ +$/gm, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  const codePointLength = Array.from(normalized).length;
  const visible = normalized.replace(INVISIBLE_ONLY_STRIP_REGEX, '');
  const hasVisibleContent = visible.length > 0;

  return {
    text: normalized,
    codePointLength,
    hasVisibleContent,
    hasDisallowedControlChars,
  };
}

export type DraftValidationResult =
  | { readonly valid: true; readonly text: string; readonly codePointLength: number }
  | { readonly valid: false; readonly reason: string; readonly codePointLength: number };

export function validateChatDraft(raw: string): DraftValidationResult {
  const normalized = normalizeChatInput(raw);
  if (normalized.hasDisallowedControlChars) {
    return {
      valid: false,
      reason: 'Message contains unsupported control characters.',
      codePointLength: normalized.codePointLength,
    };
  }
  if (!normalized.hasVisibleContent) {
    return {
      valid: false,
      reason: 'Enter a message before sending.',
      codePointLength: normalized.codePointLength,
    };
  }
  if (normalized.codePointLength > CHAT_MAX_CODE_POINTS) {
    return {
      valid: false,
      reason: `Message cannot exceed ${CHAT_MAX_CODE_POINTS} characters.`,
      codePointLength: normalized.codePointLength,
    };
  }
  return {
    valid: true,
    text: normalized.text,
    codePointLength: normalized.codePointLength,
  };
}

export function insertReactionAtCursor(
  draft: string,
  reaction: string,
  selectionStart: number | null,
  selectionEnd: number | null,
): { readonly text: string; readonly cursorPos: number; readonly inserted: boolean } {
  const start = Math.max(0, Math.min(draft.length, selectionStart ?? draft.length));
  const end = Math.max(start, Math.min(draft.length, selectionEnd ?? start));
  const nextText = `${draft.slice(0, start)}${reaction}${draft.slice(end)}`;
  if (Array.from(nextText).length > CHAT_MAX_CODE_POINTS) {
    return { text: draft, cursorPos: start, inserted: false };
  }
  return {
    text: nextText,
    cursorPos: start + reaction.length,
    inserted: true,
  };
}

/**
 * Inserts a phrase suggestion cleanly at [selectionStart, selectionEnd],
 * adding a single separating space only where surrounding characters need one
 * and never creating double spaces or dropping punctuation.
 */
export function insertSuggestionAtCursor(
  draft: string,
  suggestion: string,
  selectionStart: number | null,
  selectionEnd: number | null,
  maxCodePoints = CHAT_MAX_CODE_POINTS,
): { readonly text: string; readonly cursorPos: number; readonly inserted: boolean } {
  const start = Math.max(0, Math.min(draft.length, selectionStart ?? draft.length));
  const end = Math.max(start, Math.min(draft.length, selectionEnd ?? start));
  const before = draft.slice(0, start);
  const after = draft.slice(end);

  const needsLeadingSpace =
    before.length > 0 && !/[\s\n([{'"“‘]$/.test(before);
  const needsTrailingSpace =
    after.length > 0 && !/^[\s\n.,!?;:)\]}'"”’]/.test(after);

  const insertedChunk = `${needsLeadingSpace ? ' ' : ''}${suggestion}${needsTrailingSpace ? ' ' : ''}`;
  const nextText = `${before}${insertedChunk}${after}`;
  if (Array.from(nextText).length > maxCodePoints) {
    return { text: draft, cursorPos: start, inserted: false };
  }
  const cursorPos = before.length + (needsLeadingSpace ? 1 : 0) + suggestion.length;
  return {
    text: nextText,
    cursorPos,
    inserted: true,
  };
}

const timeFormatter = new Intl.DateTimeFormat(undefined, {
  hour: 'numeric',
  minute: '2-digit',
});

const dateLabelFormatter = new Intl.DateTimeFormat(undefined, {
  day: 'numeric',
  month: 'long',
});

const dateWithYearFormatter = new Intl.DateTimeFormat(undefined, {
  day: 'numeric',
  month: 'long',
  year: 'numeric',
});

export function formatChatTime(iso: string): string {
  const ms = Date.parse(iso);
  if (Number.isNaN(ms)) return '';
  return timeFormatter.format(new Date(ms));
}

export function getChatDateKey(iso: string): string {
  const ms = Date.parse(iso);
  if (Number.isNaN(ms)) return 'unknown';
  const d = new Date(ms);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export function formatChatDateLabel(iso: string, now = new Date()): string {
  const ms = Date.parse(iso);
  if (Number.isNaN(ms)) return '';
  const target = new Date(ms);
  const targetKey = getChatDateKey(iso);
  const todayKey = getChatDateKey(now.toISOString());
  if (targetKey === todayKey) return 'Today';

  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  if (targetKey === getChatDateKey(yesterday.toISOString())) return 'Yesterday';

  if (target.getFullYear() === now.getFullYear()) {
    return dateLabelFormatter.format(target);
  }
  return dateWithYearFormatter.format(target);
}

const GROUP_WINDOW_MS = 2 * 60 * 1000;

export function shouldGroupMessages(
  prev: PublicChatMessage | undefined,
  current: PublicChatMessage,
  firstUnreadSeq: number | null,
): boolean {
  if (!prev) return false;
  if (firstUnreadSeq !== null && current.chatSeq === firstUnreadSeq) return false;
  if (prev.author.id !== current.author.id) return false;
  if (getChatDateKey(prev.createdAt) !== getChatDateKey(current.createdAt)) return false;

  const prevMs = Date.parse(prev.createdAt);
  const currMs = Date.parse(current.createdAt);
  if (Number.isNaN(prevMs) || Number.isNaN(currMs)) return false;
  return currMs - prevMs <= GROUP_WINDOW_MS;
}

export function formatUnreadBadgeCount(count: number): string {
  if (count <= 0) return '';
  return count > 99 ? '99+' : String(count);
}
