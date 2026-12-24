import type { PublicChatMessage } from '../types/chat';

export const MAX_WINDOW_CHAT_MESSAGES = 500;
export const MAX_PENDING_BUFFER_MESSAGES = 200;

export interface FanChatState {
  readonly matchId: string;
  readonly epoch: number;
  readonly initialized: boolean;
  readonly loadingInitial: boolean;
  readonly loadingOlder: boolean;
  readonly historyError: string | null;
  readonly olderError: string | null;
  readonly messages: readonly PublicChatMessage[];
  readonly pendingBuffer: readonly PublicChatMessage[];
  readonly hasOlder: boolean;
  readonly oldestChatSeq: number | null;
  readonly safeRecoveryCursor: number | null;
  readonly highestObservedSeq: number;
  readonly unreadCount: number;
  readonly firstUnreadSeq: number | null;
  readonly lastAnimatedChatSeq: number;
}

export function createInitialFanChatState(matchId: string): FanChatState {
  return {
    matchId,
    epoch: 0,
    initialized: false,
    loadingInitial: true,
    loadingOlder: false,
    historyError: null,
    olderError: null,
    messages: [],
    pendingBuffer: [],
    hasOlder: false,
    oldestChatSeq: null,
    safeRecoveryCursor: null,
    highestObservedSeq: 0,
    unreadCount: 0,
    firstUnreadSeq: null,
    lastAnimatedChatSeq: 0,
  };
}

export type FanChatAction =
  | { readonly type: 'RESET_MATCH'; readonly matchId: string; readonly epoch: number }
  | { readonly type: 'INITIAL_LOAD_START' }
  | {
      readonly type: 'INITIAL_LOAD_SUCCESS';
      readonly epoch: number;
      readonly messages: readonly PublicChatMessage[];
      readonly hasOlder: boolean;
      readonly oldestChatSeq: number | null;
      readonly safeCursor: number;
    }
  | { readonly type: 'INITIAL_LOAD_ERROR'; readonly epoch: number; readonly message: string }
  | { readonly type: 'OLDER_LOAD_START' }
  | {
      readonly type: 'OLDER_LOAD_SUCCESS';
      readonly epoch: number;
      readonly messages: readonly PublicChatMessage[];
      readonly hasOlder: boolean;
      readonly oldestChatSeq: number | null;
    }
  | { readonly type: 'OLDER_LOAD_ERROR'; readonly epoch: number; readonly message: string }
  | {
      readonly type: 'APPLY_WS_MESSAGE';
      readonly message: PublicChatMessage;
      readonly currentUserId: string | null;
      readonly isChatVisible: boolean;
      readonly isReplay?: boolean;
    }
  | {
      readonly type: 'APPLY_POST_MESSAGE';
      readonly message: PublicChatMessage;
    }
  | {
      readonly type: 'CHAT_RESET_START';
      readonly latestChatSeq: number;
    }
  | {
      readonly type: 'TRIM_TO_WINDOW';
    }
  | { readonly type: 'MARK_READ' };

export function mergeChatMessagesChronologically(
  existing: readonly PublicChatMessage[],
  incoming: readonly PublicChatMessage[],
): PublicChatMessage[] {
  if (incoming.length === 0 && existing.length === 0) return [];
  const bySeq = new Map<number, PublicChatMessage>();
  const seenIds = new Set<string>();

  for (const msg of existing) {
    bySeq.set(msg.chatSeq, msg);
    seenIds.add(msg.id);
  }

  for (const msg of incoming) {
    if (seenIds.has(msg.id)) {
      continue;
    }
    const existingAtSeq = bySeq.get(msg.chatSeq);
    if (existingAtSeq && existingAtSeq.id === msg.id) {
      continue;
    }
    bySeq.set(msg.chatSeq, msg);
    seenIds.add(msg.id);
  }

  return Array.from(bySeq.values()).sort((a, b) => a.chatSeq - b.chatSeq);
}

export function fanChatReducer(state: FanChatState, action: FanChatAction): FanChatState {
  switch (action.type) {
    case 'RESET_MATCH': {
      return {
        ...createInitialFanChatState(action.matchId),
        epoch: action.epoch,
      };
    }

    case 'INITIAL_LOAD_START': {
      return {
        ...state,
        loadingInitial: true,
        historyError: null,
      };
    }

    case 'INITIAL_LOAD_SUCCESS': {
      if (action.epoch !== state.epoch) {
        return state;
      }

      const merged = mergeChatMessagesChronologically(
        mergeChatMessagesChronologically(state.messages, action.messages),
        state.pendingBuffer,
      );

      let maxSeq = Math.max(state.highestObservedSeq, action.safeCursor);
      for (const m of merged) {
        if (m.chatSeq > maxSeq) maxSeq = m.chatSeq;
      }

      const nextSafeCursor = Math.max(
        state.safeRecoveryCursor ?? 0,
        action.safeCursor,
      );

      const computedOldest = merged[0]?.chatSeq ?? action.oldestChatSeq;

      return {
        ...state,
        initialized: true,
        loadingInitial: false,
        historyError: null,
        messages: merged,
        pendingBuffer: [],
        hasOlder: state.initialized ? state.hasOlder : action.hasOlder,
        oldestChatSeq: computedOldest,
        safeRecoveryCursor: nextSafeCursor,
        highestObservedSeq: maxSeq,
      };
    }

    case 'INITIAL_LOAD_ERROR': {
      if (action.epoch !== state.epoch) {
        return state;
      }
      return {
        ...state,
        loadingInitial: false,
        historyError: action.message,
      };
    }

    case 'OLDER_LOAD_START': {
      return {
        ...state,
        loadingOlder: true,
        olderError: null,
      };
    }

    case 'OLDER_LOAD_SUCCESS': {
      if (action.epoch !== state.epoch) {
        return state;
      }
      const merged = mergeChatMessagesChronologically(action.messages, state.messages);
      const nextOldest = merged[0]?.chatSeq ?? action.oldestChatSeq ?? state.oldestChatSeq;
      return {
        ...state,
        loadingOlder: false,
        olderError: null,
        messages: merged,
        hasOlder: action.hasOlder,
        oldestChatSeq: nextOldest,
      };
    }

    case 'OLDER_LOAD_ERROR': {
      if (action.epoch !== state.epoch) {
        return state;
      }
      return {
        ...state,
        loadingOlder: false,
        olderError: action.message,
      };
    }

    case 'APPLY_WS_MESSAGE': {
      const msg = action.message;
      if (msg.matchId !== state.matchId) {
        return state;
      }

      // If initial history is still hydrating, buffer the WS message without
      // advancing the recovery cursor prematurely.
      if (!state.initialized) {
        const alreadyBuffered = state.pendingBuffer.some(
          (m) => m.id === msg.id || m.chatSeq === msg.chatSeq,
        );
        if (alreadyBuffered) return state;
        const mergedMessages = mergeChatMessagesChronologically(state.messages, [msg]);
        const boundedMessages =
          mergedMessages.length > MAX_WINDOW_CHAT_MESSAGES
            ? mergedMessages.slice(mergedMessages.length - MAX_WINDOW_CHAT_MESSAGES)
            : mergedMessages;
        const mergedBuffer = mergeChatMessagesChronologically(state.pendingBuffer, [msg]);
        const boundedBuffer =
          mergedBuffer.length > MAX_PENDING_BUFFER_MESSAGES
            ? mergedBuffer.slice(mergedBuffer.length - MAX_PENDING_BUFFER_MESSAGES)
            : mergedBuffer;
        return {
          ...state,
          messages: boundedMessages,
          pendingBuffer: boundedBuffer,
          highestObservedSeq: Math.max(state.highestObservedSeq, msg.chatSeq),
        };
      }

      const alreadyExists = state.messages.some(
        (m) => m.id === msg.id || m.chatSeq === msg.chatSeq,
      );

      // Advance safeRecoveryCursor monotonically when initialized.
      const nextSafeCursor = Math.max(state.safeRecoveryCursor ?? 0, msg.chatSeq);
      const isNewHigherMessage = msg.chatSeq > (state.safeRecoveryCursor ?? 0) && !alreadyExists;
      const nextMessages = alreadyExists
        ? state.messages
        : mergeChatMessagesChronologically(state.messages, [msg]);

      const shouldIncrementUnread =
        isNewHigherMessage &&
        !action.isReplay &&
        !action.isChatVisible &&
        msg.author.id !== action.currentUserId;

      const nextUnreadCount = shouldIncrementUnread
        ? state.unreadCount + 1
        : state.unreadCount;
      const nextFirstUnreadSeq = shouldIncrementUnread
        ? state.firstUnreadSeq ?? msg.chatSeq
        : state.firstUnreadSeq;

      return {
        ...state,
        messages: nextMessages,
        safeRecoveryCursor: nextSafeCursor,
        highestObservedSeq: Math.max(state.highestObservedSeq, msg.chatSeq),
        unreadCount: nextUnreadCount,
        firstUnreadSeq: nextFirstUnreadSeq,
        lastAnimatedChatSeq:
          isNewHigherMessage && !action.isReplay ? msg.chatSeq : state.lastAnimatedChatSeq,
      };
    }

    case 'APPLY_POST_MESSAGE': {
      const msg = action.message;
      if (msg.matchId !== state.matchId) {
        return state;
      }

      const alreadyExists = state.messages.some(
        (m) => m.id === msg.id || m.chatSeq === msg.chatSeq,
      );
      if (alreadyExists) {
        return state;
      }

      // IMPORTANT: Never advance safeRecoveryCursor from a single POST response
      // because earlier WS messages from other fans may still be in flight.
      const nextMessages = mergeChatMessagesChronologically(state.messages, [msg]);
      return {
        ...state,
        messages: nextMessages,
        highestObservedSeq: Math.max(state.highestObservedSeq, msg.chatSeq),
        lastAnimatedChatSeq: msg.chatSeq,
      };
    }

    case 'CHAT_RESET_START': {
      return {
        ...state,
        epoch: state.epoch + 1,
        initialized: false,
        loadingInitial: true,
        loadingOlder: false,
        historyError: null,
        olderError: null,
        messages: [],
        pendingBuffer: [],
        hasOlder: false,
        oldestChatSeq: null,
        safeRecoveryCursor: action.latestChatSeq,
        highestObservedSeq: action.latestChatSeq,
        unreadCount: 0,
        firstUnreadSeq: null,
        lastAnimatedChatSeq: 0,
      };
    }

    case 'TRIM_TO_WINDOW': {
      if (state.messages.length <= MAX_WINDOW_CHAT_MESSAGES) {
        return state;
      }
      const trimmed = state.messages.slice(state.messages.length - MAX_WINDOW_CHAT_MESSAGES);
      return {
        ...state,
        messages: trimmed,
        hasOlder: true,
        oldestChatSeq: trimmed[0]?.chatSeq ?? state.oldestChatSeq,
      };
    }

    case 'MARK_READ': {
      if (state.unreadCount === 0 && state.firstUnreadSeq === null) {
        return state;
      }
      return {
        ...state,
        unreadCount: 0,
        firstUnreadSeq: null,
      };
    }
  }
}
