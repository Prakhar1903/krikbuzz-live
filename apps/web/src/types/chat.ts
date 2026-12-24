import type { ChatDeliveryReference } from '../utils/chatDeliveryReference';

export interface PublicChatAuthor {
  readonly id: string;
  readonly name: string;
}

export interface PublicChatMessage {
  readonly id: string;
  readonly matchId: string;
  readonly chatSeq: number;
  readonly text: string;
  readonly author: PublicChatAuthor;
  readonly createdAt: string;
}

export interface ChatHistoryPagination {
  readonly hasOlder: boolean;
  readonly hasNewer: boolean;
  readonly oldestChatSeq: number | null;
  readonly newestChatSeq: number | null;
}

export interface ChatHistoryResponse {
  readonly matchId: string;
  readonly messages: readonly PublicChatMessage[];
  readonly latestChatSeq: number;
  readonly pagination: ChatHistoryPagination;
}

export interface SendChatMessageResponse {
  readonly message: PublicChatMessage;
}

export interface WsChatMessageFrame {
  readonly type: 'chat_message';
  readonly replay?: boolean;
  readonly matchId: string;
  readonly chatSeq: number;
  readonly message: PublicChatMessage;
}

export interface WsChatResetFrame {
  readonly type: 'chat_reset';
  readonly matchId: string;
  readonly reason: 'CURSOR_AHEAD';
  readonly latestChatSeq: number;
}

export interface ChatSubmissionSnapshot {
  readonly clientMessageId: string;
  readonly originalDraft: string;
  readonly selectedReference: ChatDeliveryReference | null;
  readonly canonicalSubmittedText: string;
  readonly userId: string | null;
  readonly matchId: string;
}

export interface PendingChatSubmission extends ChatSubmissionSnapshot {
  readonly status: 'sending' | 'uncertain';
  readonly errorMessage: string | null;
}

export type ChatFeedbackKind =
  | 'blocked'
  | 'moderation_unavailable'
  | 'rate_limited'
  | 'auth_expired'
  | 'validation'
  | 'conflict'
  | 'uncertain'
  | 'error';

export interface ChatSendFeedback {
  readonly kind: ChatFeedbackKind;
  readonly message: string;
  readonly canRetry: boolean;
}
