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

export interface SendChatMessageInput {
  readonly matchId: string;
  readonly userId: string;
  readonly text: string;
  readonly clientMessageId?: string;
}

export interface SendChatMessageResult {
  readonly message: PublicChatMessage;
  readonly idempotentReplay: boolean;
}

export interface CommittedChatEvent {
  readonly matchId: string;
  readonly message: PublicChatMessage;
}

export type ChatMessageListener = (event: CommittedChatEvent) => void | Promise<void>;

export type ModerationResult =
  | { readonly status: 'allowed' }
  | { readonly status: 'blocked'; readonly category?: string }
  | { readonly status: 'unavailable'; readonly category?: string };

export interface ChatModerator {
  moderate(text: string): Promise<ModerationResult>;
}

export interface ChatMessageDbRow {
  readonly id: string;
  readonly match_id: string;
  readonly chat_seq: string | number;
  readonly user_id: string;
  readonly author_name: string;
  readonly text: string;
  readonly client_message_id: string | null;
  readonly created_at: Date | string;
}
