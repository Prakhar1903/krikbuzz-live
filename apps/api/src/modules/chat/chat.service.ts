import type { Logger } from 'pino';
import type { Pool } from 'pg';
import type { AppConfig } from '../../config/env.js';
import { withTransaction } from '../../db/pool.js';
import { AppError, isPgError } from '../../utils/errors.js';
import { createGeminiProvider } from '../ai/gemini.provider.js';
import type { AiTextProvider } from '../ai/ai.types.js';
import { createAiChatModerator } from './chat.ai-moderator.js';
import { createUnavailableChatModerator } from './chat.moderation.js';
import { createPostgresChatRateLimiter, type ChatRateLimiter } from './chat.rate-limit.js';
import {
  findMessageByClientMessageId,
  getChatHistory,
  insertAcceptedMessageInTransaction,
  matchExists,
} from './chat.repository.js';
import type {
  ChatHistoryResponse,
  ChatMessageListener,
  ChatModerator,
  CommittedChatEvent,
  SendChatMessageInput,
  SendChatMessageResult,
} from './chat.types.js';

export interface ChatServiceDeps {
  readonly pool: Pool;
  readonly moderator?: ChatModerator;
  readonly rateLimiter?: ChatRateLimiter;
  readonly logger?: Logger;
  /** Optional internal test hook invoked inside the insert TX before COMMIT. */
  readonly beforeInsertCommitHook?: () => void | Promise<void>;
}

export interface ChatService {
  sendMessage(input: SendChatMessageInput): Promise<SendChatMessageResult>;
  getHistory(params: {
    readonly matchId: string;
    readonly limit: number;
    readonly before?: number;
    readonly since?: number;
  }): Promise<ChatHistoryResponse>;
  onMessageCommitted(listener: ChatMessageListener): () => void;
}

interface ChatAiCoordinator {
  wrapProvider(provider: AiTextProvider, workload: 'moderation'): AiTextProvider;
}

export function createChatService(deps: ChatServiceDeps): ChatService {
  const moderator = deps.moderator ?? createUnavailableChatModerator();
  const rateLimiter = deps.rateLimiter ?? createPostgresChatRateLimiter(deps.pool);
  const listeners = new Set<ChatMessageListener>();

  const notifyListeners = (event: CommittedChatEvent): void => {
    for (const listener of listeners) {
      try {
        const res = listener(event);
        if (res && typeof (res as Promise<void>).catch === 'function') {
          void (res as Promise<void>).catch(() => {
            deps.logger?.warn({ matchId: event.matchId }, 'Chat listener failed');
          });
        }
      } catch {
        deps.logger?.warn({ matchId: event.matchId }, 'Chat listener threw');
      }
    }
  };

  return {
    onMessageCommitted(listener: ChatMessageListener): () => void {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },

    async getHistory(params): Promise<ChatHistoryResponse> {
      const history = await getChatHistory(deps.pool, params);
      if (!history) {
        throw new AppError(404, 'MATCH_NOT_FOUND', 'Match was not found.');
      }
      return history;
    },

    async sendMessage(input: SendChatMessageInput): Promise<SendChatMessageResult> {
      // 1. Verify match exists without acquiring any row lock.
      const exists = await matchExists(deps.pool, input.matchId);
      if (!exists) {
        throw new AppError(404, 'MATCH_NOT_FOUND', 'Match was not found.');
      }

      // 2. Fast-path idempotency check (does not consume a rate-limit attempt).
      if (input.clientMessageId) {
        const existing = await findMessageByClientMessageId(
          deps.pool,
          input.matchId,
          input.userId,
          input.clientMessageId,
        );
        if (existing) {
          if (existing.text !== input.text) {
            throw new AppError(
              409,
              'CHAT_IDEMPOTENCY_CONFLICT',
              'This clientMessageId was already used for a different message.',
            );
          }
          return { message: existing.message, idempotentReplay: true };
        }
      }

      // 3. Reserve rolling-window rate-limit slot in its own short transaction.
      await rateLimiter.reserveAttempt(input.userId);

      // 4. Perform moderation outside any PostgreSQL transaction or connection.
      let modResult;
      try {
        modResult = await moderator.moderate(input.text);
      } catch {
        deps.logger?.warn({ matchId: input.matchId }, 'Chat moderator threw');
        throw new AppError(
          503,
          'CHAT_MODERATION_UNAVAILABLE',
          'Chat moderation is temporarily unavailable. Please try again shortly.',
        );
      }

      if (modResult?.status === 'blocked') {
        throw new AppError(
          422,
          'CHAT_MESSAGE_BLOCKED',
          'Your message violates community guidelines and could not be posted.',
        );
      }

      if (modResult?.status !== 'allowed') {
        throw new AppError(
          503,
          'CHAT_MODERATION_UNAVAILABLE',
          'Chat moderation is temporarily unavailable. Please try again shortly.',
        );
      }

      // 5. Persist accepted message in a short transaction on match_chat_state.
      let committedMessage;
      try {
        committedMessage = await withTransaction(deps.pool, async (client) => {
          const message = await insertAcceptedMessageInTransaction(client, input);
          await deps.beforeInsertCommitHook?.();
          return message;
        });
      } catch (error) {
        // The unique constraint resolves simultaneous retries. Rollback also undoes
        // the sequence increment and releases the connection before the lookup.
        if (
          input.clientMessageId &&
          isPgError(error) &&
          error.code === '23505' &&
          error.constraint === 'chat_messages_idempotency_unique'
        ) {
          const raced = await findMessageByClientMessageId(
            deps.pool,
            input.matchId,
            input.userId,
            input.clientMessageId,
          );
          if (raced) {
            if (raced.text !== input.text) {
              throw new AppError(
                409,
                'CHAT_IDEMPOTENCY_CONFLICT',
                'This clientMessageId was already used for a different message.',
              );
            }
            return { message: raced.message, idempotentReplay: true };
          }
        }

        throw error;
      }

      // 6. Post-commit notification only (never on idempotent replay or rollback).
      notifyListeners({
        matchId: input.matchId,
        message: committedMessage,
      });

      return { message: committedMessage, idempotentReplay: false };
    },
  };
}

export function createConfiguredChatService(deps: {
  readonly config: AppConfig;
  readonly pool: Pool;
  readonly logger: Logger;
  readonly aiCoordinator?: ChatAiCoordinator;
}): ChatService {
  const baseProvider = createGeminiProvider({ apiKey: deps.config.geminiApiKey });
  const provider = deps.aiCoordinator
    ? deps.aiCoordinator.wrapProvider(baseProvider, 'moderation')
    : baseProvider;
  const moderator =
    deps.config.aiProvider === 'gemini' && deps.config.geminiApiKey
      ? createAiChatModerator({
          provider,
          model: deps.config.aiModerationModel,
          timeoutMs: deps.config.aiModerationTimeoutMs,
          maxConcurrency: deps.config.aiModerationMaxConcurrency,
          logger: deps.logger,
        })
      : createUnavailableChatModerator();

  return createChatService({
    pool: deps.pool,
    moderator,
    logger: deps.logger,
  });
}
