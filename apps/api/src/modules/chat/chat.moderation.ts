import type { ChatModerator, ModerationResult } from './chat.types.js';

/**
 * Fail closed when moderation is disabled or Gemini credentials are missing.
 */
export function createUnavailableChatModerator(): ChatModerator {
  return {
    async moderate(_text: string): Promise<ModerationResult> {
      return { status: 'unavailable', category: 'provider_unconfigured' };
    },
  };
}
